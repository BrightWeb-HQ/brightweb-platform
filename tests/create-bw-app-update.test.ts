import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runCreateBwAppCli } from "../packages/create-bw-app/src/cli.mjs";
import {
  createBrightwebClientApp,
  createNextConfig,
  createPlatformModulesConfigFile,
} from "../packages/create-bw-app/src/generator.mjs";
import { buildBrightwebAppUpdatePlan, updateBrightwebApp } from "../packages/create-bw-app/src/update.mjs";

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const BRIGHTWEB_PACKAGES = [
  "@brightweblabs/app-shell",
  "@brightweblabs/core-auth",
  "@brightweblabs/infra",
  "@brightweblabs/module-admin",
  "@brightweblabs/module-crm",
  "@brightweblabs/module-marketing",
  "@brightweblabs/module-orgs",
  "@brightweblabs/module-projects",
  "@brightweblabs/theme",
  "@brightweblabs/ui",
];

async function releaseVersion(packageName: string) {
  const release = JSON.parse(await fs.readFile(path.join(REPO_ROOT, "brightweb-release.json"), "utf8"));
  return release.packages[packageName];
}

async function makeTempDir(prefix: string) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function scaffoldPlatformApp(options: {
  modules?: string[];
  workspaceRoot?: string;
}) {
  const tempRoot = await makeTempDir("create-bw-app-update-");
  const targetDir = path.join(tempRoot, "app");
  const modules = options.modules ?? [];

  await createBrightwebClientApp(
    {
      name: "sample-platform",
      template: "platform",
      modules: modules.join(","),
      install: false,
      yes: true,
    },
    {
      targetDir,
      dependencyMode: "published",
      workspaceRoot: options.workspaceRoot,
      banner: "test",
    },
  );

  return { tempRoot, targetDir };
}

async function scaffoldSiteApp() {
  const tempRoot = await makeTempDir("create-bw-app-site-");
  const targetDir = path.join(tempRoot, "site");

  await createBrightwebClientApp(
    {
      name: "sample-site",
      template: "site",
      install: false,
      yes: true,
    },
    {
      targetDir,
      dependencyMode: "published",
      banner: "test",
    },
  );

  return { tempRoot, targetDir };
}

async function readJson(filePath: string) {
  return JSON.parse(await fs.readFile(filePath, "utf8"));
}

async function readWorkspacePackageVersion(packageName: string) {
  const folderName = packageName.replace("@brightweblabs/", "");
  const manifest = await readJson(path.join(REPO_ROOT, "packages", folderName, "package.json"));
  return `^${manifest.version}`;
}

async function createMockNpmFetch(options: {
  versions?: Record<string, string>;
  failingPackages?: string[];
} = {}) {
  const versionMap: Record<string, string> = {};

  for (const packageName of BRIGHTWEB_PACKAGES) {
    versionMap[packageName] = (await readWorkspacePackageVersion(packageName)).slice(1);
  }

  Object.assign(versionMap, options.versions || {});
  const failingPackages = new Set(options.failingPackages || []);

  return async (url: string) => {
    const packageName = decodeURIComponent(url.split("/").slice(-2, -1)[0] || "");
    if (failingPackages.has(packageName)) {
      return {
        ok: false,
        status: 503,
        async json() {
          return {};
        },
      };
    }

    const version = versionMap[packageName];
    if (!version) {
      return {
        ok: false,
        status: 404,
        async json() {
          return {};
        },
      };
    }

    return {
      ok: true,
      status: 200,
      async json() {
        return { version };
      },
    };
  };
}

