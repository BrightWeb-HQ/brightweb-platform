import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Runs after the Projects migration history is applied. The expected results
// replay the previous PostgREST queries over rows the caller can see, so the
// RPC is checked against the old contract rather than against its own SQL.
const PRIORITY = { urgent: 0, high: 1, medium: 2, low: 3 };
const STATE = { blocked: 0, overdue: 1, today: 2, soon: 3 };
const byDueUpdatedId = (a, b) =>
  (a.due_date ?? '9999-12-31').localeCompare(b.due_date ?? '9999-12-31') ||
  b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id);

function legacyDashboard(rows, { today, next7, profile, limit, offset }) {
  const active = rows.filter(row => row.status !== 'done' && (!profile || row.assignee_profile_id === profile));
  const state = row => row.status === 'blocked' ? 'blocked'
    : row.due_date === null ? null
    : row.due_date < today ? 'overdue'
    : row.due_date === today ? 'today'
    : row.due_date <= next7 ? 'soon' : null;
  const attention = active.filter(row => state(row) !== null).sort((a, b) =>
    STATE[state(a)] - STATE[state(b)] || PRIORITY[a.priority] - PRIORITY[b.priority] || byDueUpdatedId(a, b));
  const shape = ({ assignee_profile_id, ...row }) => row;
  return {
    total: active.length,
    due_this_week: active.filter(row => row.status !== 'blocked' && row.due_date !== null && row.due_date >= today && row.due_date <= next7).length,
    overdue: active.filter(row => row.status !== 'blocked' && row.due_date !== null && row.due_date < today).length,
    blocked: active.filter(row => row.status === 'blocked').length,
    attention_total: attention.length,
    tasks: [...active].sort(byDueUpdatedId).slice(offset, offset + limit).map(shape),
    attention_tasks: attention.slice(0, 6).map(shape),
  };
}

const visibleRows = client => client.query(`
  SELECT t.id::text, t.project_id::text, t.milestone_id::text, t.title, t.status, t.priority,
         t.due_date::text, t.blocked_reason, to_jsonb(t.updated_at)#>>'{}' AS updated_at,
         t.assignee_profile_id::text,
         CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('name', p.name, 'code', p.code) END AS projects
  FROM project_tasks t LEFT JOIN projects p ON p.id = t.project_id`).then(result => result.rows);

const dashboard = (client, args) => client.query(
  'SELECT get_tasks_dashboard($1,$2,$3,$4,$5) AS result',
  [args.today, args.next7, args.profile, args.limit, args.offset],
).then(result => result.rows[0].result);

