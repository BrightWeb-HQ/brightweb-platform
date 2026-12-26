import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { addBrightwebModule } from "../packages/create-bw-app/src/add.mjs";
import { createFirstAdmin } from "../packages/create-bw-app/src/admin.mjs";
import { adoptBrightwebApp } from "../packages/create-bw-app/src/adopt.mjs";
import { hashFile, loadModuleCatalog, validateAppManifest } from "../packages/create-bw-app/src/app-manifest.mjs";
import { runBwCli } from "../packages/create-bw-app/src/bw.mjs";
import { MODULE_STARTER_FILES, PLATFORM_STARTER_FILES } from "../packages/create-bw-app/src/constants.mjs";
import { diffBrightwebScaffold } from "../packages/create-bw-app/src/diff.mjs";
import { doctorBrightwebApp, lockfileImporterResolution, lockfileIntegrityForPackage } from "../packages/create-bw-app/src/doctor.mjs";
import { createBrightwebClientApp, resolveModuleOrder as resolveGeneratorModuleOrder } from "../packages/create-bw-app/src/generator.mjs";
import { assertMigrationMutationTargets } from "../packages/create-bw-app/src/migrations.mjs";
import { removeBrightwebModule } from "../packages/create-bw-app/src/remove.mjs";
import { normalizeSafeRelativePath, resolveSafeRelativePath } from "../packages/create-bw-app/src/safe-path.mjs";
import { scaffoldBrightwebApp } from "../packages/create-bw-app/src/scaffold-cmd.mjs";
import { updateBrightwebApp } from "../packages/create-bw-app/src/update.mjs";
import { upgradeBrightwebApp } from "../packages/create-bw-app/src/upgrade.mjs";
import { resolveModuleOrder as resolveScriptModuleOrder } from "../scripts/_db-modules.mjs";

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