async function updateBrightwebDependencyVersion(targetDir: string, packageName: string, version: string) {
  const packageJsonPath = path.join(targetDir, "package.json");
  const manifest = await readJson(packageJsonPath);

  if (manifest.dependencies?.[packageName]) {
    manifest.dependencies[packageName] = version;
  } else if (manifest.devDependencies?.[packageName]) {
    manifest.devDependencies[packageName] = version;
  } else {
    throw new Error(`Package not installed: ${packageName}`);
  }

  await fs.writeFile(packageJsonPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

async function setAllBrightwebDependenciesToWorkspace(targetDir: string) {
  const packageJsonPath = path.join(targetDir, "package.json");
  const manifest = await readJson(packageJsonPath);

  for (const section of ["dependencies", "devDependencies"] as const) {
    for (const packageName of Object.keys(manifest[section] || {})) {
      if (packageName.startsWith("@brightweblabs/")) {
        manifest[section][packageName] = "workspace:*";
      }
    }
  }

  await fs.writeFile(packageJsonPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

test("detects a published platform app with installed crm module", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const plan = await buildBrightwebAppUpdatePlan(
    { targetDir },
    {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
    },
  );

  assert.equal(plan.template, "platform");
  assert.equal(plan.dependencyMode, "published");
  assert.deepEqual(plan.installedModules, ["crm"]);
  assert.equal(plan.packageUpdates.length, 0);
});

test("updates legacy CRM apps with the required organizations package", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const packageJsonPath = path.join(targetDir, "package.json");
  const manifest = await readJson(packageJsonPath);
  delete manifest.dependencies["@brightweblabs/module-orgs"];
  await fs.writeFile(packageJsonPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  const plan = await buildBrightwebAppUpdatePlan(
    { targetDir },
    {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
    },
  );

  const orgsUpdate = plan.packageUpdates.find((entry) => entry.packageName === "@brightweblabs/module-orgs");
  const orgsVersion = await releaseVersion("@brightweblabs/module-orgs");
  assert.equal(orgsUpdate?.from, null);
  assert.equal(orgsUpdate?.to, `^${orgsVersion}`);
  assert.match(plan.fileWrites.find((entry) => entry.relativePath === "package.json")?.content ?? "", new RegExp(`"@brightweblabs/module-orgs": "\\^${orgsVersion.replaceAll(".", "\\.")}"`));
});

test("published platform scaffolds pin current brightweb package versions", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm", "projects"],
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const manifest = await readJson(path.join(targetDir, "package.json"));

  for (const packageName of [
    "@brightweblabs/app-shell",
    "@brightweblabs/core-auth",
    "@brightweblabs/infra",
    "@brightweblabs/module-crm",
    "@brightweblabs/module-orgs",
    "@brightweblabs/module-projects",
    "@brightweblabs/theme",
    "@brightweblabs/ui",
  ]) {
    assert.equal(
      manifest.dependencies[packageName],
      await readWorkspacePackageVersion(packageName),
      `expected ${packageName} to stay aligned with the current published workspace version`,
    );
  }

  assert.equal(manifest.dependencies.next, "^16.0.0");
  assert.equal(manifest.dependencies.react, "^19.0.0");
  assert.equal(manifest.dependencies["react-dom"], "^19.0.0");
});

test("CRM scaffolds expose package-owned contact write handlers", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({ modules: ["crm"] });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const route = await fs.readFile(
    path.join(targetDir, "app", "api", "crm", "contacts", "route.ts"),
    "utf8",
  );

  assert.match(route, /export \{ handleCrmContactsPostRequest as POST \} from "@brightweblabs\/module-crm"/);
  assert.match(route, /export \{ handleCrmContactsPatchRequest as PATCH \} from "@brightweblabs\/module-crm"/);
});

test("published platform scaffolds resolved supabase migrations for the selected modules", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const registry = await readJson(path.join(targetDir, "supabase", "module-registry.json"));
  const stack = await readJson(path.join(targetDir, "supabase", "clients", "sample-platform", "stack.json"));

  assert.deepEqual(Object.keys(registry.modules), ["core", "admin", "orgs", "crm"]);
  assert.deepEqual(stack.enabledModules, ["core", "admin", "orgs", "crm"]);

  assert.match(await fs.readFile(path.join(targetDir, "supabase", "config.toml"), "utf8"), /project_id = "app"/);
  assert.deepEqual(
    (await fs.readdir(path.join(targetDir, "supabase", "migrations"))).filter((fileName) => fileName.endsWith(".sql")),
    [
      "0001_core__20260316090000_core_v1.sql",
      "0002_admin__20260316091000_admin_v1.sql",
      "0003_orgs__20260316091500_orgs_v1.sql",
      "0004_crm__20260316092000_crm_v1.sql",
      "0005_crm__20260316092010_crm_org_integration.sql",
      "0006_crm__20260421201523_portal_read_indexes.sql",
      "0007_crm__20260724120000_crm_status_authorization.sql",
      "0008_admin__20260724121000_admin_user_invitations.sql",
      "0009_core__20260726180000_enable_rate_limit_counters_rls.sql",
      "0010_admin__20260729120000_bootstrap_first_admin.sql",
      "0011_admin__20260729150000_bootstrap_first_admin_remove_force.sql",
      "0012_core__20260731120000_core_notifications.sql",
      "0013_core__20260731122000_core_realtime_activity.sql",
      "0014_admin__20260731122500_admin_activity_visibility.sql",
      "0015_core__20260731130000_profile_search_indexes.sql",
      "0016_orgs__20260731130100_organization_search_indexes.sql",
      "0017_crm__20260731130200_crm_collection_indexes.sql",
      "0018_core__20260801120000_core_notification_dismissals.sql",
      "0019_orgs__20260812120000_staff_only_organization_access_management.sql",
      "0020_admin__20260814100000_admin_client_invitations.sql",
      "0021_crm__20260816120000_crm_contact_organizations.sql",
      "0022_admin__20260906101616_atomic_admin_invitation_acceptance.sql",
      "0023_orgs__20260906101616_atomic_organization_invitation_acceptance.sql",
      "0024_crm__20260906101616_atomic_invitation_contact_link.sql",
      "0025_core__20260906111323_restrict_profile_identity_sync.sql",
      "0026_orgs__20260906113855_atomic_organization_member_assignment.sql",
      "0027_admin__20260908120000_admin_profile_directory_visibility.sql",
      "0028_core__20261014183138_protect_profile_identity.sql",
      "0029_admin__20261014183138_auth_verified_admin_acceptance.sql",
      "0030_orgs__20261014183138_auth_verified_organization_membership.sql",
      "0031_crm__20261214120000_crm_report_aggregates.sql",
      "0032_orgs__20261214124000_organization_staff_policy_initplan.sql",
      "0033_crm__20261214125000_crm_contact_staff_policy_initplan.sql",
      "0034_core__20261215113552_enforce_live_sessions.sql",
      "0035_core__20261215115125_protect_realtime_and_storage_sessions.sql",
      "0036_core__20261215120340_activity_staff_policy_initplan.sql",
      "0037_crm__20261226100000_crm_status_log_staff_policy_initplan.sql",
      "0037_core__20261226105000_core_notification_count_cap.sql",
      "0037_admin__20261226101000_admin_directory_policy_initplan.sql",
    ],
  );

  await fs.access(path.join(targetDir, "supabase", "modules", "core", "migrations", "20260316090000_core_v1.sql"));
  await fs.access(path.join(targetDir, "supabase", "modules", "core", "migrations", "20260726180000_enable_rate_limit_counters_rls.sql"));
  await fs.access(path.join(targetDir, "supabase", "modules", "core", "migrations", "20260731130000_profile_search_indexes.sql"));
  const realtimeMigration = await fs.readFile(
    path.join(targetDir, "supabase", "modules", "core", "migrations", "20260731122000_core_realtime_activity.sql"),
    "utf8",
  );
  assert.match(realtimeMigration, /current_notification_items/);
  await fs.access(path.join(targetDir, "supabase", "modules", "admin", "migrations", "20260316091000_admin_v1.sql"));
  await fs.access(path.join(targetDir, "supabase", "modules", "admin", "migrations", "20260724121000_admin_user_invitations.sql"));
  const adminActivityMigration = await fs.readFile(
    path.join(targetDir, "supabase", "modules", "admin", "migrations", "20260731122500_admin_activity_visibility.sql"),
    "utf8",
  );
  assert.match(adminActivityMigration, /p_domain = 'admin'/);
  const bootstrapMigration = await fs.readFile(
    path.join(targetDir, "supabase", "modules", "admin", "migrations", "20260729120000_bootstrap_first_admin.sql"),
    "utf8",
  );
  assert.match(bootstrapMigration, /pg_advisory_xact_lock/);
  assert.match(bootstrapMigration, /auth\.jwt\(\) ->> 'role'.*service_role/);
  assert.match(bootstrapMigration, /REVOKE ALL ON FUNCTION public\.bootstrap_first_admin\(uuid, text, boolean\) FROM PUBLIC/);
  assert.match(bootstrapMigration, /GRANT EXECUTE ON FUNCTION public\.bootstrap_first_admin\(uuid, text, boolean\) TO service_role/);
  const bootstrapRemoveForceMigration = await fs.readFile(
    path.join(targetDir, "supabase", "modules", "admin", "migrations", "20260729150000_bootstrap_first_admin_remove_force.sql"),
    "utf8",
  );
  assert.match(bootstrapRemoveForceMigration, /DROP FUNCTION IF EXISTS public\.bootstrap_first_admin\(uuid, text, boolean\)/);
  assert.match(bootstrapRemoveForceMigration, /pg_advisory_xact_lock/);
  assert.match(bootstrapRemoveForceMigration, /REVOKE ALL ON FUNCTION public\.bootstrap_first_admin\(uuid, text\) FROM PUBLIC/);
  assert.match(bootstrapRemoveForceMigration, /GRANT EXECUTE ON FUNCTION public\.bootstrap_first_admin\(uuid, text\) TO service_role/);
  await fs.access(path.join(targetDir, "supabase", "modules", "orgs", "migrations", "20260316091500_orgs_v1.sql"));
  await fs.access(path.join(targetDir, "supabase", "modules", "orgs", "migrations", "20260731130100_organization_search_indexes.sql"));
  await fs.access(path.join(targetDir, "supabase", "modules", "orgs", "migrations", "20260812120000_staff_only_organization_access_management.sql"));
  await fs.access(path.join(targetDir, "supabase", "modules", "crm", "migrations", "20260316092000_crm_v1.sql"));
  await fs.access(path.join(targetDir, "supabase", "modules", "crm", "migrations", "20260421201523_portal_read_indexes.sql"));
  await fs.access(path.join(targetDir, "supabase", "modules", "crm", "migrations", "20260731130200_crm_collection_indexes.sql"));
  const authorizationMigrationPath = path.join(
    targetDir,
    "supabase",
    "modules",
    "crm",
    "migrations",
    "20260724120000_crm_status_authorization.sql",
  );
  const authorizationMigration = await fs.readFile(authorizationMigrationPath, "utf8");
  assert.match(authorizationMigration, /COALESCE\(auth\.role\(\), ''\) <> 'service_role'/);
  assert.match(authorizationMigration, /NOT COALESCE\(public\.is_staff\(\), false\)/);
  assert.match(authorizationMigration, /ERRCODE = '42501'/);
  assert.match(authorizationMigration, /REVOKE EXECUTE ON FUNCTION public\.set_crm_status\(uuid, text, text\) FROM PUBLIC/);
  assert.match(authorizationMigration, /REVOKE EXECUTE ON FUNCTION public\.set_crm_status\(uuid, text, text\) FROM anon/);
  assert.match(authorizationMigration, /GRANT EXECUTE ON FUNCTION public\.set_crm_status\(uuid, text, text\) TO authenticated/);
  assert.match(authorizationMigration, /GRANT EXECUTE ON FUNCTION public\.set_crm_status\(uuid, text, text\) TO service_role/);
  await assert.rejects(() =>
    fs.access(path.join(targetDir, "supabase", "modules", "projects", "migrations", "20260316093000_projects_v1.sql")));
});

