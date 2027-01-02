import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createBrightwebClientApp } from "../packages/create-bw-app/src/generator.mjs";
import { doctorBrightwebApp } from "../packages/create-bw-app/src/doctor.mjs";
import { upgradeBrightwebApp } from "../packages/create-bw-app/src/upgrade.mjs";
import { runBwCli } from "../packages/create-bw-app/src/bw.mjs";
import {
  classifyVersionChange,
  evaluateReviewRequirements,
  isAuthorizationSensitiveSql,
  parseReleaseSet,
  releaseSetId,
} from "../packages/create-bw-app/src/release-set.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CRM = "@brightweblabs/module-crm";
const release = JSON.parse(await fs.readFile(path.join(REPO_ROOT, "brightweb-release.json"), "utf8"));

// Any npm lookup during a release-set upgrade is a bug: targets must come from the set.
const forbiddenFetch = async (url: string) => { throw new Error(`unexpected registry lookup: ${url}`); };

async function snapshot(root: string, ignore: string[] = []) {
  const files: Record<string, string> = {};
  async function walk(directory: string) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (ignore.includes(entry.name)) continue;
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile()) files[path.relative(root, file)] = createHash("sha256").update(await fs.readFile(file)).digest("hex");
    }
  }
  await walk(root);
  return files;
}

async function temporary(t: any, prefix: string) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