export async function checkTasksDashboard({ db, connect, check }) {
  async function identity(role) {
    const user = randomUUID();
    await db.query('INSERT INTO auth.users(id,email,email_confirmed_at) VALUES($1,$2,now())', [user, `${user}@example.invalid`]);
    const profile = (await db.query('SELECT id::text FROM profiles WHERE user_id=$1', [user])).rows[0].id;
    await db.query('INSERT INTO user_role_assignments(profile_id,role_code) VALUES($1,$2) ON CONFLICT(profile_id) DO UPDATE SET role_code=excluded.role_code', [profile, role]);
    const client = await connect('authenticated');
    await client.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.jwt.claims',$2,false)", [user, JSON.stringify({ sub: user, role: 'authenticated' })]);
    return { profile, client };
  }
  const admin = await identity('admin'), staff = await identity('staff'), otherStaff = await identity('staff'), focus = await identity('staff');
  const organization = randomUUID();
  await db.query("INSERT INTO organizations(id,name) VALUES($1,'Dashboard fixture')", [organization]);
  const createProject = async (name, members, org = organization) => (await admin.client.query(
    'SELECT project_id FROM create_project_with_client_access($1,$2,$3,$4,$5)',
    [randomUUID(), { name, primary_organization_id: org }, [org],
      JSON.stringify(members), JSON.stringify({ mode: 'hidden', organization_ids: [] })],
  )).rows[0].project_id;
  // Staff sees only the first project; the other staff member works on both.
  const visible = await createProject('Dashboard visible', [{ profile_id: staff.profile, role: 'owner' }, { profile_id: otherStaff.profile, role: 'contributor' }, { profile_id: focus.profile, role: 'contributor' }]);
  const hidden = await createProject('Dashboard hidden', [{ profile_id: otherStaff.profile, role: 'owner' }]);
  await db.query("UPDATE projects SET code='DASH-1' WHERE id=$1", [visible]);

  const today = '2026-07-24', next7 = '2026-07-31';
  const dues = [null, '2026-07-01', '2026-07-23', today, '2026-07-25', '2026-07-31', '2026-08-01', '2026-09-01'];
  const statuses = ['todo', 'in_progress', 'blocked', 'done'];
  const priorities = ['urgent', 'high', 'medium', 'low'];
  const assignees = [staff.profile, otherStaff.profile, null];
  const values = [];
  let n = 0;
  for (const project of [visible, hidden]) for (const due of dues) for (const status of statuses) for (const priority of priorities) {
    // Shared timestamps force the id tie-breaker; assignees vary scoping.
    const updated = `2026-07-${String(10 + (n % 3)).padStart(2, '0')}T08:00:00Z`;
    const assignee = project === hidden && assignees[n % 3] === staff.profile ? null : assignees[n % 3];
    values.push([randomUUID(), project, `Task ${n}`, status, priority, due, assignee, status === 'blocked' ? 'Waiting' : null, updated]);
    n++;
  }
  // A short list where every attention state competes for the six slots:
  // state outranks priority, so low-priority work due today precedes urgent work due soon.
  for (const [status, priority, due] of [
    ['todo', 'urgent', '2026-08-15'], ['todo', 'urgent', '2026-07-30'], ['in_progress', 'urgent', '2026-07-25'],
    ['todo', 'low', today], ['in_progress', 'medium', today], ['todo', 'low', '2026-07-02'],
    ['blocked', 'low', null], ['todo', 'high', null], ['done', 'urgent', '2026-07-01'],
  ]) values.push([randomUUID(), visible, `Focus ${n++}`, status, priority, due, focus.profile, null, '2026-07-12T08:00:00Z']);
  for (const row of values) {
    await db.query('INSERT INTO project_tasks(id,project_id,title,status,priority,due_date,assignee_profile_id,blocked_reason,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', row);
  }
  await db.query('UPDATE project_tasks SET updated_at=v.updated FROM (SELECT unnest($1::uuid[]) id, unnest($2::timestamptz[]) updated) v WHERE project_tasks.id=v.id',
    [values.map(row => row[0]), values.map(row => row[8])]);

  await check('tasks dashboard RPC runs as the caller with a fixed search path', async () => {
    const fn = (await db.query("SELECT p.prosecdef, p.provolatile, p.proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='get_tasks_dashboard'")).rows;
    assert.equal(fn.length, 1);
    assert.equal(fn[0].prosecdef, false);
    assert.equal(fn[0].provolatile, 's');
    assert.deepEqual(fn[0].proconfig, ['search_path=""']);
    const grants = (await db.query("SELECT r AS role, has_function_privilege(r,'public.get_tasks_dashboard(date,date,uuid,integer,integer)','EXECUTE') AS allowed FROM unnest(ARRAY['anon','authenticated','service_role']) r")).rows;
    assert.deepEqual(grants, [{ role: 'anon', allowed: false }, { role: 'authenticated', allowed: true }, { role: 'service_role', allowed: true }]);
    await assert.rejects(dashboard(await connect('anon'), { today, next7, profile: null, limit: 50, offset: 0 }), error => error.code === '42501');
  });

  const scenarios = [
    ['admin unscoped first page', admin, { profile: null, limit: 50, offset: 0 }],
    ['admin scoped to staff second page', admin, { profile: staff.profile, limit: 7, offset: 7 }],
    ['staff own tasks under RLS', staff, { profile: staff.profile, limit: 100, offset: 0 }],
    ['staff unscoped under RLS', staff, { profile: null, limit: 10, offset: 20 }],
    ['staff page past the end', staff, { profile: staff.profile, limit: 50, offset: 500 }],
    ['mixed attention states for one profile', admin, { profile: focus.profile, limit: 50, offset: 0 }],
    ['other staff scoped to staff', otherStaff, { profile: staff.profile, limit: 50, offset: 0 }],
  ];
  for (const [label, actor, window] of scenarios) {
    await check(`tasks dashboard RPC matches the previous queries: ${label}`, async () => {
      const args = { today, next7, ...window };
      const rows = await visibleRows(actor.client);
      const expected = legacyDashboard(rows, args);
      const actual = await dashboard(actor.client, args);
      assert.deepEqual(actual, expected);
      if (actor === admin && !window.profile) assert.ok(expected.total > 50 && expected.attention_total > 6);
      if (window.profile === focus.profile) {
        assert.deepEqual(actual.attention_tasks.map(task => `${task.status}:${task.priority}:${task.due_date}`), [
          'blocked:low:null', 'todo:low:2026-07-02', 'in_progress:medium:2026-07-24',
          'todo:low:2026-07-24', 'in_progress:urgent:2026-07-25', 'todo:urgent:2026-07-30',
        ]);
        assert.deepEqual([actual.total, actual.due_this_week, actual.overdue, actual.blocked, actual.attention_total], [8, 4, 1, 1, 6]);
      }
    });
  }

  await check('tasks dashboard RPC never returns rows hidden by RLS', async () => {
    const ids = new Set((await visibleRows(staff.client)).map(row => row.id));
    assert.ok(ids.size > 0);
    const hiddenIds = new Set(values.filter(row => row[1] === hidden).map(row => row[0]));
    assert.ok([...ids].every(id => !hiddenIds.has(id)));
    const actual = await dashboard(staff.client, { today, next7, profile: null, limit: 100, offset: 0 });
    for (const task of [...actual.tasks, ...actual.attention_tasks]) assert.ok(ids.has(task.id));
  });

  await check('tasks dashboard RPC rejects invalid windows without reading', async () => {
    for (const args of [
      { today: null, next7, profile: null, limit: 50, offset: 0 },
      { today, next7: '2026-07-01', profile: null, limit: 50, offset: 0 },
      { today, next7, profile: null, limit: 0, offset: 0 },
      { today, next7, profile: null, limit: 101, offset: 0 },
      { today, next7, profile: null, limit: 50, offset: -1 },
    ]) await assert.rejects(dashboard(admin.client, args), error => error.code === '22023');
  });

  // Row-level security for projects, tasks, members and milestones: the optimized policies
  // must return exactly what the previous per-row helper expressions allowed.
  const legacyVisibility = async user => {
    await db.query('BEGIN');
    try {
      await db.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [user]);
      const projects = (await db.query('SELECT id::text FROM projects WHERE is_admin() OR (is_staff() AND (is_project_team_member(id) OR is_project_org_admin(id))) ORDER BY 1')).rows.map(row => row.id);
      const tasks = (await db.query('SELECT id::text FROM project_tasks WHERE is_admin() OR (is_staff() AND is_project_team_member(project_id)) ORDER BY 1')).rows.map(row => row.id);
      const members = (await db.query('SELECT id::text FROM project_members WHERE is_admin() OR (is_staff() AND is_project_team_member(project_id)) ORDER BY 1')).rows.map(row => row.id);
      const milestones = (await db.query("SELECT id::text FROM project_milestones WHERE is_admin() OR (is_staff() AND is_project_team_member(project_id)) OR (visibility = 'client' AND can_current_client_view_project(project_id)) ORDER BY 1")).rows.map(row => row.id);
      return { projects, tasks, members, milestones };
    } finally { await db.query('ROLLBACK'); }
  };
  const actualVisibility = async client => ({
    projects: (await client.query('SELECT id::text FROM projects ORDER BY 1')).rows.map(row => row.id),
    tasks: (await client.query('SELECT id::text FROM project_tasks ORDER BY 1')).rows.map(row => row.id),
    members: (await client.query('SELECT id::text FROM project_members ORDER BY 1')).rows.map(row => row.id),
    milestones: (await client.query('SELECT id::text FROM project_milestones ORDER BY 1')).rows.map(row => row.id),
  });
  const nothing = { projects: [], tasks: [], members: [], milestones: [] };
  const userOf = async profile => (await db.query('SELECT user_id::text FROM profiles WHERE id=$1', [profile])).rows[0].user_id;
  const assertSameAsLegacy = async (label, actor) => {
    const expected = await legacyVisibility(await userOf(actor.profile));
    assert.deepEqual(await actualVisibility(actor.client), expected, label);
    return expected;
  };

  const otherOrganization = randomUUID();
  await db.query("INSERT INTO organizations(id,name) VALUES($1,'Dashboard other tenant')", [otherOrganization]);
  const orgAdminStaff = await identity('staff'), orgAdminClient = await identity('client'), clientMember = await identity('client');
  const roleless = await identity('staff'), revokedStaff = await identity('staff'), demotedStaff = await identity('staff');
  await db.query('DELETE FROM user_role_assignments WHERE profile_id=$1', [roleless.profile]);
  await db.query("INSERT INTO organization_members(organization_id,profile_id,role) VALUES($1,$2,'admin'),($1,$3,'admin')", [otherOrganization, orgAdminStaff.profile, orgAdminClient.profile]);
  const tenantProject = await createProject('Dashboard tenant', [{ profile_id: revokedStaff.profile, role: 'contributor' }, { profile_id: demotedStaff.profile, role: 'observer' }], otherOrganization);
  // A client role listed as a member must still see nothing; ignore if membership sync refuses it.
  await db.query("INSERT INTO project_members(project_id,profile_id,role) VALUES($1,$2,'observer') ON CONFLICT DO NOTHING", [visible, clientMember.profile]).catch(() => {});
  const tenantTasks = [randomUUID(), randomUUID()];
  for (const id of tenantTasks) await db.query("INSERT INTO project_tasks(id,project_id,title,status,priority) VALUES($1,$2,'Tenant task','todo','medium')", [id, tenantProject]);
  const milestoneIds = {};
  for (const [name, project] of Object.entries({ visible, hidden, tenantProject })) for (const visibility of ['client', 'staff']) {
    milestoneIds[`${name}:${visibility}`] = (await admin.client.query("INSERT INTO project_milestones(project_id,title,visibility) VALUES($1,'Milestone',$2) RETURNING id::text", [project, visibility])).rows[0].id;
  }
  const anonymous = await connect('anon');

  await check('project membership sets cannot be queried directly by signed-in users', async () => {
    for (const helper of ['current_project_team_ids', 'current_org_admin_project_ids']) {
      assert.equal((await db.query('SELECT to_regprocedure($1) AS rpc', [`public.${helper}()`])).rows[0].rpc, null);
      for (const actor of [orgAdminClient, staff]) {
        await assert.rejects(actor.client.query(`SELECT * FROM bw_project_access.${helper}()`), error => error.code === '42501');
      }
    }
  });

  await check('project SELECT policies keep names, commands and roles and evaluate role checks once per statement', async () => {
    const policies = (await db.query("SELECT tablename, policyname, cmd, roles::text[] AS roles, qual FROM pg_policies WHERE schemaname='public' AND tablename IN ('projects','project_tasks','project_members','project_milestones') AND cmd='SELECT' ORDER BY 1")).rows;
    assert.deepEqual(policies.map(({ tablename, policyname, cmd, roles }) => ({ tablename, policyname, cmd, roles })), [
      { tablename: 'project_members', policyname: 'Project staff view project members', cmd: 'SELECT', roles: ['authenticated'] },
      { tablename: 'project_milestones', policyname: 'Authorized users view project milestones', cmd: 'SELECT', roles: ['authenticated'] },
      { tablename: 'project_tasks', policyname: 'Project staff view project tasks', cmd: 'SELECT', roles: ['authenticated'] },
      { tablename: 'projects', policyname: 'Project staff view projects', cmd: 'SELECT', roles: ['authenticated'] },
    ]);
    for (const { qual } of policies) {
      assert.match(qual, /\( SELECT is_admin\(\)/);
      assert.match(qual, /\( SELECT is_staff\(\)/);
      assert.doesNotMatch(qual, /is_project_team_member|is_project_org_admin/);
    }
    const helpers = (await db.query("SELECT p.proname, p.prosecdef, p.provolatile, p.proconfig, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='bw_project_access' AND p.proname IN ('current_project_team_ids','current_org_admin_project_ids') ORDER BY 1")).rows;
    assert.deepEqual(helpers, ['current_org_admin_project_ids', 'current_project_team_ids'].map(proname => ({ proname, prosecdef: true, provolatile: 's', proconfig: ['search_path=""'], anon: false, authenticated: true })));
    for (const table of ['project_tasks', 'project_members', 'project_milestones']) {
      const plan = (await staff.client.query(`EXPLAIN (COSTS OFF) SELECT id FROM ${table} WHERE created_at <= now()`)).rows.map(row => row['QUERY PLAN']).join('\n');
      assert.match(plan, /InitPlan/, table);
      assert.match(plan, /hashed SubPlan/, table);
      assert.doesNotMatch(plan, /is_project_team_member/, table);
    }
  });

  const matrix = [
    ['administrator sees every project and task', admin],
    ['staff on two projects', otherStaff],
    ['staff owner sees only team projects and tasks', staff],
    ['staff contributor on one project', focus],
    ['staff organization admin sees projects but not their tasks', orgAdminStaff],
    ['client organization admin is denied', orgAdminClient],
    ['client listed as project member is denied', clientMember],
    ['profile without a role is denied', roleless],
    ['staff contributor on tenant project', revokedStaff],
    ['staff observer on tenant project', demotedStaff],
  ];
  for (const [label, actor] of matrix) {
    await check(`project RLS matches the previous helper rules: ${label}`, async () => {
      const expected = await assertSameAsLegacy(label, actor);
      if (actor === admin) assert.ok(expected.tasks.includes(tenantTasks[0]) && expected.projects.includes(hidden));
      if (actor === staff) assert.ok(expected.projects.includes(visible) && !expected.projects.includes(hidden) && !expected.tasks.includes(tenantTasks[0]));
      if (actor === otherStaff) assert.ok(expected.projects.includes(hidden) && expected.tasks.some(id => values.some(row => row[0] === id && row[1] === hidden)));
      if (actor === orgAdminStaff) assert.deepEqual([expected.projects.includes(tenantProject), expected.tasks.length], [true, 0]);
      if ([orgAdminClient, clientMember, roleless].includes(actor)) assert.deepEqual(expected, nothing);
      if (actor === admin) assert.ok(Object.values(milestoneIds).every(id => expected.milestones.includes(id)));
      if (actor === staff || actor === focus) assert.deepEqual([expected.members.length, expected.milestones], [3, [milestoneIds['visible:client'], milestoneIds['visible:staff']].sort()]);
      if (actor === orgAdminStaff) assert.deepEqual([expected.members, expected.milestones], [[], []]);
    });
  }

  await check('client milestone reads follow the project client access mode', async () => {
    const granted = await identity('client'), notSelected = await identity('client'), outsider = await identity('client');
    await db.query("INSERT INTO organization_members(organization_id,profile_id,role) VALUES($1,$2,'member'),($1,$3,'member'),($4,$5,'member')", [organization, granted.profile, notSelected.profile, otherOrganization, outsider.profile]);
    const setAccess = access => admin.client.query('SELECT set_project_client_access($1,$2,$3::uuid[],$4::jsonb)',
      [visible, access, access === 'hidden' ? [] : [organization], JSON.stringify(access === 'selected_clients' ? [{ organization_id: organization, profile_id: granted.profile }] : [])]);
    const clientMilestone = [milestoneIds['visible:client']];
    for (const [access, grantedSees, notSelectedSees] of [
      ['hidden', [], []],
      ['all_org_clients', clientMilestone, clientMilestone],
      ['selected_clients', clientMilestone, []],
      ['hidden', [], []],
    ]) {
      await setAccess(access);
      for (const [actor, sees] of [[granted, grantedSees], [notSelected, notSelectedSees], [outsider, []]]) {
        assert.deepEqual(await assertSameAsLegacy(`client access ${access}`, actor), { ...nothing, milestones: sees });
      }
    }
    // Archiving a project does not by itself change what a client may read.
    await setAccess('all_org_clients');
    await db.query('UPDATE projects SET archived_at=now() WHERE id=$1', [visible]);
    assert.deepEqual((await assertSameAsLegacy('archived project', granted)).milestones, clientMilestone);
    await db.query('UPDATE projects SET archived_at=NULL WHERE id=$1', [visible]);
    await setAccess('hidden');
  });

  await check('project RLS denies anonymous reads and callers without a session', async () => {
    // Anonymous callers have no SELECT policy: no rows, or no table privilege at all.
    for (const table of ['projects', 'project_tasks', 'project_members', 'project_milestones']) {
      const rows = await anonymous.query(`SELECT id FROM ${table}`).then(result => result.rows, error => { assert.equal(error.code, '42501'); return []; });
      assert.deepEqual(rows, []);
    }
    const unauthenticated = await connect('authenticated');
    assert.deepEqual(await actualVisibility(unauthenticated), nothing);
  });

  await check('project RLS follows membership removal, re-grant and role changes on the next statement', async () => {
    const window = { today, next7, profile: null, limit: 100, offset: 0 };
    assert.equal((await dashboard(revokedStaff.client, window)).total, 2);
    await db.query('DELETE FROM project_members WHERE project_id=$1 AND profile_id=$2', [tenantProject, revokedStaff.profile]);
    assert.deepEqual(await assertSameAsLegacy('after membership removal', revokedStaff), nothing);
    assert.equal((await dashboard(revokedStaff.client, window)).total, 0);
    await db.query("INSERT INTO project_members(project_id,profile_id,role) VALUES($1,$2,'observer')", [tenantProject, revokedStaff.profile]);
    assert.deepEqual((await assertSameAsLegacy('after membership re-grant', revokedStaff)).projects, [tenantProject]);
    assert.equal((await dashboard(revokedStaff.client, window)).total, 2);
    // Project members cannot be demoted, so the organization-admin path shows the role change.
    assert.deepEqual((await assertSameAsLegacy('before demotion', orgAdminStaff)).projects, [tenantProject]);
    await db.query("UPDATE user_role_assignments SET role_code='client' WHERE profile_id=$1", [orgAdminStaff.profile]);
    assert.deepEqual(await assertSameAsLegacy('after demotion', orgAdminStaff), nothing);
    await db.query("UPDATE user_role_assignments SET role_code='admin' WHERE profile_id=$1", [orgAdminStaff.profile]);
    assert.ok((await assertSameAsLegacy('after promotion', orgAdminStaff)).tasks.includes(tenantTasks[1]));
    assert.equal((await dashboard(orgAdminStaff.client, window)).total, (await dashboard(admin.client, window)).total);
  });

  await admin.client.query('DELETE FROM projects WHERE id = ANY($1::uuid[])', [[visible, hidden, tenantProject]]);
}
