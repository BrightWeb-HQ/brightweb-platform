import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const DIRECTORY = 'SELECT p.id FROM user_role_assignments a JOIN profiles p ON p.id = a.profile_id';
const migrationUrl = new URL('../../packages/create-bw-app/template/supabase/modules/admin/migrations/20261226101000_admin_directory_policy_initplan.sql', import.meta.url);

export async function checkAdminDirectory({ db, connect, check, identity }) {
  const admin = await identity(), staff = await identity(), client = await identity();
  const setRole = (user, role) => db.query('UPDATE user_role_assignments SET role_code=$2 WHERE profile_id=$1', [user.profileId, role]);
  await setRole(admin, 'admin');
  await setRole(staff, 'staff');
  const total = (await db.query(`SELECT count(*)::int n FROM (${DIRECTORY}) d`)).rows[0].n;
  const signIn = async (user) => {
    const caller = await connect('authenticated');
    await caller.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user?.userId ?? '']);
    return caller;
  };
  const count = async (caller, table) => (await caller.query(`SELECT count(*)::int n FROM ${table}`)).rows[0].n;

  await check('Admin directory looks the caller role up once per statement', async () => {
    assert.ok(total > 2);
    // Call counts are kept per connection, so start from one with none.
    const reader = await connect();
    await reader.query('BEGIN');
    try {
      await reader.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [admin.userId]);
      await reader.query("SET LOCAL track_functions='all'; SET LOCAL ROLE authenticated");
      assert.equal((await reader.query(DIRECTORY)).rows.length, total);
      await reader.query('RESET ROLE');
      const calls = await reader.query(`
        SELECT funcname, calls::int FROM pg_stat_xact_user_functions
        WHERE funcid IN ('public.is_admin()'::regprocedure, 'public.is_staff()'::regprocedure)
        ORDER BY funcname`);
      assert.deepEqual(calls.rows, [{ funcname: 'is_admin', calls: 1 }, { funcname: 'is_staff', calls: 1 }]);
    } finally {
      await reader.query('ROLLBACK');
    }
  });

  await check('Admin directory visibility stays separate for admin, staff, client and no identity', async () => {
    const profiles = await count(db, 'profiles');
    for (const [user, seenProfiles, seenRoles] of [[admin, profiles, total], [staff, 1, total], [client, 1, 1], [null, 0, 0]]) {
      const caller = await signIn(user);
      assert.equal(await count(caller, 'profiles'), seenProfiles);
      assert.equal(await count(caller, 'user_role_assignments'), seenRoles);
    }
  });

  await check('Admin directory applies a role change from the next statement of an open session', async () => {
    const caller = await signIn(admin);
    const read = async () => (await caller.query({ name: 'directory', text: DIRECTORY })).rows.length;
    assert.equal(await read(), total);
    await setRole(admin, 'staff');
    assert.equal(await read(), 1);
    await setRole(admin, 'client');
    assert.equal(await read(), 1);
    assert.equal(await count(caller, 'user_role_assignments'), 1);
    await setRole(admin, 'admin');
    assert.equal(await read(), total);
  });

  await check('Repeat admin directory optimization preserves customized policies', async () => {
    const migration = await readFile(migrationUrl, 'utf8');
    const policies = async () => (await db.query(`SELECT policyname, cmd, permissive, roles::text, qual, with_check FROM pg_policies
      WHERE schemaname='public' AND tablename IN ('profiles','user_role_assignments') ORDER BY tablename, policyname`)).rows;
    await db.query('BEGIN');
    try {
      const packaged = await policies();
      await db.query(migration);
      assert.deepEqual(await policies(), packaged);
      await db.query(`ALTER POLICY "Admins can view profiles" ON profiles USING (is_admin() AND email IS NOT NULL);
        ALTER POLICY "Staff can view role assignments" ON user_role_assignments USING (false);
        DROP POLICY "Users can view own role assignments" ON user_role_assignments`);
      const customized = await policies();
      await db.query(migration);
      assert.deepEqual(await policies(), customized);
    } finally {
      await db.query('ROLLBACK');
    }
  });
}