async function platformApp(t: any, olderCrm = "^0.18.5") {
  const root = await temporary(t, "bw-release-set-");
  const app = path.join(root, "app");
  await createBrightwebClientApp({ name: "release-set-app", template: "platform", modules: "crm,admin,projects", install: false, yes: true }, { targetDir: app, workspaceRoot: REPO_ROOT, dependencyMode: "published", banner: "test" });
  const manifestPath = path.join(app, "package.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  manifest.dependencies[CRM] = olderCrm;
  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const setFile = path.join(root, "release-set.json");
  await fs.writeFile(setFile, JSON.stringify(release));
  return { root, app, setFile, result: path.join(root, "out", "result.json") };
}

async function writeSet(root: string, packages: Record<string, unknown>) {
  const file = path.join(root, `set-${Math.random().toString(16).slice(2)}.json`);
  await fs.writeFile(file, JSON.stringify({ contractVersion: 1, packages }));
  return file;
}

const runtime = (app: string) => ({ targetDir: app, workspaceRoot: REPO_ROOT, fetchImpl: forbiddenFetch });
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8"));

const clientTaskRoutes = [
  "app/api/projects/[id]/client-tasks/route.ts",
  "app/api/projects/[id]/client-tasks/[itemId]/route.ts",
  "app/api/account/projects/[id]/tasks/route.ts",
  "app/api/account/projects/[id]/tasks/[itemId]/route.ts",
];

test("release-set upgrades install and track new Projects API routes without refreshing other starters", async t => {
  const { app, setFile, result } = await platformApp(t);
  const manifestPath = path.join(app, ".brightweb/app-manifest.json");
  const manifest = await readJson(manifestPath);
  manifest.app.scaffoldedWith = "create-bw-app@0.27.1";
  const page = "app/(shell)/account/perfil/page.tsx";
  for (const file of [...clientTaskRoutes, page]) {
    delete manifest.scaffoldFiles[file];
    await fs.unlink(path.join(app, file));
  }
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  const before = await snapshot(app);
  const args = ["upgrade", "--release-set", setFile, "--result-file", result, "--target-dir", app];
  await runBwCli([...args, "--dry-run"], runtime(app));
  const plan = await readJson(result);
  assert.equal(plan.status, "planned");
  assert.deepEqual(await snapshot(app), before);
  await runBwCli(args, runtime(app));
  const first = await readJson(result);
  assert.equal(first.status, "upgraded");
  assert.deepEqual(first.managedFiles, plan.managedFiles);
  assert.equal(first.review.required, true);
  assert.ok(first.review.labels.includes("bw-upgrade:needs-review"));
  assert.ok(!first.review.labels.includes("bw-upgrade:auto-merge-eligible"));
  const upgraded = await readJson(manifestPath);
  for (const file of clientTaskRoutes) {
    const source = await fs.readFile(path.join(REPO_ROOT, "packages/create-bw-app/template/modules/projects", file));
    assert.deepEqual(await fs.readFile(path.join(app, file)), source);
    assert.deepEqual(upgraded.scaffoldFiles[file], {
      module: "projects", hash: "sha256:" + createHash("sha256").update(source).digest("hex"), status: "current",
    });
    assert.ok(first.managedFiles.written.includes(file));
    assert.ok(!first.managedFiles.missing.includes(file));
    assert.ok(first.review.reasons.some((reason: string) => reason.endsWith(file)));
  }
  await assert.rejects(fs.stat(path.join(app, page)), { code: "ENOENT" });
  const after = await snapshot(app);
  await runBwCli(args, runtime(app));
  const second = await readJson(result);
  assert.equal(second.status, "no-op");
  assert.deepEqual(second.managedFiles.written, []);
  assert.equal(second.review.required, false);
  assert.deepEqual(await snapshot(app), after);
});

test("tracked deletions and skipped API routes stay missing and require review even on a no-op retry", async t => {
  const { app, setFile, result } = await platformApp(t);
  const manifestPath = path.join(app, ".brightweb/app-manifest.json");
  const manifest = await readJson(manifestPath);
  const [deleted, skipped, owned] = clientTaskRoutes;
  const generated = "app/api/organizations/route.ts";
  const missing = [deleted, skipped, generated];
  for (const file of missing) await fs.unlink(path.join(app, file));
  manifest.scaffoldFiles[skipped].intent = "skipped";
  manifest.scaffoldFiles[owned].intent = "owned";
  await fs.writeFile(path.join(app, owned), "// custom endpoint\n");
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  for (const status of ["upgraded", "no-op"]) {
    await upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result }, runtime(app));
    const recorded = await readJson(result);
    assert.equal(recorded.status, status);
    assert.equal(recorded.review.required, true);
    assert.ok(recorded.review.labels.includes("bw-upgrade:needs-review"));
    assert.ok(recorded.managedFiles.protected.includes(skipped));
    assert.ok(recorded.managedFiles.protected.includes(owned));
    assert.equal(await fs.readFile(path.join(app, owned), "utf8"), "// custom endpoint\n");
    const updated = await readJson(manifestPath);
    for (const file of missing) {
      await assert.rejects(fs.stat(path.join(app, file)), { code: "ENOENT" });
      assert.deepEqual(updated.scaffoldFiles[file], manifest.scaffoldFiles[file]);
      assert.ok(recorded.managedFiles.missing.includes(file));
      assert.ok(recorded.review.reasons.some((reason: string) => reason.endsWith(file)));
    }
  }
});

test("ordinary upgrades add platform and generated API starters exclusively, once per path", async t => {
  const { app } = await platformApp(t);
  const manifestPath = path.join(app, ".brightweb/app-manifest.json");
  const manifest = await readJson(manifestPath);
  const files = ["app/api/cron/keepalive/route.ts", "app/api/organizations/route.ts"];
  const before = await snapshot(app);
  for (const file of files) {
    delete manifest.scaffoldFiles[file];
    await fs.unlink(path.join(app, file));
  }
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  const fetchImpl = async (url: string) => ({
    ok: true, json: async () => ({ version: release.packages[decodeURIComponent(url.split("/").at(-2)!)] }),
  });
  const upgrade = await upgradeBrightwebApp(undefined, {}, { ...runtime(app), fetchImpl });
  const after = await snapshot(app);
  const updated = await readJson(manifestPath);
  for (const file of files) {
    const writes = upgrade.plan.fileWrites.filter((write: any) => write.relativePath === file);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].flag, "wx");
    assert.equal(writes[0].type, "starter");
    assert.equal(after[file], before[file]);
    assert.deepEqual(updated.scaffoldFiles[file], { module: "platform-base", hash: "sha256:" + before[file], status: "current" });
  }
});