test("projects scaffolding resolves organizations without CRM", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({ modules: ["projects"] });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const stack = await readJson(path.join(targetDir, "supabase", "clients", "sample-platform", "stack.json"));
  assert.deepEqual(stack.enabledModules, ["core", "admin", "orgs", "projects"]);

  const migrations = (await fs.readdir(path.join(targetDir, "supabase", "migrations")))
    .filter((fileName) => fileName.endsWith(".sql"));
  assert.deepEqual(migrations, [
    "0001_core__20260316090000_core_v1.sql",
    "0002_admin__20260316091000_admin_v1.sql",
    "0003_orgs__20260316091500_orgs_v1.sql",
    "0004_projects__20260316093000_projects_v1.sql",
    "0005_projects__20260421201528_portal_read_indexes.sql",
    "0006_admin__20260724121000_admin_user_invitations.sql",
    "0007_core__20260726180000_enable_rate_limit_counters_rls.sql",
    "0008_admin__20260729120000_bootstrap_first_admin.sql",
    "0009_admin__20260729150000_bootstrap_first_admin_remove_force.sql",
    "0010_core__20260731120000_core_notifications.sql",
    "0011_projects__20260731121000_project_notification_audiences.sql",
    "0012_core__20260731122000_core_realtime_activity.sql",
    "0013_admin__20260731122500_admin_activity_visibility.sql",
    "0014_projects__20260731123000_project_realtime_visibility.sql",
    "0015_projects__20260731124000_project_task_stats.sql",
    "0016_core__20260731130000_profile_search_indexes.sql",
    "0017_orgs__20260731130100_organization_search_indexes.sql",
    "0018_projects__20260731130300_project_collection_indexes.sql",
    "0019_core__20260801120000_core_notification_dismissals.sql",
    "0020_projects__20260801122000_project_member_sync.sql",
    "0021_projects__20260804120000_project_task_start_date.sql",
    "0022_projects__20260804123000_project_start_date.sql",
    "0023_projects__20260810120000_project_client_access.sql",
    "0024_projects__20260811120000_project_client_access_expand.sql",
    "0025_projects__20260811120500_project_member_sync_hardening.sql",
    "0026_projects__20260811121000_project_client_access_enforcement.sql",
    "0027_projects__20260811121500_project_client_organization_memberships.sql",
    "0028_projects__20260811121700_project_client_meta_preview.sql",
    "0029_projects__20260811122000_project_client_access_identity_cleanup.sql",
    "0030_projects__20260811122500_remove_project_client_next_steps.sql",
    "0031_orgs__20260812120000_staff_only_organization_access_management.sql",
    "0032_admin__20260814100000_admin_client_invitations.sql",
    "0033_projects__20260815120000_project_client_access_member_roles.sql",
    "0034_projects__20260815133000_project_admin_creation_and_task_permissions.sql",
    "0035_admin__20260906101616_atomic_admin_invitation_acceptance.sql",
    "0036_orgs__20260906101616_atomic_organization_invitation_acceptance.sql",
    "0037_core__20260906111323_restrict_profile_identity_sync.sql",
    "0038_orgs__20260906113855_atomic_organization_member_assignment.sql",
    "0039_admin__20260908120000_admin_profile_directory_visibility.sql",
    "0040_core__20261014183138_protect_profile_identity.sql",
    "0041_admin__20261014183138_auth_verified_admin_acceptance.sql",
    "0042_orgs__20261014183138_auth_verified_organization_membership.sql",
    "0043_projects__20261015135430_enforce_task_milestone_project.sql",
    "0044_projects__20261015143936_client_task_collaboration.sql",
    "0045_projects__20261018150603_optional_client_task_response.sql",
    "0046_projects__20261018170000_delete_client_tasks.sql",
    "0047_projects__20261214121000_tasks_dashboard_rpc.sql",
    "0048_orgs__20261214124000_organization_staff_policy_initplan.sql",
    "0049_projects__20261214130000_project_task_select_rls_initplan.sql",
    "0050_core__20261215113552_enforce_live_sessions.sql",
    "0051_core__20261215115125_protect_realtime_and_storage_sessions.sql",
    "0052_core__20261215120340_activity_staff_policy_initplan.sql",
    "0053_projects__20261226102000_project_member_milestone_select_rls_initplan.sql",
    "0053_core__20261226105000_core_notification_count_cap.sql",
    "0053_admin__20261226101000_admin_directory_policy_initplan.sql",
    "0053_projects__20261226120000_project_activity_rpc.sql",
  ]);
  assert.equal(migrations.some((fileName) => fileName.includes("_crm__")), false);

  const manifest = await readJson(path.join(targetDir, "package.json"));
  assert.equal(manifest.dependencies["@brightweblabs/module-orgs"], `^${await releaseVersion("@brightweblabs/module-orgs")}`);
  assert.equal(manifest.dependencies["@brightweblabs/module-crm"], undefined);
  assert.match(await fs.readFile(path.join(targetDir, "config", "modules.ts"), "utf8"), /key: "orgs"[\s\S]*?enabled: true[\s\S]*?placement: "hidden"/);
  const shellConfig = await fs.readFile(path.join(targetDir, "config", "shell.ts"), "utf8");
  assert.match(shellConfig, /orgsModuleRegistration/);
  assert.match(shellConfig, /projectsModuleRegistration/);
});

