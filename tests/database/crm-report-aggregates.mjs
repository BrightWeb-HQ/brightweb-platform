import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getCrmReportData } from "../../packages/module-crm/src/data.ts";

// Run with: node --experimental-strip-types --loader ./tests/support/ts-extension-loader.mjs tests/database/crm-report-aggregates.mjs
// A disposable PostgreSQL database applies the real core, admin, orgs and CRM
// migrations, then compares the aggregate report RPC with the legacy bounded
// row path for the same callers, past the legacy 5000 row cap.
const root = fileURLToPath(new URL("../../", import.meta.url));
const container = `bw-crm-report-${process.pid}`;
const docker = (args, input) => execFileSync("docker", args, { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 }).trim();
const sql = (source) => docker(["exec", "-i", container, "psql", "-h", "127.0.0.1", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-qAt"], source);
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const asUser = (n, query) => sql(`BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub = '${uid(n)}'; ${query}; ROLLBACK;`);
const json = (output) => JSON.parse(output || "null");
const migrations = ["core", "admin", "orgs", "crm"]
  .flatMap((module) => readdirSync(`${root}supabase/modules/${module}/migrations`)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => ({ name, rank: ["core", "admin", "orgs", "crm"].indexOf(module), path: `${root}supabase/modules/${module}/migrations/${name}` })))
  // Same-timestamp migrations apply in module order, as generated apps do.
  .sort((left, right) => left.name.slice(0, 14).localeCompare(right.name.slice(0, 14)) || left.rank - right.rank);
const reportMigration = "20261214120000_crm_report_aggregates.sql";
const initplanMigration = "20261214125000_crm_contact_staff_policy_initplan.sql";
const statusLogInitplanMigration = "20261226100000_crm_status_log_staff_policy_initplan.sql";
const migrationIndex = (name) => migrations.findIndex((migration) => migration.name === name);
const STAFF = 1, CLIENT = 2;

// A minimal Supabase client: RPC and table reads run as the given user.
function userClient(user, { withRpc = true } = {}) {
  return {
    async rpc(name) {
      if (!withRpc) return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${name}` } };
      try {
        return { data: json(asUser(user, `SELECT public.${name}()`)), error: null };
      } catch (error) {
        const message = String(error.stderr || error.message);
        return { data: null, error: { code: /function .* does not exist/.test(message) ? "42883" : "42501", message } };
      }
    },
    from(table) {
      const state = { table, columns: "*", range: null, inIds: null, count: false };
      const builder = {
        select(columns, options) { state.columns = columns; state.count = options?.count === "exact"; return builder; },
        order() { return builder; },
        range(from, to) { state.range = [from, to]; return builder; },
        in(_column, ids) { state.inIds = ids; return builder; },
        eq() { return builder; }, gte() { return builder; }, lte() { return builder; }, or() { return builder; }, limit() { return builder; },
        then(resolve, reject) {
          try {
            // The status timeline is not part of this change.
            if (!["crm_contacts", "organizations", "profiles"].includes(table)) return resolve({ data: [], error: null, count: 0 });
            const where = state.inIds ? `WHERE id IN (${state.inIds.map((id) => `'${id}'`).join(",")})` : "";
            const page = state.range ? `ORDER BY id OFFSET ${state.range[0]} LIMIT ${state.range[1] - state.range[0] + 1}` : "";
            const rows = json(asUser(user, `SELECT coalesce(json_agg(t), '[]') FROM (SELECT ${state.columns} FROM public.${table} ${where} ${page}) t`));
            const count = state.count ? Number(asUser(user, `SELECT count(*) FROM public.${table}`)) : null;
            resolve({ data: rows, error: null, count });
          } catch (error) { reject(error); }
        },
      };
      return builder;
    },
  };
}

const withoutTimestamp = ({ generatedAt, ...report }) => report;

function setup() {
  sql(`
    DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;
    DROP SCHEMA IF EXISTS bw_auth_private CASCADE;
    DROP SCHEMA IF EXISTS storage CASCADE;
    DROP SCHEMA IF EXISTS auth CASCADE; CREATE SCHEMA auth;
    CREATE SCHEMA IF NOT EXISTS extensions;
    CREATE TABLE auth.sessions(id uuid PRIMARY KEY, user_id uuid, not_after timestamptz);
    CREATE SCHEMA storage;
    CREATE TABLE storage.objects(id uuid PRIMARY KEY, owner_id text);
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    CREATE TABLE auth.users(id uuid PRIMARY KEY, banned_until timestamptz, email text, raw_user_meta_data jsonb, raw_app_meta_data jsonb, email_confirmed_at timestamptz);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_user::text $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
    GRANT USAGE ON SCHEMA public, auth, extensions TO authenticated, anon, service_role;
  `);
}

function applyMigrations(filter) {
  for (const migration of migrations.filter((migration, index) => filter(migration, index))) {
    try { sql(readFileSync(migration.path, "utf8")); } catch (error) { throw new Error(`${migration.name}: ${error.stderr || error.message}`); }
  }
  sql("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated; GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;");
}

// Deterministic data with ties, accented names, source spelling variants,
// unowned contacts, organizations without contacts and a hidden owner.
function seed(contactCount, startAt = 0) {
  sql(`
    INSERT INTO public.crm_contacts(id, first_name, email, status, source, owner_id, organization_id)
    SELECT
      ('10000000-0000-4000-8000-' || lpad(to_hex(i), 12, '0'))::uuid,
      'Contact ' || i,
      'contact-' || i || '@example.test',
      (ARRAY['lead','qualified','proposal','won','lost'])[1 + (i * 7) % 5],
      (ARRAY['website',' Website ','WEBSITE',NULL,'','referral_partner','Referral_Partner','event'])[1 + (i * 3) % 8],
      CASE WHEN i % 4 = 0 THEN NULL ELSE (SELECT id FROM public.profiles ORDER BY email OFFSET (i % 3) LIMIT 1) END,
      CASE WHEN i % 5 = 0 THEN NULL ELSE ('20000000-0000-4000-8000-' || lpad(to_hex(1 + (i % 9)), 12, '0'))::uuid END
    FROM generate_series(${startAt + 1}, ${startAt + contactCount}) i;
  `);
}

function seedPeopleAndOrganizations() {
  sql(`
    INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
      ('${uid(STAFF)}', 'staff@example.test', '{"first_name":"Sam","last_name":"Staff"}'),
      ('${uid(CLIENT)}', 'client@example.test', '{"first_name":"Casey"}'),
      ('${uid(3)}', 'owner-email-only@example.test', '{}');
    INSERT INTO public.profiles(email, first_name, last_name)
      SELECT email, first_name, last_name FROM (VALUES ('owner-a@example.test', 'Ana', 'Órfão'), ('owner-b@example.test', NULL, NULL)) v(email, first_name, last_name)
      WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.email = v.email);
    UPDATE public.user_role_assignments SET role_code = CASE
      WHEN profile_id = (SELECT id FROM public.profiles WHERE user_id = '${uid(STAFF)}') THEN 'staff' ELSE 'client' END;
    INSERT INTO public.organizations(id, name, industry, website_url)
    SELECT ('20000000-0000-4000-8000-' || lpad(to_hex(i), 12, '0'))::uuid,
      (ARRAY['Árvore','arvore','Zeta','Beta','Ébano','alfa','Delta','Gama','Ómega','Sem contactos','Também vazia'])[i],
      CASE WHEN i % 2 = 0 THEN 'Tech' END,
      CASE WHEN i % 3 = 0 THEN 'https://example.test/' || i END
    FROM generate_series(1, 11) i;
  `);
}

function staffReport(options) { return getCrmReportData(userClient(STAFF, options)); }

// Calls of the given functions made by one statement run as the user, read from
// this transaction's own function statistics (a count, not a timing).
function functionCalls(user, query, names = ["is_staff"]) {
  const list = names.map((name) => `'${name}'`).join(",");
  return Object.fromEntries(sql(`BEGIN; SET LOCAL track_functions = 'all';
    SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub = '${uid(user)}'; ${query};
    RESET ROLE; SELECT funcname || '=' || calls FROM pg_stat_xact_user_functions WHERE funcname IN (${list}); ROLLBACK;`)
    .split("\n").filter((line) => line.includes("=")).map((line) => line.split("=")).map(([name, calls]) => [name, Number(calls)]));
}

// Dashboard statistics for contacts and the last 30 days of status changes.
const contactStats = "SELECT row_to_json(s) FROM public.get_crm_contact_stats() s";
const STATUS_CHANGES = 1200;
function seedStatusLog() {
  sql(`INSERT INTO public.crm_status_log(contact_id, previous_status, new_status, changed_at)
    SELECT ('10000000-0000-4000-8000-' || lpad(to_hex(1 + i % 1500), 12, '0'))::uuid, 'lead',
      (ARRAY['qualified','won','lost'])[1 + i % 3], now() - (i || ' minutes')::interval
    FROM generate_series(1, ${STATUS_CHANGES}) i;`);
}

const reportBody = () => sql("SELECT prosrc FROM pg_proc WHERE proname = 'get_crm_report_aggregates'");
const contactPolicies = () => sql(`SELECT polname, polcmd, polroles::regrole[]::text, polpermissive, pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid)
  FROM pg_policy WHERE polrelid = 'public.crm_contacts'::regclass ORDER BY polname`);
const otherCrmPolicies = () => sql(`SELECT polrelid::regclass, polname, polcmd, polroles::regrole[]::text, polpermissive, pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid)
  FROM pg_policy WHERE polrelid IN ('public.crm_status_log'::regclass, 'public.crm_contact_organizations'::regclass) ORDER BY 1, 2`);
const setRole = (user, role) => `UPDATE public.user_role_assignments SET role_code = '${role}' WHERE profile_id = (SELECT id FROM public.profiles WHERE user_id = '${uid(user)}')`;
// Runs statements in one transaction; role changes happen as the superuser
// between statements so each later statement sees the new role.
const session = (steps) => sql(`BEGIN; ${steps.map((step) => step.as === undefined ? `RESET ROLE; ${step.sql};`
  : `SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub = '${step.as === null ? "" : uid(step.as)}'; ${step.sql};`).join(" ")} ROLLBACK;`).split("\n");

const postgresImage = process.env.BW_TEST_POSTGRES_IMAGE ?? "public.ecr.aws/docker/library/postgres:17-alpine@sha256:69bacad2d537e24ac7f3e54cf875c3f0c2e8a985a40db3f63d27ab777748cd67";
try {
  docker(["run", "--detach", "--rm", "--name", container, "-e", "POSTGRES_HOST_AUTH_METHOD=trust", postgresImage]);
  docker(["exec", container, "sh", "-c", "attempt=0; until pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; do attempt=$((attempt+1)); [ $attempt -lt 300 ] || exit 1; sleep 0.1; done"]);
  sql("CREATE ROLE authenticated; CREATE ROLE authenticator; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;");

  // Upgrade: an existing database from before the report RPC keeps the legacy
  // path. Every later migration is then applied in the real order.
  setup();
  applyMigrations((_migration, index) => index < migrationIndex(reportMigration));
  seedPeopleAndOrganizations();
  seed(1500);
  seedStatusLog();
  const legacy = withoutTimestamp(await getCrmReportData(userClient(STAFF)));
  assert.equal(legacy.summary.totalContacts, 1500, "missing RPC falls back to the bounded row path");

  const reportOnly = (_migration, index) => index >= migrationIndex(reportMigration) && index < migrationIndex(initplanMigration);
  applyMigrations(reportOnly);
  applyMigrations(reportOnly);
  const beforePolicies = contactPolicies();
  const beforeOtherPolicies = otherCrmPolicies();
  assert.match(beforePolicies, /^Staff manage crm contacts\|\*\|\{authenticated\}\|t\|is_staff\(\)\|is_staff\(\)$/);
  const reportBeforeInitplan = withoutTimestamp(await staffReport());
  const callsBeforeInitplan = functionCalls(STAFF, "SELECT public.get_crm_report_aggregates()").is_staff;
  assert.ok(callsBeforeInitplan >= 1500, `B.1 baseline checks Staff once per contact (${callsBeforeInitplan} calls)`);
  const statsBefore = json(asUser(STAFF, contactStats));
  assert.equal(statsBefore.total_count, 1500);
  assert.equal(statsBefore.qualified_last_30_days, STATUS_CHANGES / 3);
  assert.equal(statsBefore.won_last_30_days, STATUS_CHANGES / 3);
  const statsCallsBefore = functionCalls(STAFF, contactStats).is_staff;
  assert.ok(statsCallsBefore >= STATUS_CHANGES, `baseline checks Staff once per status change (${statsCallsBefore} calls)`);

  const laterMigrations = (_migration, index) => index >= migrationIndex(initplanMigration);
  applyMigrations(laterMigrations);
  // Only replay the CRM optimizations under test. Core rejects name collisions.
  applyMigrations(({ name }) => [initplanMigration, statusLogInitplanMigration].includes(name));
  assert.equal(sql("SELECT prosecdef FROM pg_proc WHERE proname = 'get_crm_report_aggregates'"), "f", "the report RPC runs with invoker rights");
  const aggregated = withoutTimestamp(await staffReport());
  assert.deepEqual(aggregated, legacy, "aggregate and legacy reports are identical, including ordering and labels");
  assert.deepEqual(withoutTimestamp(await staffReport({ withRpc: false })), legacy);
  assert.ok(aggregated.bySource.some((row) => row.source === "manual"), "blank and missing sources merge into manual");
  assert.ok(aggregated.byOwner.some((row) => row.ownerId === null && row.label === "Sem responsável"));
  assert.equal(aggregated.organizationCoverage.organizationsWithoutContacts, 2);
  assert.equal(aggregated.organizationCoverage.topOrganizations.length, 6);
  assert.deepEqual(reportBeforeInitplan, legacy, "B.1 report before the policy change equals the legacy report");
  console.log("PASS upgrade: missing RPC falls back; repeated migrations in real order; RPC report equals legacy report");

  // The contact policy now checks Staff once per statement. Only USING changed:
  // name, command, role, permissive mode and WITH CHECK are untouched. Of the
  // other CRM policies only USING of the status log policy changed, likewise.
  assert.equal(contactPolicies(), beforePolicies.replace(/\|is_staff\(\)\|is_staff\(\)$/, "|( SELECT is_staff() AS is_staff)|is_staff()"));
  const statusLogPolicy = (using) => `crm_status_log|Staff view crm status log|r|{authenticated}|t|${using}|`;
  const otherPoliciesBefore = beforeOtherPolicies.split("\n");
  assert.ok(otherPoliciesBefore.includes(statusLogPolicy("is_staff()")));
  assert.deepEqual(otherCrmPolicies().split("\n"), otherPoliciesBefore.map((line) =>
    line === statusLogPolicy("is_staff()") ? statusLogPolicy("( SELECT is_staff() AS is_staff)") : line));
  const contactsScan = (plan) => plan.slice(plan.findIndex((line) => /Seq Scan on crm_contacts/.test(line))).slice(0, 3).join("\n");
  for (const user of [STAFF, CLIENT]) {
    const plan = asUser(user, `EXPLAIN (COSTS OFF) ${reportBody()}`).split("\n");
    assert.match(contactsScan(plan), /Filter: \(InitPlan \d+\)\.col1/, "the contact scan filters on a statement-level init plan");
    assert.doesNotMatch(contactsScan(plan), /is_staff\(\)/, "the contact scan no longer calls is_staff() per row");
  }
  const callsAfterInitplan = functionCalls(STAFF, "SELECT public.get_crm_report_aggregates()").is_staff;
  const clientCalls = functionCalls(CLIENT, "SELECT public.get_crm_report_aggregates()").is_staff;
  assert.ok(callsAfterInitplan < 100 && clientCalls < 100, `Staff is checked per statement, not per contact (staff ${callsAfterInitplan}, client ${clientCalls} calls)`);
  console.log(`PASS initplan: only USING changed; is_staff() calls for one report ${callsBeforeInitplan} -> ${callsAfterInitplan} (client ${clientCalls})`);

  // Dashboard statistics: same numbers, with Staff checked per statement.
  assert.deepEqual(json(asUser(STAFF, contactStats)), statsBefore);
  const statsCallsAfter = functionCalls(STAFF, contactStats).is_staff;
  const clientStatsCalls = functionCalls(CLIENT, contactStats).is_staff;
  assert.ok(statsCallsAfter < 100 && clientStatsCalls < 100, `Staff is checked per statement, not per status change (staff ${statsCallsAfter}, client ${clientStatsCalls} calls)`);
  console.log(`PASS dashboard stats: same result; is_staff() calls ${statsCallsBefore} -> ${statsCallsAfter} (client ${clientStatsCalls})`);

  // RLS: a non-staff caller sees nothing; anonymous callers cannot execute.
  const client = withoutTimestamp(await getCrmReportData(userClient(CLIENT)));
  assert.equal(client.summary.totalContacts, 0);
  assert.equal(client.organizationCoverage.totalOrganizations, 0);
  assert.deepEqual(client.byOwner, []);
  assert.throws(() => sql("BEGIN; SET LOCAL ROLE anon; SELECT public.get_crm_report_aggregates(); ROLLBACK;"), /permission denied/);
  console.log("PASS permissions: invoker RLS hides rows from non-staff; anon cannot execute");

  // Exact access per role, including revocation and promotion between
  // statements of one session, and the unchanged write rules.
  const ADMIN = 3, NO_PROFILE = 99;
  const total = sql("SELECT count(*) FROM public.crm_contacts");
  const visible = "SELECT count(*) FROM public.crm_contacts";
  const reportTotal = "SELECT public.get_crm_report_aggregates()->>'total_contacts'";
  assert.deepEqual(session([
    { sql: setRole(ADMIN, "admin") },
    { as: STAFF, sql: visible }, { as: ADMIN, sql: visible }, { as: ADMIN, sql: reportTotal },
    { as: CLIENT, sql: visible }, { as: NO_PROFILE, sql: visible }, { as: null, sql: visible }, { as: NO_PROFILE, sql: reportTotal },
  ]), [total, total, total, "0", "0", "0", "0"], "staff and admin see every contact; client, unknown and anonymous-claim callers see none");
  assert.deepEqual(session([
    { as: STAFF, sql: visible }, { sql: setRole(STAFF, "client") }, { as: STAFF, sql: visible }, { as: STAFF, sql: reportTotal },
    { as: STAFF, sql: "WITH changed AS (UPDATE public.crm_contacts SET first_name = 'Revoked' RETURNING 1) SELECT count(*) FROM changed" },
    { as: STAFF, sql: "WITH removed AS (DELETE FROM public.crm_contacts RETURNING 1) SELECT count(*) FROM removed" },
    { sql: setRole(CLIENT, "staff") }, { as: CLIENT, sql: visible }, { as: CLIENT, sql: reportTotal },
  ]), [total, "0", "0", "0", "0", total, total], "revoked staff lose access and promoted users gain it on their next statement");
  assert.deepEqual(session([
    { as: STAFF, sql: "WITH changed AS (UPDATE public.crm_contacts SET first_name = 'Staff' WHERE id = '10000000-0000-4000-8000-000000000001' RETURNING 1) SELECT count(*) FROM changed" },
    { as: STAFF, sql: "INSERT INTO public.crm_contacts(first_name, status) VALUES ('New', 'lead') RETURNING 'inserted'" },
    { as: STAFF, sql: "WITH removed AS (DELETE FROM public.crm_contacts WHERE id = '10000000-0000-4000-8000-000000000002' RETURNING 1) SELECT count(*) FROM removed" },
    { as: CLIENT, sql: "WITH changed AS (UPDATE public.crm_contacts SET first_name = 'Client' RETURNING 1) SELECT count(*) FROM changed" },
    { as: CLIENT, sql: "WITH removed AS (DELETE FROM public.crm_contacts RETURNING 1) SELECT count(*) FROM removed" },
  ]), ["1", "inserted", "1", "0", "0"], "staff writes still succeed; client updates and deletes match no rows");
  for (const user of [CLIENT, NO_PROFILE]) {
    assert.throws(() => asUser(user, "INSERT INTO public.crm_contacts(first_name, status) VALUES ('Blocked', 'lead')"), /row-level security/, "non-staff inserts still fail WITH CHECK");
  }
  assert.throws(() => session([{ sql: setRole(STAFF, "client") }, { as: STAFF, sql: "INSERT INTO public.crm_contacts(first_name, status) VALUES ('Blocked', 'lead')" }]), /row-level security/, "revoked staff cannot insert");
  assert.equal(sql("BEGIN; SET LOCAL ROLE anon; SELECT count(*) FROM public.crm_contacts; ROLLBACK;"), "0", "anon sees no contacts");
  console.log("PASS access: staff, admin, client, unknown, anon, revocation, promotion and write rules unchanged");

  // The status log stays readable by Staff only and has no direct write access.
  const visibleLog = "SELECT count(*) FROM public.crm_status_log";
  const changes = String(STATUS_CHANGES);
  assert.deepEqual(session([
    { sql: setRole(ADMIN, "admin") },
    { as: STAFF, sql: visibleLog }, { as: ADMIN, sql: visibleLog }, { as: CLIENT, sql: visibleLog }, { as: NO_PROFILE, sql: visibleLog }, { as: null, sql: visibleLog },
    { as: STAFF, sql: "WITH changed AS (UPDATE public.crm_status_log SET reason = 'Edited' RETURNING 1) SELECT count(*) FROM changed" },
    { as: STAFF, sql: "WITH removed AS (DELETE FROM public.crm_status_log RETURNING 1) SELECT count(*) FROM removed" },
    { sql: setRole(STAFF, "client") }, { as: STAFF, sql: visibleLog },
    { sql: setRole(CLIENT, "staff") }, { as: CLIENT, sql: visibleLog },
  ]), [changes, changes, "0", "0", "0", "0", "0", "0", changes], "status log access follows the caller's current role");
  for (const user of [STAFF, CLIENT]) {
    assert.throws(() => asUser(user, "INSERT INTO public.crm_status_log(contact_id, new_status) VALUES ('10000000-0000-4000-8000-000000000001', 'won')"), /row-level security/, "nobody inserts status changes directly");
  }
  assert.equal(sql("BEGIN; SET LOCAL ROLE anon; SELECT count(*) FROM public.crm_status_log; ROLLBACK;"), "0", "anon sees no status changes");
  console.log("PASS status log access: staff and admin read; everyone else sees none; direct writes stay blocked");

  // A hidden owner profile keeps its count but is labelled unknown, as before.
  sql(`DROP POLICY IF EXISTS "crm report hide owner" ON public.profiles;
    CREATE POLICY "crm report hide owner" ON public.profiles AS RESTRICTIVE FOR SELECT TO authenticated USING (email <> 'owner-a@example.test');`);
  const hidden = withoutTimestamp(await staffReport());
  assert.deepEqual(hidden, withoutTimestamp(await staffReport({ withRpc: false })));
  assert.ok(hidden.byOwner.some((row) => row.label === "Responsável desconhecido"), "owner profile visibility follows caller RLS");
  sql(`DROP POLICY "crm report hide owner" ON public.profiles;`);

  // Past the legacy cap the RPC still reports; the legacy path still refuses.
  seed(4600, 1500);
  const large = withoutTimestamp(await staffReport());
  const expected = sql(`SELECT count(*), count(*) FILTER (WHERE status = 'won'), count(*) FILTER (WHERE organization_id IS NOT NULL) FROM public.crm_contacts`).split("|").map(Number);
  assert.equal(large.summary.totalContacts, 6100);
  assert.deepEqual([large.summary.totalContacts, large.summary.wonContacts, large.summary.contactsWithOrganization], expected);
  assert.equal(large.byStatus.reduce((sum, row) => sum + row.count, 0), 6100);
  assert.equal(large.bySource.reduce((sum, row) => sum + row.count, 0), 6100);
  assert.equal(large.byOwner.reduce((sum, row) => sum + row.count, 0), 6100);
  await assert.rejects(staffReport({ withRpc: false }), /CRM_REPORT_TOO_LARGE/);
  const started = performance.now();
  asUser(STAFF, "SELECT public.get_crm_report_aggregates()");
  console.log(`PASS large: 6100 contacts aggregated (${Math.round(performance.now() - started)} ms incl. docker exec); legacy path still refuses`);

  // Clean installation applies every migration in order.
  setup();
  applyMigrations(() => true);
  assert.match(contactPolicies(), /\|\( SELECT is_staff\(\) AS is_staff\)\|is_staff\(\)$/, "clean installs get the statement-level contact check");
  assert.ok(otherCrmPolicies().split("\n").includes(statusLogPolicy("( SELECT is_staff() AS is_staff)")), "clean installs get the statement-level status log check");
  seedPeopleAndOrganizations();
  seed(300);
  assert.deepEqual(withoutTimestamp(await staffReport()), withoutTimestamp(await staffReport({ withRpc: false })));
  console.log("PASS clean installation: RPC report equals legacy report");
} finally {
  try { docker(["rm", "-f", container]); } catch {}
}