test("an untracked API collision blocks release-set upgrades before any app writes", async t => {
  const { app, setFile, result } = await platformApp(t);
  const manifestPath = path.join(app, ".brightweb/app-manifest.json");
  const manifest = await readJson(manifestPath);
  const [absent, conflict] = clientTaskRoutes;
  delete manifest.scaffoldFiles[absent];
  delete manifest.scaffoldFiles[conflict];
  await fs.unlink(path.join(app, absent));
  await fs.writeFile(path.join(app, conflict), "// existing client endpoint\n");
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  const before = await snapshot(app);
  await assert.rejects(upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result }, runtime(app)), /Untracked app file conflicts/);
  const blocked = await readJson(result);
  assert.equal(blocked.status, "blocked");
  assert.ok(blocked.error.includes(conflict));
  assert.deepEqual(await snapshot(app), before);
});

test("a route created after preflight is never overwritten or claimed", async t => {
  const { app, setFile, result } = await platformApp(t);
  const manifestPath = path.join(app, ".brightweb/app-manifest.json");
  const manifest = await readJson(manifestPath);
  const file = clientTaskRoutes[0];
  const target = path.join(await fs.realpath(app), file);
  delete manifest.scaffoldFiles[file];
  await fs.unlink(target);
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  const link = fs.link;
  t.mock.method(fs, "link", async (...args: Parameters<typeof link>) => {
    if (args[1] === target) await fs.writeFile(target, "// concurrent endpoint\n", { flag: "wx" });
    return link(...args);
  });
  await assert.rejects(upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result }, runtime(app)), { code: "EEXIST" });
  assert.equal((await readJson(result)).status, "blocked");
  assert.equal(await fs.readFile(target, "utf8"), "// concurrent endpoint\n");
  assert.equal((await readJson(manifestPath)).scaffoldFiles[file], undefined);
});

test("an interrupted upgrade rolls back new API starters and recovers byte-identical leftovers on retry", async t => {
  const { app, setFile, result } = await platformApp(t);
  const manifestPath = path.join(app, ".brightweb/app-manifest.json");
  const manifest = await readJson(manifestPath);
  const [firstRoute, secondRoute] = clientTaskRoutes;
  const realApp = await fs.realpath(app);
  const firstTarget = path.join(realApp, firstRoute);
  const secondTarget = path.join(realApp, secondRoute);
  const secondDir = path.dirname(secondTarget);
  const firstSource = await fs.readFile(firstTarget, "utf8");
  for (const file of clientTaskRoutes) {
    delete manifest.scaffoldFiles[file];
    await fs.unlink(path.join(app, file));
  }
  await fs.writeFile(manifestPath, JSON.stringify(manifest));

  // Case 1: partial write failure (ENOSPC after writing partial bytes to staged temp file)
  // leaves neither route #1, a truncated route #2, nor any temp file behind.
  const write = fs.writeFile;
  const mock = t.mock.method(fs, "writeFile", async (...args: Parameters<typeof write>) => {
    const filePath = String(args[0]);
    if (path.dirname(filePath) === secondDir && path.basename(filePath).startsWith(".bw-tmp-")) {
      await write(filePath, "// partial truncated output", { encoding: "utf8", flag: "wx" });
      const error = Object.assign(new Error("no space left"), { code: "ENOSPC" });
      throw error;
    }
    return write(...args);
  });
  await assert.rejects(upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result }, runtime(app)), { code: "ENOSPC" });
  mock.mock.restore();
  await assert.rejects(fs.stat(firstTarget), { code: "ENOENT" }, "newly created starter must be rolled back on write failure");
  await assert.rejects(fs.stat(secondTarget), { code: "ENOENT" }, "partially written starter must never be published to target");
  const remaining = await fs.readdir(secondDir);
  assert.deepEqual(remaining.filter(name => name.startsWith(".bw-tmp-")), [], "staged temp files must be cleaned up");
  assert.equal((await readJson(manifestPath)).scaffoldFiles[firstRoute], undefined);

  // Case 2: hard crash left a byte-identical route #1 on disk without manifest entry; retry adopts it.
  await fs.mkdir(path.dirname(firstTarget), { recursive: true });
  await fs.writeFile(firstTarget, firstSource, "utf8");
  await upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result }, runtime(app));
  const recovered = await readJson(result);
  assert.equal(recovered.status, "upgraded");
  assert.deepEqual(recovered.managedFiles.recovered, [firstRoute]);
  assert.equal(recovered.review.required, true);
  const upgradedManifest = await readJson(manifestPath);
  for (const file of clientTaskRoutes) {
    assert.equal(upgradedManifest.scaffoldFiles[file]?.status, "current", file);
  }
  await upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result }, runtime(app));
  const retry = await readJson(result);
  assert.equal(retry.status, "no-op");
  assert.equal(retry.review.required, false);
});