test("scaffolds platform AI handoff files with platform-specific context", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm", "projects"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const context = await readJson(path.join(targetDir, "docs", "ai", "app-context.json"));
  const examples = await fs.readFile(path.join(targetDir, "docs", "ai", "examples.md"), "utf8");
  const agents = await fs.readFile(path.join(targetDir, "AGENTS.md"), "utf8");

  assert.equal(context.template, "platform");
  assert.deepEqual(context.modules.enabled, ["crm", "projects"]);
  assert.equal(context.paths.componentsRoot, undefined);
  assert.ok(context.paths.readFirst.includes("config/shell.overrides.ts"));
  assert.deepEqual(context.starterRoutes, [
    "/login",
    "/forgot-password",
    "/reset-password",
    "/account",
    "/dashboard",
    "/crm",
    "/projetos",
    "/account/projetos",
  ]);
  assert.match(examples, /First local setup/);
  assert.match(agents, /docs\/ai\/app-context\.json/);
  assert.match(
    await fs.readFile(path.join(targetDir, "app", "(shell)", "crm", "layout.tsx"), "utf8"),
    /@brightweblabs\/module-crm\/tokens\.css/,
  );
});

test("scaffolds only direct package mounts and no local component library", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  await assert.rejects(fs.access(path.join(targetDir, "components")));
  await assert.rejects(fs.access(path.join(targetDir, "app", "page.tsx")));
  assert.match(
    await fs.readFile(path.join(targetDir, "app", "(shell)", "crm", "page.tsx"), "utf8"),
    /CrmDashboardRoutePage as default.*@brightweblabs\/module-crm\/routes/,
  );
});

