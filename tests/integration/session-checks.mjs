import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export async function checkSessionUpgrade({ db, check, identity, migration }) {
  for (const [name, setup, expected] of [
    ['pre-request hook', "ALTER ROLE authenticator SET pgrst.db_pre_request = 'custom.guard'", /Existing PostgREST/],
    ['pre-config hook', "ALTER ROLE authenticator SET pgrst.db_pre_config = 'custom.config'", /Existing PostgREST/],
    ['Storage policy', 'CREATE POLICY bw_storage_live_session ON storage.objects AS RESTRICTIVE USING (false)', /policy name already in use/],
    ['activity policy', 'CREATE POLICY bw_activity_live_session ON app_activity_events AS RESTRICTIVE USING (false)', /policy name already in use/],
  ]) {
    await check(`Upgrade refuses to overwrite a custom ${name}`, async () => {
      await db.query('BEGIN');
      try {
        await db.query(setup);
        await assert.rejects(db.query(migration), expected);
      } finally {
        await db.query('ROLLBACK');
      }
    });
  }

  await check('Upgrade removes only sessions of currently banned accounts', async () => {
    await db.query('BEGIN');
    try {
      const banned = await identity(), active = await identity();
      await db.query("UPDATE auth.users SET banned_until = now() + interval '1 day' WHERE id = $1", [banned.userId]);
      await db.query('INSERT INTO auth.sessions VALUES ($1,$2), ($3,$4)', [randomUUID(), banned.userId, randomUUID(), active.userId]);
      await db.query(migration);
      const result = await db.query('SELECT user_id FROM auth.sessions WHERE user_id IN ($1,$2)', [banned.userId, active.userId]);
      assert.deepEqual(result.rows, [{ user_id: active.userId }]);
    } finally {
      await db.query('ROLLBACK');
    }
  });
}