test("doctor distinguishes immutable 0.27.1 replay order from fresh SQL after a release-set upgrade", async t => {
  const { root, app, setFile, result } = await platformApp(t);
  const fresh = await doctorBrightwebApp({}, runtime(app));
  assert.ok("checks" in fresh);
  assert.ok(!fresh.checks.some((check: any) => check.id === "migration-replay-order"));

  const archive = path.join(REPO_ROOT, "tests/fixtures/published-upgrade/create-bw-app-0.27.1.tgz");
  execFileSync("tar", ["-xzf", archive, "-C", root]);
  const historical = path.join(root, "historical-client");
  const migrations = path.join(historical, "supabase/migrations");
  const before = await snapshot(migrations);
  await upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result }, runtime(historical));
  const upgraded = await readJson(result);
  assert.equal(upgraded.status, "upgraded");
  for (const route of clientTaskRoutes) assert.ok(upgraded.managedFiles.written.includes(route));
  const after = await snapshot(migrations);
  for (const [file, hash] of Object.entries(before)) assert.equal(after[file], hash, file);
  assert.ok(upgraded.migrations.appended.length > 0);
  const last = Object.keys(before).sort().at(-1)!;
  assert.ok(upgraded.migrations.appended.every((entry: any) => entry.targetFileName > last));
  const doctor = await doctorBrightwebApp({}, runtime(historical));
  assert.equal(doctor.ok, true);
  assert.ok("checks" in doctor);
  const warning = doctor.checks.find((check: any) => check.id === "migration-replay-order");
  assert.equal(warning?.status, "WARN");
  assert.match(warning.message, /0005_core.*user_role_assignments.*0007_admin/);
});

test("release-set upgrade pins exact versions without consulting npm latest, then is an idempotent no-op", async t => {
  const { root, app, setFile, result } = await platformApp(t);
  await upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result }, runtime(app));
  const manifest = await readJson(path.join(app, "package.json"));
  for (const [name, spec] of Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })) {
    if (name.startsWith("@brightweblabs/")) assert.equal(spec, release.packages[name], `${name} must be pinned exactly`);
  }
  const first = await readJson(result);
  assert.equal(first.status, "upgraded");
  assert.equal(first.releaseId, releaseSetId(parseReleaseSet(release)));
  const crm = first.packageChanges.find((change: any) => change.name === CRM);
  assert.deepEqual(crm, { name: CRM, from: "^0.18.5", to: release.packages[CRM], kind: "patch" });

  const before = await snapshot(root, ["out"]);
  await upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result }, runtime(app));
  const second = await readJson(result);
  assert.equal(second.status, "no-op");
  assert.equal(second.review.required, false);
  assert.deepEqual(await snapshot(root, ["out"]), before, "a repeated delivery must not change any file");
});