test("scaffolds a managed shell config and app-owned registration override seam", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const shellConfig = await fs.readFile(path.join(targetDir, "config", "shell.ts"), "utf8");
  const shellOverrides = await fs.readFile(path.join(targetDir, "config", "shell.overrides.ts"), "utf8");

  assert.match(shellConfig, /^\/\/ MANAGED BY BRIGHTWEB — regenerated by create-bw-app update;/);
  assert.match(shellConfig, /applyShellRegistrationOverrides/);
  assert.match(shellConfig, /shellRegistrationOverrides/);
  assert.match(shellConfig, /const modules = applyShellRegistrationOverrides\(/);
  assert.match(shellOverrides, /shellRegistrationOverrides: ShellRegistrationOverrides = \{\}/);
  assert.match(shellOverrides, /overrideNavHref/);
});

test("scaffolds platform env defaults without a local Resend adapter", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["admin"],
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const envFile = await fs.readFile(path.join(targetDir, ".env.local"), "utf8");

  assert.match(envFile, /^RESEND_API_KEY=$/m);
  assert.match(envFile, /^RESEND_FROM_TRANSACTIONAL=$/m);
  assert.match(envFile, /^RESEND_FROM_MARKETING=$/m);
  assert.match(envFile, /^CONTACT_TO_EMAIL=$/m);
  assert.match(envFile, /^RESEND_WEBHOOK_SECRET=$/m);
  assert.match(envFile, /^MARKETING_WORKER_SECRET=$/m);
  assert.match(envFile, /^MARKETING_TEST_EMAIL=$/m);
  await assert.rejects(fs.access(path.join(targetDir, "lib", "email", "resend-base.ts")));
});

test("detects workspace dependency mode from installed brightweb packages", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm", "projects"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  await setAllBrightwebDependenciesToWorkspace(targetDir);
  const plan = await buildBrightwebAppUpdatePlan(
    { targetDir },
    { workspaceRoot: REPO_ROOT },
  );

  assert.equal(plan.dependencyMode, "workspace");
  assert.deepEqual(plan.installedModules, ["crm", "projects"]);
  assert.equal(plan.packageUpdates.length, 0);
});

test("update restores the module-selected toolbar controls config", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const toolbarConfigPath = path.join(targetDir, "config", "module-toolbar-controls.tsx");
  await fs.rm(toolbarConfigPath);

  const plan = await buildBrightwebAppUpdatePlan(
    { targetDir },
    { workspaceRoot: REPO_ROOT },
  );
  const toolbarWrite = plan.fileWrites.find(
    (entry) => entry.relativePath === path.join("config", "module-toolbar-controls.tsx"),
  );

  assert.match(toolbarWrite?.content ?? "", /CrmToolbarControls/);
  assert.doesNotMatch(toolbarWrite?.content ?? "", /AdminToolbarControls|ProjectsToolbarControls/);
});

test("detects a site app as a no-op update target", async (t) => {
  const { tempRoot, targetDir } = await scaffoldSiteApp();
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const plan = await buildBrightwebAppUpdatePlan({ targetDir }, {});
  const manifest = await readJson(path.join(targetDir, "package.json"));

  assert.equal(plan.template, "site");
  assert.equal(plan.packageUpdates.length, 0);
  assert.equal(plan.fileWrites.length, 0);
  assert.equal(manifest.dependencies.react, "^19.0.0");
  assert.equal(manifest.dependencies["react-dom"], "^19.0.0");
});

test("published updates resolve installed brightweb packages from npm and leave third-party deps alone", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  await updateBrightwebDependencyVersion(targetDir, "@brightweblabs/core-auth", "^0.0.1");
  const before = await readJson(path.join(targetDir, "package.json"));
  await updateBrightwebApp(
    { targetDir },
    {
      fetchImpl: await createMockNpmFetch({
        versions: {
          "@brightweblabs/core-auth": "9.9.9",
        },
      }),
    },
  );

  const after = await readJson(path.join(targetDir, "package.json"));
  assert.equal(after.dependencies["@brightweblabs/core-auth"], "^9.9.9");
  assert.equal(after.dependencies.next, before.dependencies.next);
  assert.equal(after.dependencies.react, before.dependencies.react);
});

test("published updates fail when npm lookup fails", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));
  const fetchImpl = await createMockNpmFetch({
    failingPackages: ["@brightweblabs/core-auth"],
  });

  await assert.rejects(
    () => buildBrightwebAppUpdatePlan(
      { targetDir },
      {
        fetchImpl,
      },
    ),
    /Failed to resolve published BrightWeb package versions from npm/,
  );
});

test("published updates can fall back to baked-in brightweb versions when explicitly allowed", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  await updateBrightwebDependencyVersion(targetDir, "@brightweblabs/core-auth", "^0.0.1");
  const plan = await buildBrightwebAppUpdatePlan(
    { targetDir, allowStaleFallback: true },
    {
      fetchImpl: await createMockNpmFetch({
        failingPackages: ["@brightweblabs/core-auth"],
      }),
    },
  );

  const coreAuthUpdate = plan.packageUpdates.find((entry) => entry.packageName === "@brightweblabs/core-auth");
  assert.equal(coreAuthUpdate?.to, `^${await releaseVersion("@brightweblabs/core-auth")}`);
});