async function readJson(filePath: string) { return JSON.parse(await fs.readFile(filePath, "utf8")); }
async function writeJson(filePath: string, value: unknown) { await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`); }

async function scaffold(modules = ["crm"]) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bw-cli-test-"));
  const targetDir = path.join(root, "app");
  await createBrightwebClientApp({ name: "cli-test", template: "platform", modules: modules.join(","), install: false, yes: true }, { targetDir, dependencyMode: "published", workspaceRoot: REPO_ROOT, banner: "test" });
  return { root, targetDir };
}

async function scaffoldConsumerWorkspace() {
  const { root: temporaryRoot, targetDir: originalTarget } = await scaffold(["admin", "crm"]);
  const root = await fs.realpath(temporaryRoot);
  const workspace = path.join(root, "workspace");
  const targetDir = path.join(workspace, "apps", "portal");
  await fs.mkdir(path.dirname(targetDir), { recursive: true });
  await fs.rename(originalTarget, targetDir);
  await fs.rm(path.join(targetDir, "pnpm-workspace.yaml"), { force: true });
  await fs.writeFile(path.join(workspace, "pnpm-workspace.yaml"), "packages:\n  - apps/*\n");
  await fs.mkdir(path.join(workspace, "supabase"));
  const migrationsDir = path.join(workspace, "supabase", "migrations");
  await fs.rename(path.join(targetDir, "supabase", "migrations"), migrationsDir);
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  const latest = manifest.migrationCursor.admin;
  const currentFile = (await fs.readdir(migrationsDir)).find((name) => name.endsWith(`_admin__${latest}`));
  await fs.rm(path.join(migrationsDir, currentFile!));
  const adminMigrations = (await fs.readdir(path.join(REPO_ROOT, "supabase/modules/admin/migrations"))).filter(name => name.endsWith(".sql")).toSorted();
  manifest.migrationCursor.admin = adminMigrations.at(-2)!;
  await writeJson(manifestPath, manifest);
  return { root, workspace, targetDir, migrationsDir, manifestPath, latest };
}

async function mockNpmFetch(url: string) {
  const encodedName = url.split("/").slice(-2, -1)[0] || "";
  const packageName = decodeURIComponent(encodedName);
  const folder = packageName.replace("@brightweblabs/", "");
  const manifest = await readJson(path.join(REPO_ROOT, "packages", folder, "package.json"));
  return { ok: true, status: 200, async json() { return { version: manifest.version }; } };
}

async function migrationSnapshot(targetDir: string) {
  const migrationsDir = path.join(targetDir, "supabase", "migrations");
  return Object.fromEntries(await Promise.all((await fs.readdir(migrationsDir)).sort().map(async (name) => [name, await fs.readFile(path.join(migrationsDir, name), "utf8")])));
}

function createAdminClientFixture(options: {
  hasAdmin?: boolean;
  existingUser?: { id: string; email: string } | null;
  rpcError?: { message: string } | null;
  recoveryError?: { message: string } | null;
  deleteError?: { message: string } | null;
} = {}) {
  const calls = {
    createUser: [] as Array<Record<string, unknown>>,
    rpc: [] as Array<{ name: string; params: Record<string, unknown> }>,
    recovery: [] as Array<{ email: string; options: Record<string, unknown> }>,
    deletedUserIds: [] as string[],
  };
  const client = {
    from(table: string) {
      assert.equal(table, "user_role_assignments");
      return {
        select() { return this; },
        eq() { return this; },
        async limit() {
          return {
            data: options.hasAdmin ? [{ profile_id: "existing-admin-profile" }] : [],
            error: null,
          };
        },
      };
    },
    auth: {
      admin: {
        async listUsers() {
          return {
            data: { users: options.existingUser ? [options.existingUser] : [] },
            error: null,
          };
        },
        async createUser(input: Record<string, unknown>) {
          calls.createUser.push(input);
          return {
            data: { user: { id: "auth-user-1", email: input.email } },
            error: null,
          };
        },
        async deleteUser(userId: string) {
          calls.deletedUserIds.push(userId);
          return { error: options.deleteError || null };
        },
      },
      async resetPasswordForEmail(email: string, recoveryOptions: Record<string, unknown>) {
        calls.recovery.push({ email, options: recoveryOptions });
        return { error: options.recoveryError || null };
      },
    },
    async rpc(name: string, params: Record<string, unknown>) {
      calls.rpc.push({ name, params });
      return {
        data: options.rpcError ? null : [{ profile_id: "profile-1", previous_role_code: "client" }],
        error: options.rpcError || null,
      };
    },
  };
  return { client, calls };
}

const ADMIN_ENV = {
  NEXT_PUBLIC_APP_URL: "https://portal.example",
  NEXT_PUBLIC_SUPABASE_URL: "https://project-ref.supabase.co",
  SUPABASE_SECRET_DEFAULT_KEY: "sb_secret_test-only",
};

async function legacyFixture() {
  const fixture = await scaffold(["crm"]);
  const migrationsDir = path.join(fixture.targetDir, "supabase", "migrations");
  const baselineNames: Record<string, string> = {
    core: "20260316090000_core_v1.sql",
    admin: "20260316091000_admin_v1.sql",
    orgs: "20260316091500_orgs_v1.sql",
    crm: "20260316092000_crm_v1.sql",
  };
  const originalFiles = await fs.readdir(migrationsDir);
  const baselineContents: Record<string, string> = {};
  for (const [moduleKey, baselineName] of Object.entries(baselineNames)) {
    const original = originalFiles.find((name) => name.includes(`_${moduleKey}__${baselineName}`));
    assert.ok(original, `${moduleKey} baseline exists`);
    baselineContents[baselineName] = `-- Brightweb ${moduleKey} v1 baseline.\n${await fs.readFile(path.join(migrationsDir, original), "utf8")}`;
  }
  for (const name of originalFiles) await fs.rm(path.join(migrationsDir, name));
  for (const [name, content] of Object.entries(baselineContents)) await fs.writeFile(path.join(migrationsDir, name), content);
  await fs.rm(path.join(fixture.targetDir, ".brightweb", "app-manifest.json"));
  await fs.appendFile(path.join(fixture.targetDir, "app", "(shell)", "crm", "page.tsx"), "\n// adopted app drift\n");
  return fixture;
}

test("scaffold writes a valid app manifest", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manifest = await readJson(path.join(targetDir, ".brightweb", "app-manifest.json"));
  assert.deepEqual(validateAppManifest(manifest), []);
  assert.equal(manifest.app.template, "platform");
  const release = await readJson(path.join(REPO_ROOT, "brightweb-release.json"));
  assert.equal(manifest.modules.crm.version, release.packages["@brightweblabs/module-crm"]);
  assert.match(manifest.scaffoldFiles["app/(shell)/crm/page.tsx"].hash, /^sha256:/);
  assert.match(manifest.scaffoldFiles["app/(shell)/crm/layout.tsx"].hash, /^sha256:/);
  assert.match(manifest.scaffoldFiles["app/api/crm/timeline/route.ts"].hash, /^sha256:/);
  const packageJson = await readJson(path.join(targetDir, "package.json"));
  assert.equal(packageJson.dependencies["@brightweblabs/theme"], `^${release.packages["@brightweblabs/theme"]}`);
  assert.equal(packageJson.dependencies.geist, "1.7.2");
  assert.equal(packageJson.dependencies.next, "^16.0.0");
  assert.equal(packageJson.dependencies.react, "^19.0.0");
  assert.equal(packageJson.dependencies["react-dom"], "^19.0.0");
  assert.equal(packageJson.scripts.build, "next build --webpack");
  assert.match(await fs.readFile(path.join(targetDir, "app", "fonts.ts"), "utf8"), /GeistSans as geistSans/);
  assert.match(await fs.readFile(path.join(targetDir, "app", "layout.tsx"), "utf8"), /geistSans\.variable/);
  assert.equal(
    await fs.readFile(path.join(targetDir, "pnpm-workspace.yaml"), "utf8"),
    "allowBuilds:\n  sharp: true\n",
  );
});

test("safe relative paths reject empty, absolute, traversal, drive, UNC, and containment escapes", () => {
  const targetDir = path.join(os.tmpdir(), "safe-target");
  for (const unsafePath of [
    "",
    "   ",
    "/tmp/escape.txt",
    "../escape.txt",
    "nested/../../escape.txt",
    "C:\\escape.txt",
    "C:escape.txt",
    "\\\\server\\share\\escape.txt",
  ]) {
    assert.throws(
      () => resolveSafeRelativePath(targetDir, unsafePath, "Test path"),
      /non-empty relative path|relative to the target directory|parent-directory traversal|inside the target directory/,
      unsafePath,
    );
  }
  assert.equal(normalizeSafeRelativePath("./app\\page.tsx"), "app/page.tsx");
  assert.equal(resolveSafeRelativePath(targetDir, "app/page.tsx"), path.join(targetDir, "app", "page.tsx"));
});

test("add, remove, update, and scaffold reject unsafe manifest-controlled paths before filesystem changes", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  const [trackedPath, trackedRecord] = Object.entries(manifest.scaffoldFiles)[0];
  delete manifest.scaffoldFiles[trackedPath];
  manifest.scaffoldFiles["../outside.txt"] = trackedRecord;
  await writeJson(manifestPath, manifest);
  const packageBefore = await fs.readFile(path.join(targetDir, "package.json"), "utf8");

  const operations = [
    () => addBrightwebModule("projects", { targetDir }, { workspaceRoot: REPO_ROOT }),
    () => removeBrightwebModule("crm", { targetDir, yes: true }, { workspaceRoot: REPO_ROOT }),
    () => updateBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch }),
    () => scaffoldBrightwebApp("list", [], { targetDir }, { workspaceRoot: REPO_ROOT }),
  ];
  for (const operation of operations) {
    await assert.rejects(operation, /Invalid BrightWeb app manifest:.*parent-directory traversal/);
  }

  assert.equal(await fs.readFile(path.join(targetDir, "package.json"), "utf8"), packageBefore);
  await assert.rejects(fs.access(path.join(root, "outside.txt")), { code: "ENOENT" });
});

test("invite-only scaffolds do not emit a signup route", async (t) => {
  const { root, targetDir } = await scaffold([]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  await assert.rejects(
    fs.access(path.join(targetDir, "app", "(auth)", "signup", "page.tsx")),
    { code: "ENOENT" },
  );

  const manifest = await readJson(path.join(targetDir, ".brightweb", "app-manifest.json"));
  assert.equal(manifest.scaffoldFiles["app/(auth)/signup/page.tsx"], undefined);
  assert.doesNotMatch(
    await fs.readFile(path.join(targetDir, "README.md"), "utf8"),
    /`\/signup`/,
  );
});

test("bw admin create uses the transactional bootstrap and recovery flow without a password, and rolls back failures", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bw-admin-create-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  await assert.rejects(
    () => createFirstAdmin(
      "create",
      { email: "owner@example.com", password: "must-not-enter-shell-history" },
      { targetDir: root, env: ADMIN_ENV },
    ),
    /Passwords are not accepted/,
  );

  const success = createAdminClientFixture();
  const result = await createFirstAdmin(
    "create",
    { email: " Owner@Example.com " },
    {
      targetDir: root,
      env: ADMIN_ENV,
      createClient: () => success.client,
      output: { write() {} },
    },
  );

  assert.equal(result.email, "owner@example.com");
  assert.deepEqual(success.calls.createUser, [{
    email: "owner@example.com",
    email_confirm: true,
  }]);
  assert.equal("password" in success.calls.createUser[0], false);
  assert.deepEqual(success.calls.rpc, [{
    name: "bootstrap_first_admin",
    params: {
      p_user_id: "auth-user-1",
      p_email: "owner@example.com",
    },
  }]);
  assert.equal("p_force" in success.calls.rpc[0].params, false);
  assert.deepEqual(success.calls.recovery, [{
    email: "owner@example.com",
    options: { redirectTo: "https://portal.example/reset-password" },
  }]);

  const failed = createAdminClientFixture({
    recoveryError: { message: "SMTP unavailable" },
  });
  await assert.rejects(
    () => createFirstAdmin(
      "create",
      { email: "owner@example.com" },
      {
        targetDir: root,
        env: ADMIN_ENV,
        createClient: () => failed.client,
        output: { write() {} },
      },
    ),
    /password-set email.*rolled back/,
  );
  assert.deepEqual(failed.calls.deletedUserIds, ["auth-user-1"]);
});

test("bw admin create always refuses when an admin exists and never promotes an existing Auth user", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bw-admin-guard-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const existingAdmin = createAdminClientFixture({ hasAdmin: true });
  await assert.rejects(
    () => createFirstAdmin(
      "create",
      { email: "second@example.com" },
      { targetDir: root, env: ADMIN_ENV, createClient: () => existingAdmin.client },
    ),
    /administrator already exists.*in-app admin role controls/,
  );
  assert.equal(existingAdmin.calls.createUser.length, 0);

  const existingUser = createAdminClientFixture({
    existingUser: { id: "auth-existing", email: "second@example.com" },
  });
  await assert.rejects(
    () => createFirstAdmin(
      "create",
      { email: "second@example.com" },
      { targetDir: root, env: ADMIN_ENV, createClient: () => existingUser.client },
    ),
    /already exists.*Refusing to promote/,
  );
  assert.equal(existingUser.calls.createUser.length, 0);
});

test("bw admin create rejects the removed --force flag and dry-runs without it", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "bw-admin-force-removed-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const withForce = createAdminClientFixture();
  await assert.rejects(
    () => createFirstAdmin(
      "create",
      { email: "owner@example.com", force: true },
      { targetDir: root, env: ADMIN_ENV, createClient: () => withForce.client },
    ),
    /--force has been removed; use the in-app admin role controls to add administrators\./,
  );
  assert.equal(withForce.calls.createUser.length, 0);

  const dryRun = createAdminClientFixture();
  let dryRunOutput = "";
  const result = await createFirstAdmin(
    "create",
    { email: "owner@example.com", dryRun: true },
    {
      targetDir: root,
      env: ADMIN_ENV,
      createClient: () => dryRun.client,
      output: { write(chunk: string) { dryRunOutput += chunk; } },
    },
  );
  assert.deepEqual(result, { dryRun: true, email: "owner@example.com" });
  assert.equal("forced" in result, false);
  assert.match(dryRunOutput, /DRY RUN owner@example\.com can be created as the first administrator\./);
  assert.doesNotMatch(dryRunOutput, /--force/);
  assert.equal(dryRun.calls.createUser.length, 0);
});

test("platform scaffolds pin mapped Vercel regions and leave a valid commented fallback for unknown regions", async (t) => {
  const knownRoot = await fs.mkdtemp(path.join(os.tmpdir(), "bw-region-known-test-"));
  const unknownRoot = await fs.mkdtemp(path.join(os.tmpdir(), "bw-region-unknown-test-"));
  t.after(() => Promise.all([
    fs.rm(knownRoot, { recursive: true, force: true }),
    fs.rm(unknownRoot, { recursive: true, force: true }),
  ]));

  const knownTarget = path.join(knownRoot, "app");
  await createBrightwebClientApp(
    {
      name: "region-known",
      template: "platform",
      modules: "none",
      supabaseRegion: "eu-west-3",
      install: false,
      yes: true,
    },
    { targetDir: knownTarget, dependencyMode: "published", workspaceRoot: REPO_ROOT, banner: "test" },
  );
  assert.deepEqual(await readJson(path.join(knownTarget, "vercel.json")), {
    $schema: "https://openapi.vercel.sh/vercel.json",
    regions: ["cdg1"],
  });
  assert.match(await fs.readFile(path.join(knownTarget, ".env.local"), "utf8"), /^SUPABASE_PROJECT_REGION=eu-west-3$/m);
  const knownManifest = await readJson(path.join(knownTarget, ".brightweb", "app-manifest.json"));
  assert.deepEqual(knownManifest.infrastructure, {
    supabaseRegion: "eu-west-3",
    vercelRegion: "cdg1",
  });

  const unknownTarget = path.join(unknownRoot, "app");
  await createBrightwebClientApp(
    {
      name: "region-unknown",
      template: "platform",
      modules: "none",
      supabaseRegion: "moon-1",
      install: false,
      yes: true,
    },
    { targetDir: unknownTarget, dependencyMode: "published", workspaceRoot: REPO_ROOT, banner: "test" },
  );
  assert.deepEqual(await readJson(path.join(unknownTarget, "vercel.json")), {
    $schema: "https://openapi.vercel.sh/vercel.json",
  });
  assert.match(
    await fs.readFile(path.join(unknownTarget, "README.md"), "utf8"),
    /<!-- vercel\.json region placeholder:/,
  );
});

test("scaffolded shell derives its title and resolves registered module controls", async (t) => {
  const { root, targetDir } = await scaffold(["crm", "projects"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const shellLayout = await fs.readFile(
    path.join(targetDir, "app", "(shell)", "shell-layout-client.tsx"),
    "utf8",
  );

  assert.match(shellLayout, /const activeNavItem = shellNavItems\.reduce/);
  assert.match(shellLayout, /title=\{activeNavItem\?\.label\}/);
  assert.match(shellLayout, /onToolbarAction=\{handleToolbarAction\}/);
  assert.match(shellLayout, /<ShellActionsProvider>/);
  assert.match(shellLayout, /useShellAction\("projects-back-to-portfolio"/);
  assert.doesNotMatch(shellLayout, /toolbarWindowEventByAction|window\.dispatchEvent/);
  assert.match(shellLayout, /getModuleToolbarControls/);
  assert.doesNotMatch(shellLayout, /@brightweblabs\/module-(admin|crm|projects)/);

  const toolbarControls = await fs.readFile(
    path.join(targetDir, "config", "module-toolbar-controls.tsx"),
    "utf8",
  );
  assert.match(toolbarControls, /CrmToolbarControls/);
  assert.match(toolbarControls, /ProjectsToolbarControls/);
  assert.match(toolbarControls, /ProjectBoardToolbarControls/);
  assert.match(toolbarControls, /resolveShellToolbarSurface\(pathname, toolbarRoutes\)/);
  assert.match(toolbarControls, /crm: \(\) => <CrmToolbarControls/);
  assert.match(toolbarControls, /projects: \(viewer\) => <ProjectsToolbarControls viewer=\{viewer\}/);
  assert.match(toolbarControls, /"project-board": \(\) => <ProjectBoardToolbarControls/);
  assert.doesNotMatch(toolbarControls, /AdminToolbarControls/);
});

test("core-only scaffold does not import or declare optional module toolbar packages", async (t) => {
  const { root, targetDir } = await scaffold([]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const packageJson = await readJson(path.join(targetDir, "package.json"));
  const toolbarControls = await fs.readFile(
    path.join(targetDir, "config", "module-toolbar-controls.tsx"),
    "utf8",
  );

  assert.doesNotMatch(toolbarControls, /@brightweblabs\/module-/);
  for (const packageName of [
    "@brightweblabs/module-admin",
    "@brightweblabs/module-crm",
    "@brightweblabs/module-projects",
  ]) {
    assert.equal(packageJson.dependencies[packageName], undefined);
  }
});

test("admin scaffold mounts invitation list, create, and revoke handlers", async (t) => {
  const { root, targetDir } = await scaffold(["admin"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const invitationsRoute = await fs.readFile(
    path.join(targetDir, "app", "api", "admin", "users", "invitations", "route.ts"),
    "utf8",
  );
  const revokeRoute = await fs.readFile(
    path.join(
      targetDir,
      "app",
      "api",
      "admin",
      "users",
      "invitations",
      "[invitationId]",
      "route.ts",
    ),
    "utf8",
  );

  assert.match(invitationsRoute, /handleAdminUserInvitationsGetRequest/);
  assert.match(invitationsRoute, /handleAdminUserInvitationsPostRequest/);
  assert.match(revokeRoute, /handleAdminUserInvitationDeleteRequest/);
});

test("database module order implementations stay in sync for the current registry", async () => {
  const registry = await readJson(path.join(REPO_ROOT, "supabase", "module-registry.json"));
  const selections = [
    ["core"],
    ["admin"],
    ["orgs"],
    ["crm"],
    ["marketing"],
    ["projects"],
    ["crm", "projects"],
    ["projects", "crm"],
  ];

  for (const selection of selections) {
    assert.deepEqual(
      resolveGeneratorModuleOrder(registry, selection),
      resolveScriptModuleOrder(registry, selection),
      `module order drifted for ${selection.join(",")}`,
    );
  }
});

test("marketing scaffolds its full thin surface and auto-enables CRM plus Organizations", async (t) => {
  const { root, targetDir } = await scaffold(["marketing"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const release = await readJson(path.join(REPO_ROOT, "brightweb-release.json"));
  const packageJson = await readJson(path.join(targetDir, "package.json"));
  assert.equal(
    packageJson.dependencies["@brightweblabs/module-marketing"],
    `^${release.packages["@brightweblabs/module-marketing"]}`,
  );
  assert.equal(
    packageJson.dependencies["@brightweblabs/module-crm"],
    `^${release.packages["@brightweblabs/module-crm"]}`,
  );
  assert.equal(
    packageJson.dependencies["@brightweblabs/module-orgs"],
    `^${release.packages["@brightweblabs/module-orgs"]}`,
  );

  const appManifest = await readJson(
    path.join(targetDir, ".brightweb", "app-manifest.json"),
  );
  assert.deepEqual(Object.keys(appManifest.modules).sort(), ["crm", "marketing", "orgs"]);
  for (const relativePath of MODULE_STARTER_FILES.marketing) {
    await fs.access(path.join(targetDir, relativePath));
    assert.equal(appManifest.scaffoldFiles[relativePath]?.module, "marketing");
  }

  const stack = await readJson(
    path.join(targetDir, "supabase", "clients", "cli-test", "stack.json"),
  );
  assert.deepEqual(stack.enabledModules, ["core", "admin", "orgs", "crm", "marketing"]);
  assert.equal(
    (await fs.readdir(path.join(targetDir, "supabase", "migrations")))
      .some((name) => name.includes("_marketing__20260726170000_marketing_engine_safety.sql")),
    true,
  );

  const modulesConfig = await fs.readFile(path.join(targetDir, "config", "modules.ts"), "utf8");
  assert.match(modulesConfig, /key: "orgs"[\s\S]*?enabled: true/);
  assert.match(modulesConfig, /key: "crm"[\s\S]*?enabled: true/);
  assert.match(modulesConfig, /key: "marketing"[\s\S]*?enabled: true/);

  const shellConfig = await fs.readFile(path.join(targetDir, "config", "shell.ts"), "utf8");
  assert.match(shellConfig, /orgsModuleRegistration/);
  assert.match(shellConfig, /crmModuleRegistration/);
  assert.match(shellConfig, /marketingModuleRegistration/);
  const toolbarConfig = await fs.readFile(path.join(targetDir, "config", "module-toolbar-controls.tsx"), "utf8");
  assert.match(toolbarConfig, /MarketingToolbarControls/);
  assert.match(toolbarConfig, /marketing:\s*\(\)\s*=>\s*<MarketingToolbarControls/);
  assert.equal(
    (await fs.readdir(path.join(targetDir, "supabase", "migrations")))
      .some((name) => name.includes("_marketing__20260731130400_marketing_collection_indexes.sql")),
    true,
  );

  const envFile = await fs.readFile(path.join(targetDir, ".env.local"), "utf8");
  for (const variableName of [
    "PUBLIC_APP_URL",
    "RESEND_API_KEY",
    "RESEND_WEBHOOK_SECRET",
    "MARKETING_WORKER_SECRET",
    "MARKETING_FROM_EMAIL",
    "MARKETING_FROM_NAME",
  ]) {
    assert.match(envFile, new RegExp(`^${variableName}=`, "m"));
  }
  const envConfig = await fs.readFile(path.join(targetDir, "config", "env.ts"), "utf8");
  assert.match(envConfig, /key: "RESEND_API_KEY"[\s\S]*?requiredFor: \["marketing"\]/);
  assert.match(envConfig, /key: "MARKETING_WORKER_SECRET"[\s\S]*?requiredFor: \["marketing"\]/);

  const marketingPage = await fs.readFile(path.join(targetDir, "app", "(shell)", "marketing", "page.tsx"), "utf8");
  assert.match(marketingPage, /MarketingPage.*@brightweblabs\/module-marketing/);
  assert.match(
    await fs.readFile(path.join(REPO_ROOT, "packages", "module-marketing", "src", "marketing-page.tsx"), "utf8"),
    /requireServerPageRoleAccess\(\["staff", "admin"\]\)/,
  );
  assert.match(
    await fs.readFile(path.join(targetDir, "app", "api", "marketing", "_handlers.ts"), "utf8"),
    /createResendEmailSender[\s\S]*?createNoopEmailSender[\s\S]*?MARKETING_WORKER_SECRET/,
  );
});

test("CRM, Projects, and Admin scaffold organization and invitation mounts", async (t) => {
  const { root, targetDir } = await scaffold(["crm", "projects", "admin"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const mountFiles = [
    "app/api/organizations/route.ts",
    "app/api/organizations/[id]/route.ts",
    "app/api/organizations/[id]/invitations/route.ts",
    "app/api/organizations/[id]/invitations/[invitationId]/route.ts",
    "app/api/invitations/[invitationId]/route.ts",
    "app/api/invitations/[invitationId]/accept/route.ts",
    "app/api/invitations/[invitationId]/register/route.ts",
    "app/(auth)/admin-invite/[invitationId]/page.tsx",
  ];

  for (const relativePath of mountFiles) {
    const [generated, template, preview] = await Promise.all([
      fs.readFile(path.join(targetDir, relativePath), "utf8"),
      fs.readFile(path.join(REPO_ROOT, "packages", "create-bw-app", "template", "base", relativePath), "utf8"),
      fs.readFile(path.join(REPO_ROOT, "apps", "platform-preview", relativePath), "utf8"),
    ]);
    assert.equal(generated, template);
    assert.equal(template, preview);
  }

  const dependenciesPath = "app/api/invitations/_dependencies.ts";
  assert.equal(
    await fs.readFile(path.join(targetDir, dependenciesPath), "utf8"),
    await fs.readFile(path.join(REPO_ROOT, "apps", "platform-preview", dependenciesPath), "utf8"),
  );

  const appManifest = await readJson(path.join(targetDir, ".brightweb", "app-manifest.json"));
  for (const relativePath of [...mountFiles, dependenciesPath]) {
    assert.equal(appManifest.scaffoldFiles[relativePath]?.module, "platform-base");
  }
});

test("full-modules scaffold mounts shell, auth, account, dashboard, projects, admin, CRM, and marketing", async (t) => {
  const enabledModules = ["crm", "projects", "admin", "marketing"] as const;
  const { root, targetDir } = await scaffold([...enabledModules]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  for (const relativePath of PLATFORM_STARTER_FILES) {
    await fs.access(path.join(targetDir, relativePath));
  }
  for (const moduleKey of enabledModules) {
    for (const relativePath of MODULE_STARTER_FILES[moduleKey]) {
      await fs.access(path.join(targetDir, relativePath));
    }
  }

  const packageJson = await readJson(path.join(targetDir, "package.json"));
  assert.equal(packageJson.dependencies.next, "^16.0.0");
  assert.equal(packageJson.dependencies.react, "^19.0.0");
  assert.equal(packageJson.dependencies["react-dom"], "^19.0.0");
  for (const packageName of [
    "@brightweblabs/module-admin",
    "@brightweblabs/module-crm",
    "@brightweblabs/module-marketing",
    "@brightweblabs/module-orgs",
    "@brightweblabs/module-projects",
  ]) {
    assert.ok(packageJson.dependencies[packageName], `${packageName} is installed`);
  }

  const shellLayout = await fs.readFile(
    path.join(targetDir, "app", "(shell)", "shell-layout-client.tsx"),
    "utf8",
  );
  assert.match(shellLayout, /AppShellFrame/);
  assert.match(shellLayout, /DesktopSidebar/);
  assert.match(shellLayout, /AppHeader/);
  assert.doesNotMatch(shellLayout, /<Toaster|import \{ Toaster \}/);
  const rootLayout = await fs.readFile(path.join(targetDir, "app", "layout.tsx"), "utf8");
  assert.match(rootLayout, /ThemeProvider/);
  assert.match(rootLayout, /ThemeScript/);
  assert.match(rootLayout, /defaultTheme="system"/);
  const globalsCss = await fs.readFile(path.join(targetDir, "app", "globals.css"), "utf8");
  assert.match(globalsCss, /@brightweblabs\/core-auth\/src/);

  const shellConfig = await fs.readFile(path.join(targetDir, "config", "shell.ts"), "utf8");
  for (const registration of [
    "adminModuleRegistration",
    "crmModuleRegistration",
    "marketingModuleRegistration",
    "projectsModuleRegistration",
  ]) {
    assert.match(shellConfig, new RegExp(registration));
  }
  assert.match(shellConfig, /dashboardModuleRegistration/);
  assert.match(shellConfig, /dashboardContributions/);

  const projectsPage = await fs.readFile(
    path.join(targetDir, "app", "(shell)", "projetos", "page.tsx"),
    "utf8",
  );
  assert.match(projectsPage, /ProjectsPortugueseRoutePage as default/);
  await assert.rejects(fs.access(path.join(targetDir, "app", "(shell)", "projetos", "projetos-live-mounts.tsx")));
  await assert.rejects(fs.access(path.join(targetDir, "app", "(shell)", "projetos", "projetos-server-mounts.tsx")));

  const stack = await readJson(
    path.join(targetDir, "supabase", "clients", "cli-test", "stack.json"),
  );
  assert.deepEqual(stack.enabledModules, [
    "core",
    "admin",
    "orgs",
    "crm",
    "projects",
    "marketing",
  ]);
  const appManifest = await readJson(
    path.join(targetDir, ".brightweb", "app-manifest.json"),
  );
  assert.deepEqual(Object.keys(appManifest.modules).sort(), [
    "admin",
    "crm",
    "marketing",
    "orgs",
    "projects",
  ]);
});

test("module catalog resolves core from the workspace compatibility set", async () => {
  const release = await readJson(path.join(REPO_ROOT, "brightweb-release.json"));
  const catalog = await loadModuleCatalog({ targetDir: REPO_ROOT, workspaceRoot: REPO_ROOT });
  assert.equal(catalog.core.version, release.packages["@brightweblabs/core-auth"]);
});

test("bw add projects resolves orgs, writes overlays, migrations, and manifest state", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const appManifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const packagePath = path.join(targetDir, "package.json");
  const appManifest = await readJson(appManifestPath);
  const packageJson = await readJson(packagePath);
  delete appManifest.modules.orgs;
  delete packageJson.dependencies["@brightweblabs/module-orgs"];
  await writeJson(appManifestPath, appManifest);
  await writeJson(packagePath, packageJson);

  const profileRoute = path.join(targetDir, "app/(shell)/account/perfil/page.tsx");
  await assert.rejects(fs.access(profileRoute), { code: "ENOENT" });
  const result = await addBrightwebModule("projects", { targetDir }, { workspaceRoot: REPO_ROOT });
  assert.deepEqual(result.newModules, ["orgs", "projects"]);
  assert.equal(await fs.readFile(profileRoute, "utf8"), 'export { ClientProfilePage as default } from "@brightweblabs/module-projects";\n');
  const updated = await readJson(appManifestPath);
  const release = await readJson(path.join(REPO_ROOT, "brightweb-release.json"));
  assert.equal(updated.modules.orgs.version, release.packages["@brightweblabs/module-orgs"]);
  assert.equal(updated.modules.projects.version, release.packages["@brightweblabs/module-projects"]);
  assert.equal(updated.migrationCursor.projects, "20261226120000_project_activity_rpc.sql");
  assert.match(await fs.readFile(path.join(targetDir, "app", "globals.css"), "utf8"), /@source "\.\.\/node_modules\/@brightweblabs\/module-projects\/src";/);
  assert.match(
    await fs.readFile(path.join(targetDir, "config", "module-toolbar-controls.tsx"), "utf8"),
    /ProjectsToolbarControls/,
  );
  await assert.rejects(fs.access(path.join(targetDir, "app", "playground", "projects", "page.tsx")));
  const migrations = await fs.readdir(path.join(targetDir, "supabase", "migrations"));
  assert.ok(migrations.some((name) => name.includes("_projects__20260316093000_projects_v1.sql")));
  assert.ok(migrations.some((name) => name.includes("_projects__20260731121000_project_notification_audiences.sql")));
  assert.ok(migrations.some((name) => name.includes("_projects__20260731123000_project_realtime_visibility.sql")));
  assert.ok(migrations.some((name) => name.includes("_projects__20260731124000_project_task_stats.sql")));
  assert.ok(migrations.some((name) => name.includes("_projects__20260731130300_project_collection_indexes.sql")));
  assert.ok(migrations.some((name) => name.includes("_projects__20260801122000_project_member_sync.sql")));
  assert.deepEqual(
    migrations
      .filter((name) => name.includes("_projects__202608"))
      .toSorted()
      .map((name) => name.replace(/^\d+_/, "")),
    [
      "projects__20260801122000_project_member_sync.sql",
      "projects__20260804120000_project_task_start_date.sql",
      "projects__20260804123000_project_start_date.sql",
      "projects__20260810120000_project_client_access.sql",
      "projects__20260811120000_project_client_access_expand.sql",
      "projects__20260811120500_project_member_sync_hardening.sql",
      "projects__20260811121000_project_client_access_enforcement.sql",
      "projects__20260811121500_project_client_organization_memberships.sql",
      "projects__20260811121700_project_client_meta_preview.sql",
      "projects__20260811122000_project_client_access_identity_cleanup.sql",
      "projects__20260811122500_remove_project_client_next_steps.sql",
      "projects__20260815120000_project_client_access_member_roles.sql",
      "projects__20260815133000_project_admin_creation_and_task_permissions.sql",
    ],
  );
  const doctor = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(doctor.ok, true);
  assert.equal(doctorChecks(doctor).find((entry) => entry.id === "scaffold")?.status, "PASS");
});

test("projects profile route is tracked for fresh apps and restored for existing apps", async (t) => {
  const { root, targetDir } = await scaffold(["projects"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const relativePath = "app/(shell)/account/perfil/page.tsx";
  const routePath = path.join(targetDir, relativePath);
  const expected = 'export { ClientProfilePage as default } from "@brightweblabs/module-projects";\n';
  assert.equal(await fs.readFile(routePath, "utf8"), expected);
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  assert.equal(manifest.scaffoldFiles[relativePath]?.module, "projects");

  // Existing apps missed this route and its ownership record in previous releases.
  await fs.rm(routePath);
  delete manifest.scaffoldFiles[relativePath];
  await writeJson(manifestPath, manifest);
  await upgradeBrightwebApp("projects", { targetDir, refreshStarters: true }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch });
  assert.equal(await fs.readFile(routePath, "utf8"), expected);
  assert.equal((await readJson(manifestPath)).scaffoldFiles[relativePath]?.module, "projects");
});

test("bw upgrade appends and repeats safely with workspace-root migrations", async (t) => {
  const fixture = await scaffoldConsumerWorkspace();
  const { root, targetDir, migrationsDir, manifestPath, latest } = fixture;
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const before = await fs.readFile(manifestPath, "utf8");
  const runtime = { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch };
  const dryRun = await upgradeBrightwebApp("admin", { targetDir, dryRun: true }, runtime);
  assert.equal(dryRun.migrationPlan.writes.length, 1);
  assert.equal(path.dirname(dryRun.migrationPlan.writes[0].targetPath), await fs.realpath(migrationsDir));
  assert.equal(await fs.readFile(manifestPath, "utf8"), before);
  await assert.rejects(fs.access(dryRun.migrationPlan.writes[0].targetPath), { code: "ENOENT" });
  await upgradeBrightwebApp("admin", { targetDir }, runtime);
  assert.match(await fs.readFile(dryRun.migrationPlan.writes[0].targetPath, "utf8"), /admin_directory_policy_initplan/);
  assert.equal((await readJson(manifestPath)).migrationCursor.admin, latest);
  const repeated = await upgradeBrightwebApp("admin", { targetDir, dryRun: true }, runtime);
  assert.equal(repeated.migrationPlan.writes.length, 0);
  await assert.rejects(fs.access(path.join(targetDir, "supabase", "migrations")), { code: "ENOENT" });
});

test("bw add places module migrations in the consumer workspace", async (t) => {
  const { root, targetDir, migrationsDir } = await scaffoldConsumerWorkspace();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await addBrightwebModule("projects", { targetDir }, { workspaceRoot: REPO_ROOT });
  assert.ok((await fs.readdir(migrationsDir)).some((name) => name.includes("_projects__")));
  await assert.rejects(fs.access(path.join(targetDir, "supabase", "migrations")), { code: "ENOENT" });
});

for (const operation of ["upgrade", "add"] as const) {
  for (const unsafe of ["outside workspace", "supabase symlink", "migrations symlink"] as const) {
    test(`bw ${operation} rejects ${unsafe} before changing app state`, async (t) => {
      const { root, workspace, targetDir, migrationsDir, manifestPath } = await scaffoldConsumerWorkspace();
      t.after(() => fs.rm(root, { recursive: true, force: true }));
      if (unsafe === "outside workspace") {
        await fs.rename(path.join(workspace, "supabase"), path.join(root, "supabase"));
      } else {
        const source = unsafe === "supabase symlink" ? path.dirname(migrationsDir) : migrationsDir;
        const external = path.join(root, "external");
        await fs.rename(source, external);
        await fs.symlink(external, source, "dir");
      }
      const beforeManifest = await fs.readFile(manifestPath, "utf8");
      const beforePackage = await fs.readFile(path.join(targetDir, "package.json"), "utf8");
      const run = operation === "upgrade"
        ? upgradeBrightwebApp("admin", { targetDir }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch })
        : addBrightwebModule("projects", { targetDir }, { workspaceRoot: REPO_ROOT });
      await assert.rejects(run, /parent-directory traversal|do not follow symlinks/);
      assert.equal(await fs.readFile(manifestPath, "utf8"), beforeManifest);
      assert.equal(await fs.readFile(path.join(targetDir, "package.json"), "utf8"), beforePackage);
    });
  }
}

test("migration preflight refuses sibling targets and symlinked destination files", async (t) => {
  const { root, targetDir, migrationsDir } = await scaffoldConsumerWorkspace();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await assert.rejects(assertMigrationMutationTargets(targetDir, [{ targetPath: path.join(root, "sibling.sql") }]), /discovered migrations directory/);
  const external = path.join(root, "external.sql");
  await fs.writeFile(external, "untouched");
  const destination = path.join(migrationsDir, "9999_admin__test.sql");
  await fs.symlink(external, destination);
  await assert.rejects(assertMigrationMutationTargets(targetDir, [{ targetPath: destination }]), /do not follow symlinks/);
  assert.equal(await fs.readFile(external, "utf8"), "untouched");
});

test("bw add reports a clean module version conflict", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  manifest.modules.orgs.version = "0.0.1";
  await writeJson(manifestPath, manifest);
  await assert.rejects(() => addBrightwebModule("projects", { targetDir }, { workspaceRoot: REPO_ROOT }), /projects requires orgs@>=0\.1.*Compatibility set/s);
});

test("bw upgrade appends only unapplied migrations and preserves drifted scaffold files", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  manifest.migrationCursor.crm = "20260316092000_crm_v1.sql";
  manifest.modules.crm.version = "0.0.1";
  await writeJson(manifestPath, manifest);
  const migrationsDir = path.join(targetDir, "supabase", "migrations");
  for (const name of await fs.readdir(migrationsDir)) {
    if (name.includes("_crm__") && name.split("_crm__")[1] > manifest.migrationCursor.crm) await fs.rm(path.join(migrationsDir, name));
  }
  const starterPath = path.join(targetDir, "app", "(shell)", "crm", "page.tsx");
  await fs.appendFile(starterPath, "\n// app-owned drift\n");

  const result = await upgradeBrightwebApp("crm", { targetDir, refreshStarters: true }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch });
  assert.equal(result.migrationPlan.writes.length, 9);
  assert.equal(result.migrationPlan.writes.at(-1)?.originalFileName, "20261226100000_crm_status_log_staff_policy_initplan.sql");
  assert.ok(result.drifted.includes("app/(shell)/crm/page.tsx"));
  assert.match(await fs.readFile(starterPath, "utf8"), /app-owned drift/);
  const appended = await fs.readFile(result.migrationPlan.writes[0].targetPath, "utf8");
  const release = await readJson(path.join(REPO_ROOT, "brightweb-release.json"));
  const upgradedManifest = await readJson(manifestPath);
  assert.equal(upgradedManifest.modules.crm.version, release.packages["@brightweblabs/module-crm"]);
  assert.match(appended, new RegExp(`^-- bw-module: crm@${release.packages["@brightweblabs/module-crm"].replaceAll(".", "\\.")} 20260316092010_crm_org_integration\\.sql`));
});

test("bw upgrade stops at a safe enforcement boundary and requires explicit destructive cleanup opt-in", async (t) => {
  const { root, targetDir } = await scaffold(["projects"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  manifest.migrationCursor.projects = "20260804123000_project_start_date.sql";
  manifest.modules.projects.version = "0.0.1";
  const setupRoute = "app/api/projects/setup-options/route.ts";
  delete manifest.scaffoldFiles[setupRoute];
  await writeJson(manifestPath, manifest);

  const packagePath = path.join(targetDir, "package.json");
  const packageManifest = await readJson(packagePath);
  packageManifest.dependencies["@brightweblabs/module-projects"] = "^0.0.1";
  await writeJson(packagePath, packageManifest);
  await fs.rm(path.join(targetDir, setupRoute));

  const migrationsDir = path.join(targetDir, "supabase", "migrations");
  for (const name of await fs.readdir(migrationsDir)) {
    if (name.includes("_projects__") && name.split("_projects__")[1] > manifest.migrationCursor.projects) {
      await fs.rm(path.join(migrationsDir, name));
    }
  }

  const foundationMigration = "20260810120000_project_client_access.sql";
  const expandMigration = "20260811120000_project_client_access_expand.sql";
  const memberSyncMigration = "20260811120500_project_member_sync_hardening.sql";
  const enforcementMigration = "20260811121000_project_client_access_enforcement.sql";
  const clientOrganizationsMigration = "20260811121500_project_client_organization_memberships.sql";
  const metaPreviewMigration = "20260811121700_project_client_meta_preview.sql";
  const identityCleanupMigration = "20260811122000_project_client_access_identity_cleanup.sql";
  const nextStepsCleanupMigration = "20260811122500_remove_project_client_next_steps.sql";
  const memberRolesMigration = "20260815120000_project_client_access_member_roles.sql";
  const projectPermissionsMigration = "20260815133000_project_admin_creation_and_task_permissions.sql";
  const relationshipMigration = "20261015135430_enforce_task_milestone_project.sql";
  const clientTaskMigration = "20261015143936_client_task_collaboration.sql";
  const optionalResponseMigration = "20261018150603_optional_client_task_response.sql";
  const deleteClientTasksMigration = "20261018170000_delete_client_tasks.sql";
  const tasksDashboardMigration = "20261214121000_tasks_dashboard_rpc.sql";
  const taskPolicyMigration = "20261214130000_project_task_select_rls_initplan.sql";
  const memberMilestonePolicyMigration = "20261226102000_project_member_milestone_select_rls_initplan.sql";
  const projectActivityMigration = "20261226120000_project_activity_rpc.sql";
  const firstPhase = await upgradeBrightwebApp(
    "projects",
    { targetDir, refreshStarters: true },
    { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch },
  );

  assert.deepEqual(
    firstPhase.migrationPlan.writes.map((entry: { originalFileName: string }) => entry.originalFileName),
    [foundationMigration, expandMigration, memberSyncMigration, enforcementMigration, clientOrganizationsMigration, metaPreviewMigration],
  );
  assert.deepEqual(firstPhase.migrationPlan.deferred.map((entry: { fileName: string }) => entry.fileName), [
    identityCleanupMigration,
    nextStepsCleanupMigration,
    memberRolesMigration,
    projectPermissionsMigration,
    relationshipMigration,
    clientTaskMigration,
    optionalResponseMigration,
    deleteClientTasksMigration,
    tasksDashboardMigration,
    taskPolicyMigration,
    memberMilestonePolicyMigration,
    projectActivityMigration,
  ]);
  assert.ok(firstPhase.plan.packageUpdates.some((entry: { packageName: string }) => entry.packageName === "@brightweblabs/module-projects"));
  assert.ok(firstPhase.plan.fileWrites.some((entry: { relativePath: string }) => entry.relativePath === setupRoute));
  await fs.access(path.join(targetDir, setupRoute));

  let upgradedManifest = await readJson(manifestPath);
  assert.equal(upgradedManifest.migrationCursor.projects, metaPreviewMigration);

  const safeDefault = await upgradeBrightwebApp(
    "projects",
    { targetDir, dryRun: true, throughMigration: metaPreviewMigration },
    { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch },
  );
  assert.equal(safeDefault.migrationPlan.writes.length, 0);
  assert.deepEqual(safeDefault.migrationPlan.deferred.map((entry: { fileName: string }) => entry.fileName), [
    identityCleanupMigration,
    nextStepsCleanupMigration,
    memberRolesMigration,
    projectPermissionsMigration,
    relationshipMigration,
    clientTaskMigration,
    optionalResponseMigration,
    deleteClientTasksMigration,
    tasksDashboardMigration,
    taskPolicyMigration,
    memberMilestonePolicyMigration,
    projectActivityMigration,
  ]);
  const boundedDoctor = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(doctorChecks(boundedDoctor).find((entry) => entry.id === "migration-provenance-projects")?.status, "PASS");
  assert.match(doctorChecks(boundedDoctor).find((entry) => entry.id === "migration-deferred-projects")?.message ?? "", /12 later package migrations/);

  const cleanupPhase = await upgradeBrightwebApp(
    "projects",
    { targetDir, includeDestructiveMigrations: true },
    { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch },
  );
  assert.deepEqual(
    cleanupPhase.migrationPlan.writes.map((entry: { originalFileName: string }) => entry.originalFileName),
    [identityCleanupMigration, nextStepsCleanupMigration, memberRolesMigration, projectPermissionsMigration, relationshipMigration, clientTaskMigration, optionalResponseMigration, deleteClientTasksMigration, tasksDashboardMigration, taskPolicyMigration, memberMilestonePolicyMigration, projectActivityMigration],
  );
  upgradedManifest = await readJson(manifestPath);
  assert.equal(upgradedManifest.migrationCursor.projects, projectActivityMigration);
});

test("bw upgrade rejects ambiguous, unknown, and backwards migration cutoffs before writing", async (t) => {
  const { root, targetDir } = await scaffold(["projects"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifestBefore = await fs.readFile(manifestPath, "utf8");

  await assert.rejects(
    () => upgradeBrightwebApp(undefined, { targetDir, throughMigration: "20260811120000_project_client_access_expand.sql" }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch }),
    /requires an explicit module key/,
  );
  await assert.rejects(
    () => upgradeBrightwebApp(undefined, { targetDir, includeDestructiveMigrations: true }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch }),
    /requires an explicit module key/,
  );
  await assert.rejects(
    () => upgradeBrightwebApp("projects", { targetDir, throughMigration: "20260811122000_project_client_access_identity_cleanup.sql" }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch }),
    /is before the current projects cursor/,
  );
  await assert.rejects(
    () => upgradeBrightwebApp("projects", { targetDir, throughMigration: "20990101000000_missing.sql" }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch }),
    /does not exist for module projects/,
  );
  await assert.rejects(
    () => upgradeBrightwebApp("projects", { targetDir, throughMigration: "20260811120000_project_client_access_expand.sql" }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch }),
    /is before the current projects cursor/,
  );
  assert.equal(await fs.readFile(manifestPath, "utf8"), manifestBefore);
});

test("bw upgrade synchronizes manifest module versions without an installed package tree", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  manifest.modules.crm.version = "0.0.1";
  await writeJson(manifestPath, manifest);

  await upgradeBrightwebApp(undefined, { targetDir }, { fetchImpl: mockNpmFetch });

  const packageManifest = await readJson(path.join(targetDir, "package.json"));
  const upgradedManifest = await readJson(manifestPath);
  assert.equal(upgradedManifest.modules.crm.version, packageManifest.dependencies["@brightweblabs/module-crm"].replace(/^\^/, ""));
});

test("bw upgrade removes only explicitly retired clean project mounts", async (t) => {
  const { root, targetDir } = await scaffold(["projects"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const retired = [
    "app/(shell)/projetos/projetos-live-mounts.tsx",
    "app/(shell)/projetos/projetos-server-mounts.tsx",
    "app/api/projects/_handlers.ts",
  ];
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  for (const relativePath of retired) {
    const targetPath = path.join(targetDir, relativePath);
    await fs.writeFile(targetPath, "// legacy generated mount\n", "utf8");
    manifest.scaffoldFiles[relativePath] = {
      module: "projects",
      hash: await hashFile(targetPath),
      status: "current",
    };
  }
  await writeJson(manifestPath, manifest);

  const result = await upgradeBrightwebApp("projects", { targetDir, refreshStarters: true }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch });

  assert.deepEqual(result.plan.fileDeletes.map((entry: { relativePath: string }) => entry.relativePath).sort(), retired.sort());
  for (const relativePath of retired) await assert.rejects(fs.access(path.join(targetDir, relativePath)));
  assert.ok(await fs.readFile(path.join(targetDir, "app", "(shell)", "account", "perfil", "page.tsx"), "utf8"));
});

test("bw upgrade installs and tracks deletion routes introduced after the original scaffold", async (t) => {
  const { root, targetDir } = await scaffold(["marketing"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const notificationRelativePath = "app/api/notifications/route.ts";
  const notificationPath = path.join(targetDir, notificationRelativePath);
  await fs.writeFile(
    notificationPath,
    'export { handleNotificationsGetRequest as GET, handleNotificationsPostRequest as POST } from "@brightweblabs/core-auth/notifications";\n',
    "utf8",
  );

  const recipientRelativePath = "app/api/marketing/campaigns/[id]/recipients/[recipientId]/route.ts";
  await fs.rm(path.join(targetDir, recipientRelativePath));

  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  manifest.scaffoldFiles[notificationRelativePath].hash = await hashFile(notificationPath);
  manifest.scaffoldFiles[notificationRelativePath].status = "current";
  delete manifest.scaffoldFiles[recipientRelativePath];

  const organizationRelativePath = "app/api/organizations/[id]/route.ts";
  const organizationPath = path.join(targetDir, organizationRelativePath);
  await fs.writeFile(
    organizationPath,
    'export const dynamic = "force-dynamic";\n\nexport async function PATCH() { return new Response(null); }\n',
    "utf8",
  );
  manifest.scaffoldFiles[organizationRelativePath].hash = await hashFile(organizationPath);
  manifest.scaffoldFiles[organizationRelativePath].status = "current";
  await writeJson(manifestPath, manifest);

  const result = await upgradeBrightwebApp(
    undefined,
    { targetDir, refreshStarters: true },
    { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch },
  );

  assert.ok(result.plan.starterFilesToRefresh.includes(notificationRelativePath));
  assert.ok(result.plan.starterFilesToRefresh.includes(recipientRelativePath));
  assert.match(await fs.readFile(notificationPath, "utf8"), /handleNotificationsDeleteRequest as DELETE/);
  assert.match(await fs.readFile(path.join(targetDir, recipientRelativePath), "utf8"), /marketingCampaignRecipientDelete as DELETE/);
  assert.match(await fs.readFile(organizationPath, "utf8"), /handleOrganizationDeleteRequest/);

  const upgradedManifest = await readJson(manifestPath);
  assert.equal(upgradedManifest.scaffoldFiles[notificationRelativePath].module, "platform-base");
  assert.equal(upgradedManifest.scaffoldFiles[notificationRelativePath].status, "current");
  assert.equal(upgradedManifest.scaffoldFiles[recipientRelativePath].module, "marketing");
  assert.equal(upgradedManifest.scaffoldFiles[recipientRelativePath].status, "current");
  assert.equal(upgradedManifest.scaffoldFiles[organizationRelativePath].hash, await hashFile(organizationPath));
  assert.equal(upgradedManifest.scaffoldFiles[organizationRelativePath].status, "current");
});

for (const scope of [undefined, "core"]) test(`${scope ?? "full"} bw upgrade includes core migrations recorded outside the optional module map`, async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  manifest.migrationCursor.core = "20260731122000_core_realtime_activity.sql";
  await writeJson(manifestPath, manifest);

  const migrationsDir = path.join(targetDir, "supabase", "migrations");
  for (const name of await fs.readdir(migrationsDir)) {
    // A previous release has no SQL beyond its cursor. Leaving later files
    // while deleting an earlier one models an invalid recovery hole instead.
    if (name.includes("_core__") && name.split("_core__")[1] > manifest.migrationCursor.core) {
      await fs.rm(path.join(migrationsDir, name));
    }
  }

  const result = await upgradeBrightwebApp(scope, { targetDir }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch });
  assert.ok(result.migrationPlan.writes.some((entry: { moduleKey: string }) => entry.moduleKey === "core"));
  const updated = await readJson(manifestPath);
  assert.equal(updated.migrationCursor.core, "20261226105000_core_notification_count_cap.sql");
});

test("bw upgrade never refreshes an owned scaffold file", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const relativePath = "app/(shell)/crm/page.tsx";
  const starterPath = path.join(targetDir, relativePath);
  await scaffoldBrightwebApp("own", [relativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
  await fs.appendFile(starterPath, "\n// owned after acknowledgement\n");

  const result = await upgradeBrightwebApp("crm", { targetDir, refreshStarters: true }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch });
  assert.ok(!result.plan.starterFilesToRefresh.includes(relativePath));
  assert.match(await fs.readFile(starterPath, "utf8"), /owned after acknowledgement/);
});

type DoctorCheck = { id: string; status: string; message?: string };
function doctorChecks(result: Awaited<ReturnType<typeof doctorBrightwebApp>>): DoctorCheck[] {
  assert.ok("checks" in result, "expected doctor checks result");
  return result.checks as DoctorCheck[];
}

async function expectDoctorFault(seed: (targetDir: string) => Promise<void>, checkId: string) {
  const { root, targetDir } = await scaffold(["crm"]);
  try {
    await seed(targetDir);
    const result = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
    assert.equal(result.ok, false);
    assert.equal(doctorChecks(result).find((entry) => entry.id === checkId)?.status, "FAIL");
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}

test("bw doctor passes a fresh scaffold", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const result = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(result.ok, true);
  assert.equal(doctorChecks(result).find((entry) => entry.id === "runtime-singletons")?.status, "PASS");
  assert.equal(doctorChecks(result).find((entry) => entry.id === "migration-provenance-crm")?.status, "PASS");
});

test("bw doctor reads exact scoped-package integrity from a pnpm lockfile", () => {
  const lockfile = [
    "lockfileVersion: '9.0'",
    "",
    "packages:",
    "",
    "  '@brightweblabs/module-orgs@0.6.3':",
    "    resolution: {integrity: sha512-exact-registry-integrity}",
    "    peerDependencies:",
    "      react: ^19.0.0",
    "",
    "  react@19.2.4:",
    "    resolution: {integrity: sha512-react}",
  ].join("\n");
  assert.equal(
    lockfileIntegrityForPackage(lockfile, "@brightweblabs/module-orgs", "0.6.3"),
    "sha512-exact-registry-integrity",
  );
  assert.equal(lockfileIntegrityForPackage(lockfile, "@brightweblabs/module-orgs", "0.6.2"), null);
  const importerLockfile = [
    "lockfileVersion: '9.0'", "", "importers:", "", "  apps/portal-next:", "    dependencies:",
    "      '@brightweblabs/module-orgs':", "        specifier: ^0.6.3", "        version: 0.6.3(react@19.2.4)",
  ].join("\n");
  assert.deepEqual(lockfileImporterResolution(importerLockfile, "apps/portal-next", "@brightweblabs/module-orgs"), {
    specifier: "^0.6.3",
    version: "0.6.3(react@19.2.4)",
  });
  assert.deepEqual(lockfileImporterResolution(importerLockfile.replace("0.6.3(react@19.2.4)", "link:../../packages/module-orgs"), "apps/portal-next", "@brightweblabs/module-orgs"), {
    specifier: "^0.6.3",
    version: "link:../../packages/module-orgs",
  });
});

test("bw doctor rejects a generated migration whose content no longer matches the package source", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const migrations = await fs.readdir(path.join(targetDir, "supabase", "migrations"));
  const migration = migrations.find((fileName) => fileName.includes("_crm__20260316092000_crm_v1.sql"));
  assert.ok(migration);
  await fs.appendFile(path.join(targetDir, "supabase", "migrations", migration), "\n-- consumer drift\n");

  const result = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(result.ok, false);
  const check = doctorChecks(result).find((entry) => entry.id === "migration-provenance-crm");
  assert.equal(check?.status, "FAIL");
  assert.match(check?.message ?? "", /sha256/);

  const preview = await upgradeBrightwebApp("crm", { targetDir, dryRun: true }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch });
  assert.deepEqual(preview.migrationPlan.repairs, []);
  assert.equal(preview.migrationPlan.writes.some((entry: { targetFileName: string }) => entry.targetFileName === migration), false);
  assert.match(check?.message ?? "", /sha256/);
});

test("bw doctor rejects an unrecorded non-destructive migration deferral", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  manifest.migrationCursor.crm = "20260731130200_crm_collection_indexes.sql";
  await writeJson(manifestPath, manifest);
  const result = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(result.ok, false);
  const check = doctorChecks(result).find((entry) => entry.id === "migration-provenance-crm");
  assert.equal(check?.status, "FAIL");
  assert.match(check?.message ?? "", /cursor .* is stale/);
});

test("bw doctor warns when x-vercel-id reports a deployed function outside the mapped Supabase region", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.appendFile(path.join(targetDir, ".env.local"), "SUPABASE_PROJECT_REGION=eu-west-3\n");
  await writeJson(path.join(targetDir, "vercel.json"), {
    $schema: "https://openapi.vercel.sh/vercel.json",
    regions: ["cdg1"],
  });

  const result = await doctorBrightwebApp(
    {
      targetDir,
      deploymentUrl: "https://portal.example",
    },
    {
      workspaceRoot: REPO_ROOT,
      async fetchImpl(url: string, init: { method: string }) {
        assert.equal(url, "https://portal.example/api/cron/keepalive");
        assert.equal(init.method, "GET");
        return {
          headers: {
            get(name: string) {
              return name === "x-vercel-id" ? "cdg1::iad1::request-123" : null;
            },
          },
        };
      },
    },
  );

  assert.equal(result.ok, true);
  assert.equal(
    doctorChecks(result).find((entry) => entry.id === "function-region-config")?.status,
    "PASS",
  );
  const deployed = doctorChecks(result).find((entry) => entry.id === "function-region-deployed");
  assert.equal(deployed?.status, "WARN");
  assert.match(deployed?.message || "", /iad1 does not match cdg1 for Supabase eu-west-3/);
});

test("bw doctor fails when the app store resolves duplicate runtimes", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const version of ["19.0.0", "19.2.4"]) {
    const packageDir = path.join(
      targetDir,
      "node_modules",
      ".pnpm",
      `react@${version}`,
      "node_modules",
      "react",
    );
    await fs.mkdir(packageDir, { recursive: true });
    await writeJson(path.join(packageDir, "package.json"), { name: "react", version });
  }
  const result = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(result.ok, false);
  assert.equal(doctorChecks(result).find((entry) => entry.id === "runtime-singletons")?.status, "FAIL");
  assert.match(
    doctorChecks(result).find((entry) => entry.id === "runtime-singletons")?.message || "",
    /react: 19\.0\.0, 19\.2\.4/,
  );
});

test("bw doctor fails when a module dependency is removed", () => expectDoctorFault(async (targetDir) => {
  const filePath = path.join(targetDir, "package.json");
  const value = await readJson(filePath);
  delete value.dependencies["@brightweblabs/module-crm"];
  await writeJson(filePath, value);
}, "packages"));

test("bw doctor fails when an enabled flag is flipped", () => expectDoctorFault(async (targetDir) => {
  const filePath = path.join(targetDir, "config", "modules.ts");
  const content = await fs.readFile(filePath, "utf8");
  await fs.writeFile(filePath, content.replace(/(key: "crm",[\s\S]*?enabled:) true/, "$1 false"));
}, "exposure"));

test("bw doctor fails when a migration file is deleted", () => expectDoctorFault(async (targetDir) => {
  const migrationsDir = path.join(targetDir, "supabase", "migrations");
  const name = (await fs.readdir(migrationsDir)).find((entry) => entry.includes("_crm__20260316092000_crm_v1.sql"));
  assert.ok(name);
  await fs.rm(path.join(migrationsDir, name));
}, "migrations"));

test("bw doctor warns on undecided scaffold drift and fails it only in strict mode", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.appendFile(path.join(targetDir, "app", "(shell)", "crm", "page.tsx"), "\n// drift\n");
  const advisory = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(advisory.ok, true);
  assert.equal(doctorChecks(advisory).find((entry) => entry.id === "scaffold")?.status, "WARN");
  const strict = await doctorBrightwebApp({ targetDir, strict: true }, { workspaceRoot: REPO_ROOT });
  assert.equal(strict.ok, false);
});

test("bw doctor flags preserved owned files against a newer template and clears after review", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const relativePath = "app/(shell)/layout.tsx";
  const appPath = path.join(targetDir, relativePath);
  const canonicalContent = await fs.readFile(appPath, "utf8");
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  // Simulate an upgrade preserving an owned shell at its old template baseline.
  await fs.writeFile(appPath, "// previous shell template\n");
  manifest.scaffoldFiles[relativePath] = {
    ...manifest.scaffoldFiles[relativePath],
    intent: "owned",
    status: "current",
    hash: await hashFile(appPath),
  };
  await writeJson(manifestPath, manifest);
  const before = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  const warning = doctorChecks(before).find((entry) => entry.id === "scaffold-owned-template-updates");
  assert.equal(warning?.status, "WARN");
  assert.ok(warning?.message?.includes(relativePath));
  assert.match(warning?.message || "", /NOT VERIFIED.*bw diff/);
  assert.equal(doctorChecks(before).find((entry) => entry.id === "scaffold")?.status, "WARN");

  // Exact reconciliation needs no bookkeeping to clear the compatibility warning.
  await fs.writeFile(appPath, canonicalContent);
  const exact = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(doctorChecks(exact).some((entry) => entry.id === "scaffold-owned-template-updates"), false);

  // Reviewed customizations can retain ownership with the current template baseline.
  await fs.appendFile(appPath, "\n// reviewed app customization\n");
  const reviewedContent = await fs.readFile(appPath, "utf8");
  await scaffoldBrightwebApp("manage", [relativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
  await scaffoldBrightwebApp("own", [relativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
  const reviewed = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(doctorChecks(reviewed).some((entry) => entry.id === "scaffold-owned-template-updates"), false);
  assert.equal(await fs.readFile(appPath, "utf8"), reviewedContent);
});

test("bw doctor explicitly distinguishes local migration checks from live permission verification", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const result = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(doctorChecks(result).find((entry) => entry.id === "migrations")?.status, "PASS");
  const databaseCheck = doctorChecks(result).find((entry) => entry.id === "db-objects");
  assert.equal(databaseCheck?.status, "WARN");
  assert.match(databaseCheck?.message || "", /NOT VERIFIED: live database objects, applied migrations, and authenticated row-level permissions/);
  assert.match(databaseCheck?.message || "", /does not establish deployed behavior/);
});

test("bw scaffold own and skip acknowledge divergence, while reality mismatches fail doctor", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const ownedRelativePath = "app/(shell)/crm/page.tsx";
  const skippedRelativePath = "app/(shell)/crm/layout.tsx";
  const ownedPath = path.join(targetDir, ownedRelativePath);
  const skippedPath = path.join(targetDir, skippedRelativePath);
  const skippedContent = await fs.readFile(skippedPath, "utf8");
  await fs.appendFile(ownedPath, "\n// intentional fork\n");
  await fs.rm(skippedPath);

  const before = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(doctorChecks(before).find((entry) => entry.id === "scaffold")?.status, "WARN");
  await scaffoldBrightwebApp("own", [ownedRelativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
  await scaffoldBrightwebApp("skip", [skippedRelativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
  const acknowledged = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(acknowledged.ok, true);
  assert.equal(doctorChecks(acknowledged).find((entry) => entry.id === "scaffold")?.status, "PASS");
  assert.equal(doctorChecks(acknowledged).find((entry) => entry.id === "scaffold-owned")?.status, "INFO");
  assert.equal(doctorChecks(acknowledged).find((entry) => entry.id === "scaffold-skipped")?.status, "INFO");
  assert.match(doctorChecks(acknowledged).find((entry) => entry.id === "scaffold")?.message || "", /1 owned, 1 skipped/);

  await fs.rm(ownedPath);
  const missingOwned = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(missingOwned.ok, false);
  assert.equal(doctorChecks(missingOwned).find((entry) => entry.id === "scaffold-intent-mismatch")?.status, "FAIL");

  await fs.writeFile(skippedPath, skippedContent);
  const existingSkipped = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(existingSkipped.ok, false);
  assert.match(doctorChecks(existingSkipped).find((entry) => entry.id === "scaffold-intent-mismatch")?.message || "", /skipped, current/);
});

test("bw scaffold list and manage expose and reset per-file intent", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const relativePath = "app/(shell)/crm/page.tsx";
  const missingRelativePath = "app/(shell)/crm/layout.tsx";
  const missingPath = path.join(targetDir, missingRelativePath);
  const missingContent = await fs.readFile(missingPath, "utf8");
  await fs.appendFile(path.join(targetDir, relativePath), "\n// fork\n");
  await scaffoldBrightwebApp("own", [relativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
  await fs.rm(missingPath);
  await scaffoldBrightwebApp("skip", [missingRelativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
  const listed = await scaffoldBrightwebApp("list", [], { targetDir }, { workspaceRoot: REPO_ROOT });
  assert.deepEqual(listed.entries!.find((entry: { relativePath: string }) => entry.relativePath === relativePath), {
    relativePath,
    module: "crm",
    status: "drifted",
    intent: "owned",
  });
  await runBwCli(["scaffold", "list", "--target-dir", targetDir], { workspaceRoot: REPO_ROOT });
  const managed = await scaffoldBrightwebApp("manage", [relativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(managed.changes![0].intent, "managed");
  assert.equal(managed.changes![0].status, "drifted");
  const manifest = await readJson(path.join(targetDir, ".brightweb", "app-manifest.json"));
  assert.equal(manifest.scaffoldFiles[relativePath].intent, undefined);
  const managedMissing = await scaffoldBrightwebApp("manage", [missingRelativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(managedMissing.changes![0].status, "missing");
  assert.equal(managedMissing.manifest.scaffoldFiles[missingRelativePath].intent, undefined);
  await fs.writeFile(missingPath, missingContent);
  const managedCurrent = await scaffoldBrightwebApp("manage", [missingRelativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(managedCurrent.changes![0].status, "current");
  await assert.rejects(() => scaffoldBrightwebApp("skip", [relativePath], { targetDir }, { workspaceRoot: REPO_ROOT }), /Cannot skip existing/);
  await fs.rm(path.join(targetDir, relativePath));
  await assert.rejects(() => scaffoldBrightwebApp("own", [relativePath], { targetDir }, { workspaceRoot: REPO_ROOT }), /Cannot own missing/);
});

test("bw doctor --report stamps lastDoctor", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await doctorBrightwebApp({ targetDir, report: true }, { workspaceRoot: REPO_ROOT });
  const manifest = await readJson(path.join(targetDir, ".brightweb", "app-manifest.json"));
  assert.equal(manifest.lastDoctor.ok, true);
  assert.ok(Date.parse(manifest.lastDoctor.at));
});

test("bw adopt dry-runs without writes, then records baseline cursors and honest drift", async (t) => {
  const { root, targetDir } = await legacyFixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const migrationsBefore = await migrationSnapshot(targetDir);
  const preview = await adoptBrightwebApp({ targetDir, dryRun: true, ownedSurface: ["shell"] }, { workspaceRoot: REPO_ROOT, now: "2026-07-20T10:00:00.000Z" });
  await assert.rejects(() => fs.access(path.join(targetDir, ".brightweb", "app-manifest.json")));
  assert.deepEqual(await migrationSnapshot(targetDir), migrationsBefore);
  const previewManifest = preview.manifest as any;
  assert.equal(previewManifest.migrationCursor.crm, "20260316092000_crm_v1.sql");
  assert.equal(previewManifest.adoptionNotes.cursorStrategies.crm, "baseline-header");
  assert.equal(previewManifest.scaffoldFiles["app/(shell)/crm/page.tsx"].status, "drifted");
  assert.deepEqual(previewManifest.ownedSurfaces, ["shell"]);
  assert.ok(preview.warnings!.some((warning: string) => warning.includes("Later package migrations are UNAPPLIED")));

  const result = await adoptBrightwebApp({ targetDir, ownedSurface: ["shell"] }, { workspaceRoot: REPO_ROOT, now: "2026-07-20T10:00:00.000Z" });
  assert.deepEqual(validateAppManifest(result.manifest), []);
  assert.deepEqual(await migrationSnapshot(targetDir), migrationsBefore);
});

test("bw adopt cursor override wins and existing manifests require --force", async (t) => {
  const { root, targetDir } = await legacyFixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const result = await adoptBrightwebApp({ targetDir, cursor: ["crm=20260421201523_portal_read_indexes.sql"] }, { workspaceRoot: REPO_ROOT });
  const adoptedManifest = result.manifest as any;
  assert.equal(adoptedManifest.migrationCursor.crm, "20260421201523_portal_read_indexes.sql");
  assert.equal(adoptedManifest.adoptionNotes.cursorStrategies.crm, "override");
  await assert.rejects(() => adoptBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT }), /Refusing to overwrite/);
});

test("bw adopt records repeatable own and skip scaffold intent", async (t) => {
  const { root, targetDir } = await legacyFixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const missingPath = "app/(shell)/crm/layout.tsx";
  await fs.rm(path.join(targetDir, missingPath));
  await runBwCli([
    "adopt",
    "--target-dir", targetDir,
    "--own", "app/(shell)/crm/page.tsx",
    "--skip", missingPath,
  ], { workspaceRoot: REPO_ROOT });
  const manifest = await readJson(path.join(targetDir, ".brightweb", "app-manifest.json"));
  assert.equal(manifest.scaffoldFiles["app/(shell)/crm/page.tsx"].intent, "owned");
  assert.equal(manifest.scaffoldFiles[missingPath].intent, "skipped");
});

test("bw diff prints a real unified diff and identifies a clean file", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const clean = await diffBrightwebScaffold("app/api/crm/contacts/route.ts", { targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(clean.identical, true);
  await fs.appendFile(path.join(targetDir, "app", "(shell)", "crm", "page.tsx"), "\n// app-owned change\n");
  const changed = await diffBrightwebScaffold("app/(shell)/crm/page.tsx", { targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(changed.identical, false);
  assert.match(changed.diff, /^--- a\/template\//);
  assert.match(changed.diff, /^\+\/\/ app-owned change$/m);
  const listed = await diffBrightwebScaffold(undefined, { targetDir, list: true }, { workspaceRoot: REPO_ROOT });
  assert.ok(listed.drift!.drifted.includes("app/(shell)/crm/page.tsx"));
});

test("bw remove refuses a required module and preserves migrations", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const migrationsBefore = await migrationSnapshot(targetDir);
  await assert.rejects(() => removeBrightwebModule("orgs", { targetDir, yes: true }, { workspaceRoot: REPO_ROOT }), /crm require.* it/);
  assert.deepEqual(await migrationSnapshot(targetDir), migrationsBefore);
});

test("bw remove deletes clean scaffold files, leaves drifted files, and never touches migrations", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const driftedPath = path.join(targetDir, "app", "(shell)", "crm", "page.tsx");
  const cleanPath = path.join(targetDir, "app", "api", "crm", "contacts", "route.ts");
  await fs.writeFile(driftedPath, "export default function ClientPage() { return null; }\n// keep me\n");
  const migrationsBefore = await migrationSnapshot(targetDir);
  const preview = await removeBrightwebModule("crm", { targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(preview.dryRun, true);
  await fs.access(cleanPath);
  await removeBrightwebModule("crm", { targetDir, yes: true }, { workspaceRoot: REPO_ROOT });
  await fs.access(driftedPath);
  await assert.rejects(() => fs.access(cleanPath));
  const packageJson = await readJson(path.join(targetDir, "package.json"));
  const manifest = await readJson(path.join(targetDir, ".brightweb", "app-manifest.json"));
  assert.equal(packageJson.dependencies["@brightweblabs/module-crm"], undefined);
  assert.equal(manifest.modules.crm, undefined);
  assert.equal(manifest.scaffoldFiles["app/(shell)/crm/page.tsx"].module, "crm");
  assert.equal(manifest.scaffoldFiles["app/api/crm/contacts/route.ts"], undefined);
  assert.doesNotMatch(
    await fs.readFile(path.join(targetDir, "config", "module-toolbar-controls.tsx"), "utf8"),
    /CrmToolbarControls/,
  );
  assert.deepEqual(await migrationSnapshot(targetDir), migrationsBefore);
  const doctor = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(doctor.ok, true);
  assert.equal(doctorChecks(doctor).find((entry) => entry.id === "scaffold")?.status, "WARN");
  await addBrightwebModule("crm", { targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(await fs.readFile(driftedPath, "utf8"), "export default function ClientPage() { return null; }\n// keep me\n");
  await fs.access(cleanPath);
});

test("bw doctor fails a null migration cursor unless adoption allows it", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const manifestPath = path.join(targetDir, ".brightweb", "app-manifest.json");
  const manifest = await readJson(manifestPath);
  manifest.migrationCursor.crm = null;
  await writeJson(manifestPath, manifest);
  const failed = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.equal(failed.ok, false);
  assert.match(doctorChecks(failed).find((entry) => entry.id === "migrations")?.message ?? "", /crm: migration cursor is null/);
  manifest.adoptionNotes = { allowUncursored: true };
  await writeJson(manifestPath, manifest);
  const allowed = await doctorBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT });
  assert.notEqual(doctorChecks(allowed).find((entry) => entry.id === "migration-cursor-crm")?.status, "FAIL");
  await assert.rejects(() => upgradeBrightwebApp("crm", { targetDir }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch }), /Migration upgrade blocked.*null migration cursor/);
});

test("app-owned nav modules have a sanctioned home outside the managed shell config", async (t) => {
  // config/shell.ts is regenerated by `create-bw-app update`, and
  // applyShellRegistrationOverrides can only transform registrations that
  // already exist — so an app-owned surface had nowhere to live except a file
  // the CLI would overwrite. shell.overrides.ts now carries them.
  const { root, targetDir } = await scaffold(["projects"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const overrides = await fs.readFile(path.join(targetDir, "config", "shell.overrides.ts"), "utf8");
  assert.match(overrides, /export const additionalShellModules: ShellModuleRegistration<ShellContextualAction>\[\] = \[\]/);

  const shellConfig = await fs.readFile(path.join(targetDir, "config", "shell.ts"), "utf8");
  assert.match(shellConfig, /import \{ additionalShellModules, shellRegistrationOverrides \} from "\.\/shell\.overrides"/);
  assert.match(shellConfig, /registrations\.push\(\.\.\.additionalShellModules\)/);
});

test("enabling projects mounts the client account surfaces", async (t) => {
  // The client lens shipped in module-projects but the template never mounted
  // it, so every scaffolded app silently lacked /account/projetos.
  const { root, targetDir } = await scaffold(["projects"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const accountPage = await fs.readFile(path.join(targetDir, "app", "(shell)", "account", "page.tsx"), "utf8");
  assert.match(accountPage, /return <ClientAccountPage \/>/);

  for (const relativePath of [
    ["app", "(shell)", "account", "projetos", "page.tsx"],
    ["app", "(shell)", "account", "projetos", "loading.tsx"],
    ["app", "(shell)", "account", "projetos", "[projectId]", "page.tsx"],
    ["app", "(shell)", "account", "projetos", "[projectId]", "loading.tsx"],
  ]) {
    await fs.access(path.join(targetDir, ...relativePath));
  }
});

test("every scaffold ships the keepalive route so free-tier projects do not idle-pause", async (t) => {
  const { root, targetDir } = await scaffold([]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const route = await fs.readFile(path.join(targetDir, "app", "api", "cron", "keepalive", "route.ts"), "utf8");
  assert.match(route, /handleKeepaliveGetRequest as GET/);

  const envConfig = await fs.readFile(path.join(targetDir, "config", "env.ts"), "utf8");
  assert.match(envConfig, /SUPABASE_KEEPALIVE_SECRET/);
});

test("rebranding survives update because brand marks live outside the managed shell config", async (t) => {
  // config/shell.ts is regenerated by `create-bw-app update`, so logo paths
  // hardcoded there were reverted to scaffold defaults on every update.
  // config/brand.ts is written once and never regenerated.
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const brand = await fs.readFile(path.join(targetDir, "config", "brand.ts"), "utf8");
  assert.match(brand, /export const starterShellBrand: StarterShellBrand = \{/);
  assert.match(brand, /collapsedLogo: \{ src: "\/brand\/logo-mark\.svg"/);

  const shellConfig = await fs.readFile(path.join(targetDir, "config", "shell.ts"), "utf8");
  assert.match(shellConfig, /brand: starterShellBrand,/);
  assert.doesNotMatch(shellConfig, /logo-mark\.svg/);
  assert.doesNotMatch(shellConfig, /logo-light\.svg/);
  assert.doesNotMatch(shellConfig, /logo-dark\.svg/);
});

for (const addedModule of ["projects", "crm"]) {
  test(`bw add ${addedModule} preserves customized scaffold baselines before removal`, async (t) => {
    const { root, targetDir } = await scaffold(["crm"]);
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const relativePath = "app/(shell)/crm/page.tsx";
    const filePath = path.join(targetDir, relativePath);
    await fs.writeFile(filePath, "export default function ClientPage() { return null; }\n// app customization\n");
    const customized = await fs.readFile(filePath, "utf8");
    const manifestPath = path.join(targetDir, ".brightweb/app-manifest.json");
    const before = await readJson(manifestPath);
    await addBrightwebModule(addedModule, { targetDir }, { workspaceRoot: REPO_ROOT });
    const after = await readJson(manifestPath);
    assert.deepEqual(after.scaffoldFiles[relativePath], before.scaffoldFiles[relativePath]);
    if (addedModule === "crm") assert.deepEqual(after, before);
    await removeBrightwebModule("crm", { targetDir, yes: true }, { workspaceRoot: REPO_ROOT });
    assert.equal(await fs.readFile(filePath, "utf8"), customized);
    await assert.rejects(fs.access(path.join(targetDir, "app/api/crm/contacts/route.ts")));
  });
}

test("bw manage retains canonical baseline and historical recorded drift survives removal", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const relativePath = "app/(shell)/crm/page.tsx";
  const filePath = path.join(targetDir, relativePath);
  const manifestPath = path.join(targetDir, ".brightweb/app-manifest.json");
  const original = await readJson(manifestPath);
  await fs.writeFile(filePath, "export default function ClientPage() { return null; }\n// owned customization\n");
  await scaffoldBrightwebApp("own", [relativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
  await scaffoldBrightwebApp("manage", [relativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
  const managed = await readJson(manifestPath);
  assert.equal(managed.scaffoldFiles[relativePath].hash, original.scaffoldFiles[relativePath].hash);
  assert.equal(managed.scaffoldFiles[relativePath].status, "drifted");
  // Historical manage recorded customized bytes as baseline but retained this marker.
  managed.scaffoldFiles[relativePath].hash = await hashFile(filePath);
  await writeJson(manifestPath, managed);
  const customized = await fs.readFile(filePath, "utf8");
  const upgrade = await upgradeBrightwebApp("crm", { targetDir, refreshStarters: true }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch });
  assert.ok(upgrade.drifted.includes(relativePath));
  assert.equal(await fs.readFile(filePath, "utf8"), customized);
  await removeBrightwebModule("crm", { targetDir, yes: true }, { workspaceRoot: REPO_ROOT });
  assert.equal(await fs.readFile(filePath, "utf8"), customized);
});

for (const intent of ["owned", "skipped", "drifted"]) {
  for (const refreshStarters of [false, true]) {
    test(`bw upgrade applies while preserving ${intent} tracked config route (refresh=${refreshStarters})`, async (t) => {
      const { root, targetDir } = await scaffold(["crm"]);
      t.after(() => fs.rm(root, { recursive: true, force: true }));
      const relativePath = "app/api/organizations/route.ts";
      const filePath = path.join(targetDir, relativePath);
      if (intent === "skipped") {
        await fs.rm(filePath);
        await scaffoldBrightwebApp("skip", [relativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
      } else {
        await fs.appendFile(filePath, "\n// app organization adapter\n");
        if (intent === "owned") await scaffoldBrightwebApp("own", [relativePath], { targetDir }, { workspaceRoot: REPO_ROOT });
      }
      const before = await readJson(path.join(targetDir, ".brightweb/app-manifest.json"));
      const bytes = intent === "skipped" ? null : await fs.readFile(filePath, "utf8");
      if (intent !== "drifted") {
        await updateBrightwebApp({ targetDir, refreshStarters }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch });
        if (bytes === null) await assert.rejects(fs.access(filePath));
        else assert.equal(await fs.readFile(filePath, "utf8"), bytes);
      }
      const result = await upgradeBrightwebApp("crm", { targetDir, refreshStarters }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch });
      assert.equal(result.plan.fileWrites.some((entry: { relativePath: string }) => entry.relativePath === relativePath), false);
      if (bytes === null) await assert.rejects(fs.access(filePath));
      else assert.equal(await fs.readFile(filePath, "utf8"), bytes);
      const after = await readJson(path.join(targetDir, ".brightweb/app-manifest.json"));
      assert.deepEqual(after.scaffoldFiles[relativePath], before.scaffoldFiles[relativePath]);
    });
  }
}

test("module topology changes update clean adapters while add/remove preserve owned and skipped adapters", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const owned = "app/api/organizations/route.ts";
  const skipped = "app/api/organizations/[id]/route.ts";
  const original = await fs.readFile(path.join(targetDir, owned), "utf8");
  await fs.appendFile(path.join(targetDir, owned), "\n// local adapter\n");
  const custom = await fs.readFile(path.join(targetDir, owned), "utf8");
  await scaffoldBrightwebApp("own", [owned], { targetDir }, { workspaceRoot: REPO_ROOT });
  await fs.rm(path.join(targetDir, skipped));
  await scaffoldBrightwebApp("skip", [skipped], { targetDir }, { workspaceRoot: REPO_ROOT });
  const before = await readJson(path.join(targetDir, ".brightweb/app-manifest.json"));
  await addBrightwebModule("projects", { targetDir }, { workspaceRoot: REPO_ROOT });
  await removeBrightwebModule("projects", { targetDir, yes: true }, { workspaceRoot: REPO_ROOT });
  assert.equal(await fs.readFile(path.join(targetDir, owned), "utf8"), custom);
  await assert.rejects(fs.access(path.join(targetDir, skipped)));
  const after = await readJson(path.join(targetDir, ".brightweb/app-manifest.json"));
  assert.deepEqual(after.scaffoldFiles[owned], before.scaffoldFiles[owned]);
  assert.deepEqual(after.scaffoldFiles[skipped], before.scaffoldFiles[skipped]);
  await fs.writeFile(path.join(targetDir, owned), original);
  await scaffoldBrightwebApp("manage", [owned], { targetDir }, { workspaceRoot: REPO_ROOT });
  // Canonical managed adapters remain eligible for ordinary upgrade writes.
  const result = await upgradeBrightwebApp("crm", { targetDir }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch });
  assert.equal(result.drifted.includes(owned), false);
  assert.equal(await fs.readFile(path.join(targetDir, owned), "utf8"), original);
});

for (const collisionPath of ["app/(shell)/projetos/page.tsx", "app/(shell)/projetos", "app/api/organizations/route.ts"]) {
test(`bw add refuses overlay collision at ${collisionPath} before changing any app files`, async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const relativePath = collisionPath;
  const filePath = path.join(targetDir, relativePath);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, "// existing app-owned projects page\n");
  async function snapshot(directory: string): Promise<Record<string, string>> {
    const result: Record<string, string> = {};
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        for (const [key, value] of Object.entries(await snapshot(fullPath))) result[`${entry.name}/${key}`] = value;
      } else result[entry.name] = await hashFile(fullPath);
    }
    return result;
  }
  const manifestPath = path.join(targetDir, ".brightweb/app-manifest.json");
  const manifest = await readJson(manifestPath);
  delete manifest.scaffoldFiles[relativePath];
  await writeJson(manifestPath, manifest);
  const before = await snapshot(targetDir);
  if (relativePath === "app/api/organizations/route.ts") {
    await assert.rejects(upgradeBrightwebApp("crm", { targetDir }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch }), /Untracked app file conflicts/);
    assert.deepEqual(await snapshot(targetDir), before);
    await assert.rejects(updateBrightwebApp({ targetDir }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch }), /Untracked app file conflicts/);
    assert.deepEqual(await snapshot(targetDir), before);
  }
  await assert.rejects(addBrightwebModule("projects", { targetDir }, { workspaceRoot: REPO_ROOT }), /Cannot add projects:.*projetos|Untracked app file conflicts/);
  assert.deepEqual(await snapshot(targetDir), before);
});
}

test("lifecycle commands preserve the supported brand, theme and shell customization files", async (t) => {
  const { root, targetDir } = await scaffold(["crm"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const files = {
    "config/shell.overrides.ts": `${await fs.readFile(path.join(targetDir, "config/shell.overrides.ts"), "utf8")}\nshellRegistrationOverrides.crm = (registration) => ({ ...registration, navItems: registration.navItems?.map((item) => ({ ...item, label: "Client CRM" })) });\n`,
    "app/theme.css": `${await fs.readFile(path.join(targetDir, "app/theme.css"), "utf8")}\n:root { --brand-local: #123456; }\n`,
    "config/brand.ts": `${await fs.readFile(path.join(targetDir, "config/brand.ts"), "utf8")}\nstarterBrandConfig.companyName = "Client brand";\nstarterShellBrand.ariaLabel = "Client brand home";\n`,
    "public/brand/logo-mark.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" /></svg>\n',
  };
  for (const [relativePath, content] of Object.entries(files)) await fs.writeFile(path.join(targetDir, relativePath), content);
  await addBrightwebModule("projects", { targetDir }, { workspaceRoot: REPO_ROOT });
  await updateBrightwebApp({ targetDir, refreshStarters: true }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch });
  await upgradeBrightwebApp("crm", { targetDir, refreshStarters: true }, { workspaceRoot: REPO_ROOT, fetchImpl: mockNpmFetch });
  await removeBrightwebModule("projects", { targetDir, yes: true }, { workspaceRoot: REPO_ROOT });
  for (const [relativePath, content] of Object.entries(files)) assert.equal(await fs.readFile(path.join(targetDir, relativePath), "utf8"), content);
});

test("bw remove refuses to overwrite retained untracked organization adapters", async (t) => {
  const { root, targetDir } = await scaffold(["crm", "projects"]);
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const relativePath = "app/api/organizations/route.ts";
  const manifestPath = path.join(targetDir, ".brightweb/app-manifest.json");
  const manifest = await readJson(manifestPath);
  delete manifest.scaffoldFiles[relativePath];
  await writeJson(manifestPath, manifest);
  await fs.appendFile(path.join(targetDir, relativePath), "\n// local organization mount\n");
  const guardedPaths = ["package.json", ".brightweb/app-manifest.json", relativePath, "app/(shell)/projetos/page.tsx", "app/globals.css"];
  const before = await Promise.all(guardedPaths.map((file) => fs.readFile(path.join(targetDir, file), "utf8")));
  await assert.rejects(removeBrightwebModule("projects", { targetDir, yes: true }, { workspaceRoot: REPO_ROOT }), /Untracked app file conflicts/);
  assert.deepEqual(await Promise.all(guardedPaths.map((file) => fs.readFile(path.join(targetDir, file), "utf8"))), before);
});