test("release-set upgrade through the bw CLI parses string flags", async t => {
  const { app, setFile, result } = await platformApp(t);
  await runBwCli(["upgrade", "--release-set", setFile, `--result-file=${result}`, "--target-dir", app], { workspaceRoot: REPO_ROOT, fetchImpl: forbiddenFetch });
  assert.equal((await readJson(result)).status, "upgraded");
});

test("release-set upgrade refuses unsafe inputs before any write and records a blocked result", async t => {
  const { root, app, setFile, result } = await platformApp(t, "^0.18.7");
  const cases: Array<[string, any, any, RegExp]> = [
    ["downgrade", { releaseSet: await writeSet(root, { ...release.packages, [CRM]: "0.18.0" }) }, {}, /move backwards/],
    ["installed package missing", { releaseSet: await writeSet(root, Object.fromEntries(Object.entries(release.packages).filter(([name]) => name !== CRM))) }, {}, /not part of the release set/],
    ["mismatched CLI", { releaseSet: setFile }, { cliVersion: "0.0.1" }, /requires create-bw-app@/],
    ["range instead of exact", { releaseSet: await writeSet(root, { ...release.packages, [CRM]: "^0.18.7" }) }, {}, /exact version/],
    ["dist-tag instead of exact", { releaseSet: await writeSet(root, { ...release.packages, [CRM]: "latest" }) }, {}, /exact version/],
    ["unknown package", { releaseSet: await writeSet(root, { ...release.packages, "left-pad": "1.0.0" }) }, {}, /unsupported package/],
    ["destructive scope", { releaseSet: setFile, includeDestructiveMigrations: true }, {}, /cannot be combined/],
    ["starter refresh", { releaseSet: setFile, refreshStarters: true }, {}, /cannot be combined/],
    ["stale fallback", { releaseSet: setFile, allowStaleFallback: true }, {}, /cannot be combined/],
  ];
  const before = await snapshot(app);
  for (const [label, options, extraRuntime, expected] of cases) {
    await fs.rm(result, { force: true });
    await assert.rejects(upgradeBrightwebApp(undefined, { ...options, resultFile: result }, { ...runtime(app), ...extraRuntime }), expected, label);
    const recorded = await readJson(result);
    assert.equal(recorded.status, "blocked", label);
    assert.match(recorded.error, expected, label);
    assert.equal(recorded.review.required, true, label);
  }
  await assert.rejects(upgradeBrightwebApp("crm", { releaseSet: setFile }, runtime(app)), /whole app/);
  await assert.rejects(upgradeBrightwebApp(undefined, { resultFile: result }, runtime(app)), /requires --release-set/);
  assert.deepEqual(await snapshot(app), before, "refusals must not touch the app");
});

test("standalone sites without shared runtime packages are reported unsupported, not upgraded", async t => {
  const root = await temporary(t, "bw-release-site-");
  const site = path.join(root, "site");
  await createBrightwebClientApp({ name: "plain-site", template: "site", install: false, yes: true }, { targetDir: site, dependencyMode: "published", banner: "test" });
  const setFile = await writeSet(root, release.packages);
  const result = path.join(root, "result.json");
  const before = await snapshot(site);
  await upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result }, { targetDir: site, fetchImpl: forbiddenFetch });
  const recorded = await readJson(result);
  assert.equal(recorded.status, "unsupported");
  assert.equal(recorded.review.required, false);
  assert.deepEqual(await snapshot(site), before);
});