test("scaffolds site AI handoff files with site-specific context", async (t) => {
  const { tempRoot, targetDir } = await scaffoldSiteApp();
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const context = await readJson(path.join(targetDir, "docs", "ai", "app-context.json"));
  const examples = await fs.readFile(path.join(targetDir, "docs", "ai", "examples.md"), "utf8");
  const agents = await fs.readFile(path.join(targetDir, "AGENTS.md"), "utf8");

  assert.equal(context.template, "site");
  assert.equal(context.modules, undefined);
  assert.deepEqual(context.starterRoutes, []);
  assert.equal(context.paths.uiComponentsRoot, undefined);
  await assert.rejects(fs.access(path.join(targetDir, "app", "page.tsx")));
  await assert.rejects(fs.access(path.join(targetDir, "components")));
  assert.match(examples, /Change site identity/);
  assert.match(agents, /config\/site\.ts/);
});

test("reports mismatch between installed modules and config/modules.ts", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  await fs.writeFile(
    path.join(targetDir, "config", "modules.ts"),
    createPlatformModulesConfigFile(["projects"]),
    "utf8",
  );

  const plan = await buildBrightwebAppUpdatePlan(
    { targetDir },
    {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
    },
  );

  assert.deepEqual(plan.modulesConfigMismatch?.installedModules, ["crm"]);
  assert.deepEqual(plan.modulesConfigMismatch?.configuredModules, ["projects"]);
});

test("detects package-only changes", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  await updateBrightwebDependencyVersion(targetDir, "@brightweblabs/core-auth", "^0.0.1");
  const plan = await buildBrightwebAppUpdatePlan(
    { targetDir },
    {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
    },
  );

  assert.deepEqual(
    plan.packageUpdates.map((entry) => entry.packageName),
    ["@brightweblabs/core-auth"],
  );
  assert.deepEqual(plan.configFilesToWrite, ["package.json"]);
});

test("scaffold and preview globals scan every consumed BrightWeb package", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const globals = await fs.readFile(path.join(targetDir, "app", "globals.css"), "utf8");
  assert.match(globals, /@source "\.\.\/node_modules\/@brightweblabs\/ui\/src";/);
  assert.match(globals, /@source "\.\.\/node_modules\/@brightweblabs\/app-shell\/src";/);
  assert.match(globals, /@source "\.\.\/node_modules\/@brightweblabs\/module-crm\/src";/);
  assert.doesNotMatch(globals, /module-(?:admin|projects)\/src/);

  const manifest = await readJson(path.join(targetDir, ".brightweb", "app-manifest.json"));
  assert.ok(manifest.managedFiles.includes("app/globals.css"));

  const previewGlobals = await fs.readFile(path.join(REPO_ROOT, "apps", "platform-preview", "app", "globals.css"), "utf8");
  assert.match(previewGlobals, /@source "\.\.\/\.\.\/\.\.\/packages\/ui\/src";/);
  assert.match(previewGlobals, /@source "\.\.\/\.\.\/\.\.\/packages\/app-shell\/src";/);
  assert.match(previewGlobals, /@source "\.\.\/\.\.\/\.\.\/packages\/module-crm\/src";/);
});

test("platform CRM preview uses the packaged live API client", async () => {
  const page = await fs.readFile(path.join(REPO_ROOT, "apps", "platform-preview", "app", "(shell)", "crm", "page.tsx"), "utf8");
  const crmApiRoot = path.join(REPO_ROOT, "apps", "platform-preview", "app", "api", "crm");
  const contactsRoute = await fs.readFile(path.join(crmApiRoot, "contacts", "route.ts"), "utf8");
  assert.match(page, /<CrmDashboard \/>/);
  assert.doesNotMatch(page, /client=|initialData=|mockClient/);
  assert.match(contactsRoute, /handleCrmContactsGetRequest\(request\)/);
  assert.match(contactsRoute, /handleCrmContactsPostRequest\(request\)/);
  assert.match(contactsRoute, /handleCrmContactsPatchRequest\(request\)/);
  assert.match(contactsRoute, /handleCrmContactsDeleteRequest\(request\)/);

  for (const [route, handler] of Object.entries({
    organizations: "handleCrmOrganizationsGetRequest",
    owners: "handleCrmOwnersGetRequest",
    report: "handleCrmReportGetRequest",
    stats: "handleCrmStatsGetRequest",
    timeline: "handleCrmTimelineGetRequest",
  })) {
    const source = await fs.readFile(path.join(crmApiRoot, route, "route.ts"), "utf8");
    assert.match(source, /dynamic = "force-dynamic"/);
    assert.ok(source.includes(`${handler}(request)`));
  }
});

test("detects config-only changes", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  await fs.writeFile(
    path.join(targetDir, "next.config.ts"),
    createNextConfig({ template: "platform", selectedModules: [] }),
    "utf8",
  );

  const plan = await buildBrightwebAppUpdatePlan(
    { targetDir },
    {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
    },
  );

  assert.equal(plan.packageUpdates.length, 0);
  assert.deepEqual(plan.configFilesToWrite, ["next.config.ts"]);
});