export async function checkSessions({ db, connect, check, identity, waitForLock }) {
  await check('Data API guard binds a live session to its owner and rejects missing and expired sessions', async () => {
    const { userId } = await identity(), other = await identity();
    const id = randomUUID(), caller = await connect('authenticated');
    await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)', [id, userId]);
    const guard = async (sub, sessionId) => {
      await caller.query("SELECT set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claims',$2,false)",
        [sub, JSON.stringify({ sub, session_id: sessionId, role: 'authenticated' })]);
      await caller.query('SELECT bw_auth_private.require_live_session()');
    };
    const denied = error => error.code === 'PT401';
    await guard(userId, id);
    await assert.rejects(guard(other.userId, id), denied);
    await assert.rejects(guard(userId, undefined), denied);
    await assert.rejects(guard(userId, 'malformed'), denied);
    await db.query("UPDATE auth.sessions SET not_after = now() - interval '1 minute' WHERE id=$1", [id]);
    await assert.rejects(guard(userId, id), denied);
    await assert.rejects(caller.query('SELECT * FROM auth.sessions'), error => error.code === '42501');
  });

  // requireServerUserAccess reads the profile through this function instead of
  // the RLS-filtered table, so both must agree for every kind of caller.
  await check('Profile lookup function matches the profile table under RLS for every kind of caller', async () => {
    const caller = await connect('authenticated'), anonymous = await connect('anon');
    const lookup = async (client, sub) => {
      await client.query("SELECT set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claims',$2,false)",
        [sub, JSON.stringify({ sub, role: 'authenticated' })]);
      const table = await client.query('SELECT id FROM profiles WHERE user_id=$1', [sub || null]);
      const fn = await client.query('SELECT current_profile_id() AS id');
      assert.equal(fn.rows[0].id, table.rows[0]?.id ?? null);
      return fn.rows[0].id;
    };
    const people = {};
    for (const role of ['admin', 'staff', 'client']) {
      people[role] = await identity();
      await db.query('UPDATE user_role_assignments SET role_code=$2 WHERE profile_id=$1', [people[role].profileId, role]);
    }
    people.unassigned = await identity();
    await db.query('DELETE FROM user_role_assignments WHERE profile_id=$1', [people.unassigned.profileId]);
    people.banned = await identity();
    await db.query("UPDATE auth.users SET banned_until=now() + interval '1 day' WHERE id=$1", [people.banned.userId]);
    for (const { userId, profileId } of Object.values(people)) assert.equal(await lookup(caller, userId), profileId);

    await db.query("UPDATE user_role_assignments SET role_code='client' WHERE profile_id=$1", [people.admin.profileId]);
    assert.equal(await lookup(caller, people.admin.userId), people.admin.profileId);
    const removed = await identity();
    await db.query('DELETE FROM profiles WHERE id=$1', [removed.profileId]);
    assert.equal(await lookup(caller, removed.userId), null);
    assert.equal(await lookup(caller, randomUUID()), null);
    assert.equal(await lookup(anonymous, ''), null);

    // GET requests may only call functions that cannot write.
    const { rows } = await db.query("SELECT provolatile FROM pg_proc WHERE oid='public.current_profile_id()'::regprocedure");
    assert.equal(rows[0].provolatile, 's');
  });

  await check('Activity checks staff and session once per statement while filtering individual events', async () => {
    const { userId, profileId } = await identity(), sessionId = randomUUID();
    const marker = randomUUID();
    await db.query('BEGIN');
    try {
      await db.query("UPDATE user_role_assignments SET role_code='staff' WHERE profile_id=$1", [profileId]);
      await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)', [sessionId, userId]);
      await db.query(`
        INSERT INTO app_activity_events(domain,event_type,entity_table,entity_id,summary)
        SELECT CASE WHEN n % 2 = 0 THEN 'crm' ELSE 'admin' END, 'synthetic', 'synthetic', $1, 'Synthetic'
        FROM generate_series(1,100) n`, [marker]);
      await db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",
        [userId, JSON.stringify({ sub: userId, session_id: sessionId })]);
      await db.query("SET LOCAL track_functions='all'; SET LOCAL ROLE authenticated");
      const visible = async () => (await db.query('SELECT domain FROM app_activity_events WHERE entity_id=$1', [marker])).rows;
      assert.deepEqual(await visible(), Array(50).fill({ domain: 'crm' }));
      await db.query('RESET ROLE');
      const calls = await db.query(`
        SELECT funcname, calls::int FROM pg_stat_xact_user_functions
        WHERE funcid IN ('public.is_staff()'::regprocedure, 'bw_auth_private.has_live_session()'::regprocedure)
        ORDER BY funcname`);
      assert.deepEqual(calls.rows, [{ funcname: 'has_live_session', calls: 1 }, { funcname: 'is_staff', calls: 1 }]);
      await db.query("UPDATE user_role_assignments SET role_code='client' WHERE profile_id=$1", [profileId]);
      await db.query('SET LOCAL ROLE authenticated');
      assert.deepEqual(await visible(), []);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  await check('Unread summary is exact to 99, stops at 100 and honors dismissals, seen time, own events and role', async () => {
    const { profileId } = await identity(), { profileId: actorId } = await identity();
    await db.query('BEGIN');
    try {
      await db.query('DELETE FROM app_activity_events');
      const role = code => db.query('UPDATE user_role_assignments SET role_code=$2 WHERE profile_id=$1', [profileId, code]);
      const add = (count, actor = actorId, domain = 'crm') => db.query(`
        INSERT INTO app_activity_events(domain,event_type,entity_table,summary,actor_profile_id,created_at)
        SELECT $3,'synthetic','synthetic','Synthetic',$2,now()-interval '1 hour' FROM generate_series(1,$1::int)`, [count, actor, domain]);
      const summary = async () => (await db.query('SELECT seen_at, unread_count::int AS n FROM current_notification_summary($1)', [profileId])).rows;
      await role('staff');
      assert.deepEqual(await summary(), [{ seen_at: null, n: 0 }]);
      await add(5, profileId);
      await add(5, actorId, 'admin');
      assert.equal((await summary())[0].n, 0);
      for (const [more, expected] of [[1, 1], [98, 99], [1, 100], [1, 100], [500, 100]]) {
        await add(more);
        assert.equal((await summary())[0].n, expected);
      }
      await db.query(`INSERT INTO user_notification_dismissals(profile_id,activity_event_id)
        SELECT $1,id FROM app_activity_events WHERE domain='crm' AND actor_profile_id=$2 LIMIT 502`, [profileId, actorId]);
      assert.equal((await summary())[0].n, 99);
      await role('client');
      assert.equal((await summary())[0].n, 0);
      await role('staff');
      await db.query("INSERT INTO user_notification_state(profile_id,alerts_seen_at) VALUES($1,now()-interval '30 minutes')", [profileId]);
      const [seen] = await summary();
      assert.equal(seen.n, 0);
      assert.ok(seen.seen_at instanceof Date);
      for (const denied of ['anon', 'authenticated']) {
        await db.query('SAVEPOINT denied');
        await db.query(`SET LOCAL ROLE ${denied}`);
        await assert.rejects(summary(), error => error.code === '42501');
        await db.query('ROLLBACK TO denied');
      }
    } finally {
      await db.query('ROLLBACK');
    }
  });

  await check('Repeat activity optimization preserves a custom policy restriction', async () => {
    const migration = await readFile(new URL('../../packages/create-bw-app/template/supabase/modules/core/migrations/20261215120340_activity_staff_policy_initplan.sql', import.meta.url), 'utf8');
    await db.query('BEGIN');
    try {
      await db.query(`ALTER POLICY "Staff can view app activity events" ON app_activity_events USING (false)`);
      await db.query(migration);
      const policy = await db.query(`SELECT qual FROM pg_policies WHERE schemaname='public' AND tablename='app_activity_events'
        AND policyname='Staff can view app activity events'`);
      assert.equal(policy.rows[0].qual, 'false');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  await check('Activity and Storage policies require both live identity and independent row access', async () => {
    const { userId, profileId } = await identity(), other = await identity();
    const id = randomUUID(), item = randomUUID(), event = randomUUID();
    await db.query('BEGIN');
    try {
      await db.query(`
        GRANT USAGE ON SCHEMA storage TO authenticated;
        GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated;
        CREATE POLICY fixture_owner ON storage.objects FOR ALL TO authenticated
          USING (owner_id = auth.uid()::text) WITH CHECK (owner_id = auth.uid()::text);
      `);
      await db.query("UPDATE user_role_assignments SET role_code='staff' WHERE profile_id=$1", [profileId]);
      await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)', [id, userId]);
      await db.query("INSERT INTO app_activity_events(id,domain,event_type,entity_table,summary) VALUES($1,'crm','synthetic','synthetic','Synthetic')", [event]);
      const claims = sessionId => db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",
        [userId, JSON.stringify({ sub: userId, session_id: sessionId })]);
      const visible = async count => {
        assert.equal((await db.query('SELECT id FROM app_activity_events WHERE id=$1', [event])).rowCount, count);
        assert.equal((await db.query('SELECT id FROM storage.objects WHERE id=$1', [item])).rowCount, count);
      };
      await db.query('SET LOCAL ROLE authenticated');
      await claims(id);
      await db.query('INSERT INTO storage.objects VALUES($1,$2)', [item, userId]);
      await visible(1);
      await db.query('SAVEPOINT forbidden');
      await assert.rejects(db.query('UPDATE storage.objects SET owner_id=$1 WHERE id=$2', [other.userId, item]), e => e.code === '42501');
      await db.query('ROLLBACK TO forbidden');
      for (const missing of [undefined, 'malformed', randomUUID()]) {
        await claims(missing);
        await visible(0);
      }
      await claims(id);
      await db.query('RESET ROLE');
      await db.query('DELETE FROM auth.sessions WHERE id=$1', [id]);
      await db.query('SET LOCAL ROLE authenticated');
      await visible(0);
      assert.equal((await db.query('UPDATE storage.objects SET owner_id=$1 WHERE id=$2', [userId, item])).rowCount, 0);
      assert.equal((await db.query('DELETE FROM storage.objects WHERE id=$1', [item])).rowCount, 0);
      await assert.rejects(db.query('INSERT INTO storage.objects VALUES($1,$2)', [randomUUID(), userId]), e => e.code === '42501');
    } finally {
      await db.query('ROLLBACK');
    }
  });

  for (const banFirst of [true, false]) {
    await check(`Concurrent ${banFirst ? 'ban' : 'sign-in'} first leaves no session after disablement`, async () => {
      const { userId } = await identity();
      const first = await connect(), second = await connect();
      const ban = client => client.query("UPDATE auth.users SET banned_until=now()+interval '1 day' WHERE id=$1", [userId]);
      const login = client => client.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)', [randomUUID(), userId]);
      await first.query('BEGIN');
      try {
        await (banFirst ? ban : login)(first);
        const pending = (banFirst ? login : ban)(second).then(() => null, error => error.code);
        await waitForLock(second);
        await first.query('COMMIT');
        assert.equal(await pending, banFirst ? '42501' : null);
      } finally {
        await first.query('ROLLBACK');
      }
      assert.equal((await db.query('SELECT id FROM auth.sessions WHERE user_id=$1', [userId])).rowCount, 0);
    });
  }
}