test("appended migrations are classified and always require review", async t => {
  const { app, setFile, result } = await platformApp(t, "^0.18.7");
  const appManifestPath = path.join(app, ".brightweb", "app-manifest.json");
  const appManifest = await readJson(appManifestPath);
  const crmMigrations = (await fs.readdir(path.join(REPO_ROOT, "packages/create-bw-app/template/supabase/modules/crm/migrations"))).filter(name => name.endsWith(".sql")).sort();
  const policyMigration = crmMigrations.find(name => name.includes("crm_contact_staff_policy_initplan")) ?? crmMigrations.at(-1)!;
  const policyIndex = crmMigrations.indexOf(policyMigration);
  appManifest.migrationCursor.crm = crmMigrations[policyIndex - 1];
  await fs.writeFile(appManifestPath, `${JSON.stringify(appManifest, null, 2)}\n`);
  // Simulate an app generated before this migration shipped: no copy on disk.
  const appMigrations = path.join(app, "supabase", "migrations");
  for (const later of crmMigrations.slice(policyIndex)) {
    for (const file of await fs.readdir(appMigrations)) if (file.endsWith(later)) await fs.rm(path.join(appMigrations, file));
  }

  await upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result, dryRun: true }, runtime(app));
  const planned = await readJson(result);
  assert.equal(planned.status, "planned");
  const appended = planned.migrations.appended.find((entry: any) => entry.fileName === policyMigration);
  assert.ok(appended, "the migration after the cursor is planned for append");
  assert.equal(appended.destructive, false);
  assert.equal(appended.authorizationSensitive, isAuthorizationSensitiveSql(await fs.readFile(path.join(REPO_ROOT, "packages/create-bw-app/template/supabase/modules/crm/migrations", policyMigration), "utf8")));
  assert.equal(planned.review.required, true);
  assert.ok(planned.review.labels.includes("bw-upgrade:migrations"));
  assert.ok(planned.review.labels.includes("bw-upgrade:needs-review"));
  assert.ok(!planned.review.labels.includes("bw-upgrade:auto-merge-eligible"));
});

test("version change and SQL classification gate breaking, authorization-sensitive and destructive changes", () => {
  assert.equal(classifyVersionChange("^0.18.5", "0.18.7"), "patch");
  assert.equal(classifyVersionChange("^0.18.5", "0.19.0"), "major", "0.x minor bumps are breaking");
  assert.equal(classifyVersionChange("^1.5.7", "1.6.0"), "minor");
  assert.equal(classifyVersionChange("^1.5.7", "2.0.0"), "major");
  assert.equal(classifyVersionChange("1.5.7", "1.5.7"), "none");
  assert.equal(classifyVersionChange(null, "1.0.0"), "added");

  assert.equal(isAuthorizationSensitiveSql("create policy staff_read on crm.contacts for select using (true);"), true);
  assert.equal(isAuthorizationSensitiveSql("grant execute on function public.x() to authenticated;"), true);
  assert.equal(isAuthorizationSensitiveSql("create function f() returns void language sql security definer as $$ select 1 $$;"), true);
  assert.equal(isAuthorizationSensitiveSql("alter table t enable row level security;"), true);
  assert.equal(isAuthorizationSensitiveSql("create index if not exists idx on t (a);\n-- grant nothing here"), false);

  const base = { packageChanges: [], migrations: { appended: [], deferred: [] }, managedFiles: { deleted: [], drifted: [] } };
  const patchOnly = evaluateReviewRequirements({ ...base, packageChanges: [{ name: CRM, from: "^0.18.5", to: "0.18.7", kind: "patch" }] });
  assert.equal(patchOnly.required, false);
  assert.ok(patchOnly.labels.includes("bw-upgrade:auto-merge-eligible"));
  for (const files of [{ missing: ["app/page.tsx"] }, { written: [clientTaskRoutes[0]] }]) {
    const review = evaluateReviewRequirements({ ...base, managedFiles: { ...base.managedFiles, ...files } });
    assert.equal(review.required, true);
    assert.ok(review.labels.includes("bw-upgrade:needs-review"));
    assert.ok(!review.labels.includes("bw-upgrade:auto-merge-eligible"));
  }
  assert.equal(evaluateReviewRequirements({ ...base, managedFiles: { ...base.managedFiles, written: ["package.json"] } }).required, false);
  const breaking = evaluateReviewRequirements({ ...base, packageChanges: [{ name: CRM, from: "^0.18.5", to: "0.19.0", kind: "major" }] });
  assert.equal(breaking.required, true);
  assert.ok(breaking.labels.includes("bw-upgrade:breaking"));
  const held = evaluateReviewRequirements({ ...base, migrations: { appended: [], deferred: [{ moduleKey: "crm", fileName: "x.sql", destructive: true }] } });
  assert.equal(held.required, true);
  assert.ok(held.labels.includes("bw-upgrade:destructive-held"));
  const drift = evaluateReviewRequirements({ ...base, managedFiles: { deleted: [], drifted: ["app/page.tsx"] } });
  assert.equal(drift.required, true);
  const downgrade = evaluateReviewRequirements({ ...base, packageChanges: [{ name: CRM, from: "0.18.9", to: "0.18.7", kind: "downgrade" }] });
  assert.equal(downgrade.required, true);
  assert.match(downgrade.reasons.join(), /backwards/);
  const recovered = evaluateReviewRequirements({ ...base, migrations: { appended: [], recovered: [{ moduleKey: "crm", fileName: "x.sql" }], deferred: [] } });
  assert.equal(recovered.required, true, "recovered migration files are re-written SQL and need a human");
  assert.match(recovered.reasons.join(), /recovered/);
});