test("reports missing and drifted starter files and only refreshes them with the flag", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  await fs.rm(path.join(targetDir, "app", "(shell)", "crm", "page.tsx"));
  await fs.rm(path.join(targetDir, "app", "api", "cron", "keepalive", "route.ts"));
  await fs.rm(path.join(targetDir, "config", "shell.overrides.ts"));
  await fs.writeFile(path.join(targetDir, "app", "api", "crm", "stats", "route.ts"), "export {};\n", "utf8");

  const dryPlan = await buildBrightwebAppUpdatePlan(
    { targetDir },
    {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
    },
  );
  const refreshPlan = await buildBrightwebAppUpdatePlan(
    { targetDir, refreshStarters: true },
    {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
    },
  );

  assert.deepEqual(dryPlan.starterFilesMissing, [
    "app/api/cron/keepalive/route.ts",
    "config/shell.overrides.ts",
    "app/(shell)/crm/page.tsx",
  ]);
  assert.deepEqual(dryPlan.starterFilesDrifted, ["app/api/crm/stats/route.ts"]);
  assert.deepEqual(refreshPlan.starterFilesToRefresh.sort(), [
    "app/(shell)/crm/page.tsx",
    "app/api/crm/stats/route.ts",
    "app/api/cron/keepalive/route.ts",
  ]);
});

test("never overwrites a customized shell override starter", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  const overridesPath = path.join(targetDir, "config", "shell.overrides.ts");
  const customization = "export const shellRegistrationOverrides = { crm: (registration) => registration };\n";
  await fs.writeFile(overridesPath, customization, "utf8");

  const plan = await buildBrightwebAppUpdatePlan(
    { targetDir, refreshStarters: true },
    {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
    },
  );

  assert.ok(plan.starterFilesDrifted.includes("config/shell.overrides.ts"));
  assert.ok(!plan.starterFilesToRefresh.includes("config/shell.overrides.ts"));

  await updateBrightwebApp(
    { targetDir, refreshStarters: true },
    {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
    },
  );

  assert.equal(await fs.readFile(overridesPath, "utf8"), customization);
});

test("cli dry-run does not write files", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  await updateBrightwebDependencyVersion(targetDir, "@brightweblabs/core-auth", "^0.0.1");
  const before = await fs.readFile(path.join(targetDir, "package.json"), "utf8");

  await runCreateBwAppCli(
    ["update", "--target-dir", targetDir, "--dry-run"],
    {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
    },
  );

  const after = await fs.readFile(path.join(targetDir, "package.json"), "utf8");
  assert.equal(after, before);
});

test("apply rewrites only managed files and leaves app-owned pages alone", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  await updateBrightwebDependencyVersion(targetDir, "@brightweblabs/module-crm", "^0.0.1");
  await fs.writeFile(
    path.join(targetDir, "next.config.ts"),
    createNextConfig({ template: "platform", selectedModules: [] }),
    "utf8",
  );
  await fs.writeFile(path.join(targetDir, "app", "page.tsx"), "export default function Page() { return null; }\n", "utf8");

  await updateBrightwebApp(
    { targetDir },
    {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
    },
  );

  const manifest = await readJson(path.join(targetDir, "package.json"));
  assert.equal(manifest.dependencies["@brightweblabs/module-crm"], `^${await releaseVersion("@brightweblabs/module-crm")}`);
  assert.equal(
    await fs.readFile(path.join(targetDir, "next.config.ts"), "utf8"),
    createNextConfig({ template: "platform", selectedModules: ["crm"] }),
  );
  assert.equal(
    await fs.readFile(path.join(targetDir, "app", "page.tsx"), "utf8"),
    "export default function Page() { return null; }\n",
  );
});

test("explicit installation runs after updating dependencies", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({
    modules: ["crm"],
    workspaceRoot: REPO_ROOT,
  });
  t.after(async () => fs.rm(tempRoot, { recursive: true, force: true }));

  await updateBrightwebDependencyVersion(targetDir, "@brightweblabs/core-auth", "^0.0.1");
  const calls: Array<{ packageManager: string; cwd: string }> = [];

  await updateBrightwebApp(
    { targetDir, install: true },
    {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
      installRunner: async (packageManager: string, cwd: string) => {
        calls.push({ packageManager, cwd });
      },
    },
  );

  assert.deepEqual(calls, [{ packageManager: "pnpm", cwd: await fs.realpath(targetDir) }]);
});

for (const operation of ["update", "upgrade"] as const) {
  test(`${operation} retries failed installation even after package requirements were written`, async (t) => {
    const { tempRoot, targetDir } = await scaffoldPlatformApp({ modules: ["crm"], workspaceRoot: REPO_ROOT });
    t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));
    await updateBrightwebDependencyVersion(targetDir, "@brightweblabs/core-auth", "^0.0.1");
    const migrationsDir = path.join(targetDir, "supabase", "migrations");
    const snapshot = async () => Object.fromEntries(await Promise.all((await fs.readdir(migrationsDir)).sort().map(async name => [name, await fs.readFile(path.join(migrationsDir, name), "utf8")])));
    const before = await snapshot();
    let attempts = 0;
    const runtime = {
      workspaceRoot: REPO_ROOT,
      fetchImpl: await createMockNpmFetch(),
      installRunner: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("Synthetic installer failure");
      },
    };
    const invoke = async (install = true, dryRun = false) => operation === "update"
      ? updateBrightwebApp({ targetDir, install, dryRun }, runtime)
      : (await import("../packages/create-bw-app/src/upgrade.mjs")).upgradeBrightwebApp(undefined, { targetDir, install, dryRun }, runtime);
    await assert.rejects(invoke(), /Synthetic installer failure/);
    assert.equal((await readJson(path.join(targetDir, "package.json"))).dependencies["@brightweblabs/core-auth"], `^${await releaseVersion("@brightweblabs/core-auth")}`);
    await invoke();
    assert.equal(attempts, 2, "Retry must perform the installation that previously failed");
    assert.deepEqual(await snapshot(), before, "Retry preserves historical migration bytes and does not append duplicates");
    await invoke(false);
    await invoke(true, true);
    assert.equal(attempts, 2, "Omitted installation and dry run must not invoke installer");
  });
}

