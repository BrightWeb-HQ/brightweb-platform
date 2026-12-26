import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const COLUMNS = 'id, created_at, event_type, summary, payload, actor_profile_id';

// The three queries queryProjectActivity ran before the RPC, merged the same
// way. The RPC is checked against this contract, not against its own SQL.
async function legacyActivity(client, project, limit, offset) {
  const payload = `domain='projects' AND payload->>'project_id'='${project}'`;
  const direct = `domain='projects' AND entity_table='projects' AND entity_id='${project}'`;
  const page = where => client.query(`SELECT to_jsonb(e) AS row FROM (SELECT ${COLUMNS} FROM app_activity_events WHERE ${where} ORDER BY created_at DESC LIMIT ${offset + limit}) e`);
  const count = async where => (await client.query(`SELECT count(*)::int AS n FROM app_activity_events WHERE ${where}`)).rows[0].n;
  const rows = new Map();
  for (const where of [payload, direct]) for (const { row } of (await page(where)).rows) rows.set(row.id, row);
  return {
    total: await count(payload) + await count(direct) - await count(`${payload} AND entity_table='projects' AND entity_id='${project}'`),
    items: [...rows.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(offset, offset + limit),
  };
}

const activity = async (client, project, limit = 50, offset = 0) =>
  (await client.query('SELECT get_project_activity($1,$2,$3) AS result', [project, limit, offset])).rows[0].result;

export async function checkProjectActivity({ db, connect, check }) {
  const organization = randomUUID();
  await db.query("INSERT INTO organizations(id,name) VALUES($1,'Activity fixture')", [organization]);

  async function identity(role) {
    const user = randomUUID(), session = randomUUID();
    await db.query('INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [user, `${user}@example.invalid`]);
    await db.query('INSERT INTO auth.sessions(id,user_id) VALUES($1,$2)', [session, user]);
    const profile = (await db.query('SELECT id::text FROM profiles WHERE user_id=$1', [user])).rows[0].id;
    await db.query('DELETE FROM user_role_assignments WHERE profile_id=$1', [profile]);
    if (role) await db.query('INSERT INTO user_role_assignments(profile_id,role_code) VALUES($1,$2)', [profile, role]);
    const client = await connect('authenticated');
    await client.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.jwt.claims',$2,false)",
      [user, JSON.stringify({ sub: user, session_id: session, role: 'authenticated' })]);
    return { profile, session, client };
  }
  const admin = await identity('admin'), owner = await identity('staff'), member = await identity('staff');
  const outsider = await identity('staff'), orgAdmin = await identity('staff');
  const grantedClient = await identity('client'), otherClient = await identity('client'), noRole = await identity(null);
  const revoked = await identity('admin');
  await db.query('DELETE FROM auth.sessions WHERE id=$1', [revoked.session]);
  const service = await connect('service_role');

  const [project, other] = [randomUUID(), randomUUID()];
  // Owner and owner membership are checked together at commit.
  await db.query('BEGIN');
  await db.query("INSERT INTO projects(id,organization_id,name,owner_profile_id) VALUES($1,$3,'Activity A',$4),($2,$3,'Activity B',$5)",
    [project, other, organization, owner.profile, admin.profile]);
  await db.query("INSERT INTO project_members(project_id,profile_id,role) VALUES($1,$3,'owner'),($2,$4,'owner'),($1,$5,'contributor')",
    [project, other, owner.profile, admin.profile, member.profile]);
  await db.query('COMMIT');
  await db.query("INSERT INTO organization_members(organization_id,profile_id,role) VALUES($1,$2,'admin'),($1,$3,'member')",
    [organization, orgAdmin.profile, grantedClient.profile]);
  await admin.client.query("SELECT set_project_client_access($1,'all_org_clients',$2,'[]'::jsonb)", [project, [organization]]);
  assert.equal((await grantedClient.client.query('SELECT can_current_client_view_project($1) AS ok', [project])).rows[0].ok, true);

  // Fixture inserts above also write events; start from a known set.
  await db.query("DELETE FROM app_activity_events WHERE domain='projects' AND (entity_id=ANY($1) OR payload->>'project_id'=ANY($2))", [[project, other], [project, other]]);
  const oversized = 'x'.repeat(200_000).replace(/x/g, () => Math.random().toString(36)[2] ?? 'x');
  const events = [
    ['projects', 'projects', project, { project_id: project }],
    ['projects', 'projects', project, {}],
    ['projects', 'projects', project, { project_id: null }],
    ['projects', 'projects', project, { project_id: '' }],
    ['projects', 'projects', project, { project_id: 'not-a-uuid' }],
    ['projects', 'projects', project, { project_id: 42 }],
    ['projects', 'projects', project, { project_id: `${project}-suffix` }],
    ['projects', 'projects', project, { project_id: project.toUpperCase() }],
    ['projects', 'projects', project, { project_id: oversized }],
    ['projects', 'projects', project, { project_id: other }],
    ['projects', 'projects', other, { project_id: project }],
    ['projects', 'projects', project, [project]],
    ['projects', 'projects', project, 'text'],
    ['projects', 'projects', null, { project_id: project }],
    ['projects', 'project_tasks', randomUUID(), { project_id: project, title: 'Task', nested: { a: [1, 2.5] } }],
    ['projects', 'project_tasks', null, { project_id: project }],
    ['projects', 'project_tasks', project, {}],
    ['projects', 'project_tasks', randomUUID(), { project_id: `${project}-suffix` }],
    ['projects', 'project_milestones', randomUUID(), { project_id: project }],
    ['projects', 'project_milestones', randomUUID(), {}],
    ['crm', 'projects', project, { project_id: project }],
    ['admin', 'project_tasks', randomUUID(), { project_id: project }],
  ];
  let minute = 0;
  for (const [domain, table, entity, payload] of events) await db.query(
    "INSERT INTO app_activity_events(created_at,domain,event_type,entity_table,entity_id,actor_profile_id,summary,payload) VALUES('2026-01-01T00:00:00Z'::timestamptz + $1 * interval '61.5 seconds',$2,'synthetic',$3,$4,$5,'Synthetic',$6::jsonb)",
    [minute++, domain, table, entity, minute % 2 ? owner.profile : null, JSON.stringify(payload)]);

  const actors = { admin, owner, member, orgAdmin, outsider, grantedClient, otherClient, noRole, revoked, service: { client: service } };
  const assertSame = async label => {
    const totals = {};
    for (const [name, { client }] of Object.entries(actors)) for (const id of [project, other, randomUUID()]) {
      for (const [limit, offset] of [[50, 0], [3, 0], [4, 4], [5, 100]]) {
        assert.deepEqual(await activity(client, id, limit, offset), await legacyActivity(client, id, limit, offset), `${label}: ${name} ${limit}/${offset}`);
      }
      if (id === project) totals[name] = (await activity(client, id)).total;
    }
    return totals;
  };

  await check('project activity returns the same events, order, totals and pages as the previous queries for every role', async () => {
    const totals = await assertSame('initial');
    assert.ok(totals.admin >= 15);
    assert.equal(totals.service, totals.admin);
    // The event whose payload names the other project is hidden from this project's team.
    for (const name of ['owner', 'member']) assert.equal(totals[name], totals.admin - 1, name);
    assert.equal(totals.orgAdmin, totals.admin);
    for (const name of ['outsider', 'grantedClient', 'otherClient', 'noRole', 'revoked']) assert.equal(totals[name], 0, name);
  });

  await check('project activity follows roles, memberships and sessions revoked between statements', async () => {
    await db.query('DELETE FROM project_members WHERE project_id=$1 AND profile_id=$2', [project, member.profile]);
    await db.query("UPDATE user_role_assignments SET role_code='client' WHERE profile_id=$1", [orgAdmin.profile]);
    await db.query('DELETE FROM auth.sessions WHERE id=$1', [owner.session]);
    const totals = await assertSame('revoked');
    assert.ok(totals.admin > 0);
    for (const name of ['member', 'owner', 'orgAdmin']) assert.equal(totals[name], 0, name);
  });

  await check('project activity obeys a customized activity policy', async () => {
    const before = (await db.query("SELECT qual FROM pg_policies WHERE tablename='app_activity_events' AND policyname='Staff can view app activity events'")).rows[0].qual;
    await db.query(`ALTER POLICY "Staff can view app activity events" ON app_activity_events USING (entity_table='project_tasks')`);
    try {
      assert.ok((await assertSame('custom policy')).admin > 0);
      await db.query(`ALTER POLICY "Staff can view app activity events" ON app_activity_events USING (false)`);
      assert.equal((await assertSame('closed policy')).admin, 0);
    } finally {
      await db.query(`ALTER POLICY "Staff can view app activity events" ON app_activity_events USING (${before})`);
    }
  });

  await check('project activity runs as the caller, keeps its id lookup out of the API schema, and rejects anonymous callers', async () => {
    const functions = (await db.query(`SELECT n.nspname AS schema, p.proname AS name, p.prosecdef AS definer, p.provolatile AS volatility, p.proconfig AS config,
      has_function_privilege('anon', p.oid, 'EXECUTE') AS anon FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE p.proname='get_project_activity' OR n.nspname='bw_project_activity' ORDER BY 1`)).rows;
    assert.deepEqual(functions, [
      { schema: 'bw_project_activity', name: 'event_ids', definer: true, volatility: 's', config: ['search_path=""'], anon: false },
      { schema: 'public', name: 'get_project_activity', definer: false, volatility: 's', config: ['search_path=""'], anon: false },
    ]);
    const anonymous = await connect('anon');
    await assert.rejects(activity(anonymous, project), error => error.code === '42501');
    assert.deepEqual((await legacyActivity(anonymous, project, 50, 0)).items, []);
    await assert.rejects(activity(admin.client, project, 101), error => error.code === '22023');
    await assert.rejects(activity(admin.client, project, 10, -1), error => error.code === '22023');
  });

  await check("project activity permission-checks only the project's own events", async () => {
    await db.query("INSERT INTO app_activity_events(domain,event_type,entity_table,entity_id,summary,payload) SELECT 'projects','synthetic','projects',$1::uuid,'Synthetic',jsonb_build_object('project_id',$1::uuid) FROM generate_series(1,500)", [other]);
    const claims = (await admin.client.query("SELECT current_setting('request.jwt.claims') AS claims")).rows[0].claims;
    const calls = async run => {
      await db.query('BEGIN');
      try {
        await db.query("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)", [JSON.parse(claims).sub, claims]);
        await db.query("SET LOCAL track_functions='all'; SET LOCAL ROLE authenticated");
        await run();
        return Number((await db.query("SELECT pg_stat_get_xact_function_calls('public.can_view_app_activity_event(text,text,uuid,jsonb)'::regprocedure) AS n")).rows[0].n);
      } finally { await db.query('ROLLBACK'); }
    };
    let total;
    const checked = await calls(async () => { total = (await activity(db, project)).total; });
    assert.ok(total > 0);
    assert.equal(checked, total);
    assert.ok(await calls(() => legacyActivity(db, project, 3, 0)) > 500);
  });
}