test("release set ids are deterministic and independent of key order", () => {
  const reversed = { contractVersion: 1, packages: Object.fromEntries(Object.entries(release.packages).reverse()) };
  assert.equal(releaseSetId(parseReleaseSet(release)), releaseSetId(parseReleaseSet(reversed)));
  assert.match(releaseSetId(parseReleaseSet(release)), new RegExp(`^cba-${release.packages["create-bw-app"].replaceAll(".", "\\.")}-[0-9a-f]{12}$`));
  assert.throws(() => parseReleaseSet({ contractVersion: 1, packages: { [CRM]: "0.18.7" } }), /must include create-bw-app/);
  assert.throws(() => parseReleaseSet({ ...release, extra: true }), /unsupported keys/);
});

test("the CLI and the platform dispatcher derive the same release id (it names the upgrade branch)", async () => {
  const platform = await import("../scripts/distribution/release.mjs");
  const reversed = { contractVersion: 1, packages: Object.fromEntries(Object.entries(release.packages).reverse()) };
  for (const set of [release, reversed]) assert.equal(platform.releaseId(set), releaseSetId(parseReleaseSet(set)));
});

test("release-set upgrade compares against the installed version and refuses non-registry specs", async t => {
  const target = release.packages[CRM] as string;
  const [major, minor, patch] = target.split(".").map(Number);
  const newerInstalled = `${major}.${minor}.${patch + 1}`;
  {
    const { app, setFile, result } = await platformApp(t, `^${target}`);
    // The lockfile installed a newer patch than the declared range's floor.
    const installed = path.join(app, "node_modules", ...CRM.split("/"));
    await fs.mkdir(installed, { recursive: true });
    await fs.writeFile(path.join(installed, "package.json"), JSON.stringify({ name: CRM, version: newerInstalled }));
    const before = await snapshot(app);
    await assert.rejects(upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result }, runtime(app)), /move backwards from installed/);
    assert.equal((await readJson(result)).status, "blocked");
    assert.deepEqual(await snapshot(app), before);
  }
  for (const spec of ["file:../module-crm", "npm:@brightweblabs/module-crm@0.18.7", "github:acme/module-crm", "latest"]) {
    const { app, setFile, result } = await platformApp(t, spec);
    const before = await snapshot(app);
    await assert.rejects(upgradeBrightwebApp(undefined, { releaseSet: setFile, resultFile: result }, runtime(app)), /non-registry spec/, spec);
    assert.deepEqual(await snapshot(app), before, spec);
  }
});