test("upgrade metadata uses the explicitly configured installation registry", async (t) => {
  const { tempRoot, targetDir } = await scaffoldPlatformApp({ modules: ["crm"], workspaceRoot: REPO_ROOT });
  t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));
  const previous = process.env.npm_config_registry;
  process.env.npm_config_registry = "https://registry.fixture.invalid/";
  t.after(() => {
    if (previous === undefined) delete process.env.npm_config_registry;
    else process.env.npm_config_registry = previous;
  });
  const fetchPackage = await createMockNpmFetch();
  let lookups = 0;
  await updateBrightwebApp({ targetDir, dryRun: true }, {
    workspaceRoot: REPO_ROOT,
    fetchImpl: async (url: string) => {
      assert.equal(new URL(url).origin, "https://registry.fixture.invalid");
      lookups += 1;
      return fetchPackage(url);
    },
  });
  assert.ok(lookups > 0);
});

for (const operation of ["update", "upgrade"] as const) {
  test(`${operation} reuses verified install and recovers lock or installed-package drift`, async t => {
    const { tempRoot, targetDir } = await scaffoldPlatformApp({ modules: ["crm"], workspaceRoot: REPO_ROOT });
    t.after(() => fs.rm(tempRoot, { recursive: true, force: true }));
    const writeJson = (file: string, value: unknown) => fs.writeFile(file, JSON.stringify(value));
    let attempts = 0, failNext = false;
    const lock = path.join(targetDir, "pnpm-lock.yaml");
    const manifestPath = path.join(targetDir, ".brightweb/app-manifest.json");
    const runtime = {
      workspaceRoot: REPO_ROOT, fetchImpl: await createMockNpmFetch(),
      installRunner: async () => {
        attempts++;
        if (failNext) { failNext = false; throw new Error("Synthetic incomplete installation"); }
        const pkg = await readJson(path.join(targetDir, "package.json"));
        for (const [name, range] of Object.entries(pkg.dependencies)) {
          if (!name.startsWith("@brightweblabs/")) continue;
          const directory = path.join(targetDir, "node_modules", ...name.split("/"));
          await fs.mkdir(directory, { recursive: true });
          await writeJson(path.join(directory, "package.json"), { name, version: String(range).replace(/^[~^]/, "") });
        }
        await fs.writeFile(lock, "lockfileVersion: '9.0'\n# synthetic completed install\n");
      },
    };
    const invoke = () => operation === "update"
      ? updateBrightwebApp({ targetDir, install: true }, runtime)
      : import("../packages/create-bw-app/src/upgrade.mjs").then(({ upgradeBrightwebApp }) => upgradeBrightwebApp(undefined, { targetDir, install: true }, runtime));
    await invoke();
    assert.equal(attempts, 1);
    const manifest = await fs.readFile(manifestPath, "utf8"), lockBytes = await fs.readFile(lock, "utf8");
    await invoke();
    assert.equal(attempts, 1, "An identical successful upgrade must not launch another installation");
    assert.equal(await fs.readFile(manifestPath, "utf8"), manifest);
    assert.equal(await fs.readFile(lock, "utf8"), lockBytes);
    const installed = path.join(targetDir, "node_modules/@brightweblabs/core-auth/package.json");
    for (const drift of ["version", "missing", "malformed"]) {
      if (drift === "version") await writeJson(installed, { version: "0.0.1" });
      else if (drift === "missing") await fs.rm(installed);
      else await fs.writeFile(installed, "{incomplete");
      const beforeAttempts: number = attempts;
      await invoke();
      assert.equal(attempts, beforeAttempts + 1, `Installed ${drift} drift requires reconciliation`);
    }
    const patch = path.join(targetDir, "patches/shared.patch");
    await fs.mkdir(path.dirname(patch), { recursive: true });
    await fs.writeFile(patch, "synthetic patch v1\n");
    for (const [file, bytes] of [
      [path.join(targetDir, "pnpm-workspace.yaml"), "allowBuilds:\n  sharp: true\noverrides:\n  react: 19.2.5\npatchedDependencies:\n  synthetic: patches/shared.patch\n"],
      [path.join(targetDir, ".npmrc"), "registry=https://registry.npmjs.org/\n"],
      [patch, "synthetic patch v2\n"],
    ]) {
      await fs.writeFile(file, bytes);
      const beforeAttempts: number = attempts;
      await invoke();
      assert.equal(attempts, beforeAttempts + 1, "Changed package-manager configuration or patch must invalidate install proof");
      await invoke();
      assert.equal(attempts, beforeAttempts + 1);
    }
    await fs.appendFile(lock, "# changed input\n");
    failNext = true;
    await assert.rejects(invoke(), /Synthetic incomplete installation/);
    assert.equal((await readJson(manifestPath)).lastSuccessfulInstall, undefined, "A failed retry must revoke earlier install proof");
    const failedAttempts = attempts;
    await invoke();
    assert.equal(attempts, failedAttempts + 1);
    await invoke();
    assert.equal(attempts, failedAttempts + 1);
  });
}
