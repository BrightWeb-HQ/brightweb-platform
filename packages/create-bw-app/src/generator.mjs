import { orderFreshMigrationSources } from "./migration-order.mjs";
import { fileOwnership, assertGeneratedFileInventory, MANAGED_PLATFORM_FILES, MODULE_SELECTED_FILES } from "./file-policy.mjs";
import fs from "node:fs/promises";
import { planNotice } from "./notices.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { stdout as output } from "node:process";
import { checkbox, confirm, input as promptInput, select } from "@inquirer/prompts";
import {
  APP_DEPENDENCY_DEFAULTS,
  APP_DEV_DEPENDENCY_DEFAULTS,
  CLI_DISPLAY_NAME,
  CORE_PACKAGES,
  DEFAULTS,
  ORGS_PACKAGE_NAME,
  SELECTABLE_MODULES,
  SITE_DEPENDENCY_DEFAULTS,
  SITE_DEV_DEPENDENCY_DEFAULTS,
  TEMPLATE_OPTIONS,
} from "./constants.mjs";
import { createInitialAppManifest, writeAppManifest } from "./app-manifest.mjs";
import {
  createVercelConfig,
  nearestVercelRegion,
  normalizeSupabaseRegion,
  regionSetupNote,
} from "./regions.mjs";

export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const TEMPLATE_ROOT = path.join(PACKAGE_ROOT, "template");
const TEMPLATE_SUPABASE_ROOT = path.join(TEMPLATE_ROOT, "supabase");
const TEMPLATE_KEY_SET = new Set(TEMPLATE_OPTIONS.map((templateOption) => templateOption.key));
const DEFAULT_DB_MODULE_REGISTRY = {
  modules: {
    core: { label: "Core", dependsOn: [] },
    admin: { label: "Admin", dependsOn: ["core"] },
    orgs: { label: "Organizations", dependsOn: ["core", "admin"] },
    crm: { label: "CRM", dependsOn: ["core", "admin", "orgs"] },
    marketing: { label: "Marketing", dependsOn: ["core", "admin", "orgs", "crm"] },
    projects: { label: "Projects", dependsOn: ["core", "admin", "orgs"] },
  },
};

function slugify(value) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
}

function titleizeSlug(value) {
  return value
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function parseModulesInput(rawValue) {
  const normalized = rawValue.trim().toLowerCase();
  if (!normalized || normalized === "all") {
    return SELECTABLE_MODULES.map((moduleDefinition) => moduleDefinition.key);
  }

  if (normalized === "none") {
    return [];
  }

  const keys = normalized
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  const knownKeys = new Set(SELECTABLE_MODULES.map((moduleDefinition) => moduleDefinition.key));
  const invalidKeys = keys.filter((key) => !knownKeys.has(key));
  if (invalidKeys.length > 0) {
    throw new Error(`Unknown module key(s): ${invalidKeys.join(", ")}`);
  }

  return Array.from(new Set(keys));
}

function parseTemplateInput(rawValue) {
  const normalized = rawValue.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "web") return "site";
  if (TEMPLATE_KEY_SET.has(normalized)) return normalized;
  throw new Error(`Unknown template: ${rawValue}`);
}

export function detectPackageManager(explicitManager) {
  if (explicitManager) return explicitManager;

  const userAgent = process.env.npm_config_user_agent || "";
  if (userAgent.startsWith("pnpm/")) return "pnpm";
  if (userAgent.startsWith("npm/")) return "npm";
  if (userAgent.startsWith("yarn/")) return "yarn";
  if (userAgent.startsWith("bun/")) return "bun";
  return "pnpm";
}

export function sortObjectKeys(inputObject) {
  return Object.fromEntries(
    Object.entries(inputObject).sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey)),
  );
}

export async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function readJsonIfPresent(filePath) {
  if (!(await pathExists(filePath))) {
    return null;
  }

  return JSON.parse(await fs.readFile(filePath, "utf8"));
}

export async function getDbModuleRegistry(workspaceRoot) {
  const candidatePaths = [];

  if (workspaceRoot) {
    candidatePaths.push(path.join(workspaceRoot, "supabase", "module-registry.json"));
  }

  candidatePaths.push(path.join(TEMPLATE_SUPABASE_ROOT, "module-registry.json"));

  for (const registryPath of candidatePaths) {
    const registry = await readJsonIfPresent(registryPath);
    if (registry) {
      return registry;
    }
  }

  return DEFAULT_DB_MODULE_REGISTRY;
}

// Duplicated by design: scripts/_db-modules.mjs — keep in sync.
export function resolveModuleOrder(registry, enabledModules) {
  const resolved = [];
  const visited = new Set();
  const visiting = new Set();

  function visit(moduleKey) {
    if (visited.has(moduleKey)) return;
    if (visiting.has(moduleKey)) {
      throw new Error(`Circular module dependency detected at "${moduleKey}".`);
    }

    const moduleConfig = registry.modules?.[moduleKey];
    if (!moduleConfig) {
      throw new Error(`Unknown database module "${moduleKey}".`);
    }

    visiting.add(moduleKey);
    for (const dependency of moduleConfig.dependsOn || []) {
      visit(dependency);
    }
    visiting.delete(moduleKey);
    visited.add(moduleKey);
    resolved.push(moduleKey);
  }

  for (const moduleKey of enabledModules) {
    visit(moduleKey);
  }

  return resolved;
}

function getSelectedModuleLabels(selectedModules) {
  return selectedModules.map((moduleKey) => {
    return getModuleLabel(moduleKey);
  });
}

function getModuleLabel(moduleKey) {
  const moduleDefinition = SELECTABLE_MODULES.find((candidate) => candidate.key === moduleKey);
  if (moduleDefinition) {
    return moduleDefinition.label;
  }

  if (moduleKey === "core") {
    return "Core";
  }

  return titleizeSlug(moduleKey);
}

export function createDbInstallPlan({ selectedModules, workspaceMode, registry }) {
  void workspaceMode;
  const activeRegistry = registry?.modules ? registry : DEFAULT_DB_MODULE_REGISTRY;
  const requestedModules = Array.from(new Set(["core", ...selectedModules]));
  if (!requestedModules.includes("admin")) {
    requestedModules.push("admin");
  }

  const resolvedOrder = resolveModuleOrder(activeRegistry, requestedModules);
  const notes = [];

  if (!selectedModules.includes("admin") && resolvedOrder.includes("admin")) {
    notes.push("Platform always resolves to the Core + Admin database baseline; selecting Admin only controls whether the Admin package mount and wiring are scaffolded.");
  }

  for (const moduleKey of resolvedOrder) {
    if (moduleKey === "core" || selectedModules.includes(moduleKey) || moduleKey === "admin") {
      continue;
    }

    const dependents = resolvedOrder.filter((candidateKey) => {
      const dependencyList = activeRegistry.modules?.[candidateKey]?.dependsOn || [];
      return dependencyList.includes(moduleKey);
    });

    if (dependents.length === 0) continue;

    const dependentLabels = dependents
      .map((candidateKey) => activeRegistry.modules?.[candidateKey]?.label || getModuleLabel(candidateKey))
      .join(", ");
    const moduleLabel = activeRegistry.modules?.[moduleKey]?.label || getModuleLabel(moduleKey);
    notes.push(`${moduleLabel} is included because ${dependentLabels} depends on it.`);
  }

  return {
    selectedLabels: getSelectedModuleLabels(selectedModules),
    resolvedOrder,
    notes,
  };
}

export async function getVersionMap(workspaceRoot) {
  const versionMap = {
    ...APP_DEPENDENCY_DEFAULTS,
    ...APP_DEV_DEPENDENCY_DEFAULTS,
    ...SITE_DEPENDENCY_DEFAULTS,
    ...SITE_DEV_DEPENDENCY_DEFAULTS,
  };

  if (!workspaceRoot) {
    return versionMap;
  }

  const previewManifestPath = path.join(workspaceRoot, "apps", "platform-preview", "package.json");
  const previewManifest = await readJsonIfPresent(previewManifestPath);
  if (previewManifest) {
    Object.assign(versionMap, previewManifest.dependencies || {}, previewManifest.devDependencies || {});
  }

  for (const packageName of [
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
  ]) {
    const folderName = packageName.replace("@brightweblabs/", "");
    const packageManifestPath = path.join(workspaceRoot, "packages", folderName, "package.json");
    const packageManifest = await readJsonIfPresent(packageManifestPath);
    if (packageManifest?.version) {
      versionMap[packageName] = `^${packageManifest.version}`;
    }
  }

  versionMap.next = APP_DEPENDENCY_DEFAULTS.next;
  versionMap.react = APP_DEPENDENCY_DEFAULTS.react;
  versionMap["react-dom"] = APP_DEPENDENCY_DEFAULTS["react-dom"];

  return versionMap;
}

function createDerivedBrandValues(slug) {
  const projectName = titleizeSlug(slug);

  return {
    companyName: projectName,
    productName: `${projectName} ${DEFAULTS.productNameSuffix}`,
    tagline: DEFAULTS.tagline,
    contactEmail: DEFAULTS.contactEmail,
    supportEmail: DEFAULTS.supportEmail,
  };
}

function createPlatformBrandConfigFile({ slug, brandValues }) {
  return [
    "export type StarterBrandConfig = {",
    "  companyName: string;",
    "  productName: string;",
    "  slug: string;",
    "  tagline: string;",
    "  contactEmail: string;",
    "  supportEmail: string;",
    "};",
    "",
    "export const starterBrandConfig: StarterBrandConfig = {",
    `  companyName: ${JSON.stringify(brandValues.companyName)},`,
    `  productName: ${JSON.stringify(brandValues.productName)},`,
    `  slug: ${JSON.stringify(slug)},`,
    `  tagline: ${JSON.stringify(brandValues.tagline)},`,
    `  contactEmail: ${JSON.stringify(brandValues.contactEmail)},`,
    `  supportEmail: ${JSON.stringify(brandValues.supportEmail)},`,
    "};",
    "",
    "export type StarterShellLogo = {",
    "  src: string;",
    "  width: number;",
    "  height: number;",
    "};",
    "",
    "export type StarterShellBrand = {",
    "  href: string;",
    "  ariaLabel: string;",
    "  alt: string;",
    "  collapsedLogo: StarterShellLogo;",
    "  lightLogo: StarterShellLogo;",
    "  darkLogo: StarterShellLogo;",
    "};",
    "",
    "/**",
    " * Shell brand marks. This file is written once when the app is scaffolded and",
    " * is never regenerated, so swapping in client artwork here survives",
    " * `create-bw-app update` — unlike editing config/shell.ts.",
    " */",
    "export const starterShellBrand: StarterShellBrand = {",
    '  href: "/",',
    "  ariaLabel: `${starterBrandConfig.companyName} public site`,",
    "  alt: starterBrandConfig.companyName,",
    '  collapsedLogo: { src: "/brand/logo-mark.svg", width: 48, height: 48 },',
    '  lightLogo: { src: "/brand/logo-light.svg", width: 176, height: 44 },',
    '  darkLogo: { src: "/brand/logo-dark.svg", width: 176, height: 44 },',
    "};",
    "",
  ].join("\n");
}

export function createPlatformModulesConfigFile(selectedModules) {
  const selected = new Set(selectedModules);
  const orgsEnabled = selected.has("crm") || selected.has("marketing") || selected.has("projects");

  return [
    'export type StarterModuleKey = "core-auth" | "orgs" | "crm" | "marketing" | "projects" | "admin";',
    "",
    "export type StarterModuleConfig = {",
    "  key: StarterModuleKey;",
    "  label: string;",
    "  description: string;",
    "  enabled: boolean;",
    "  packageName: string;",
    "  routeHref?: string;",
    '  placement: "core" | "primary" | "admin" | "hidden";',
    "};",
    "",
    "export const starterModuleConfig: StarterModuleConfig[] = [",
    "  {",
    '    key: "core-auth",',
    '    label: "Core Auth",',
    '    description: "Login, reset-password, callback URLs, and shared auth validation utilities.",',
    "    enabled: true,",
    '    packageName: "@brightweblabs/core-auth",',
    '    placement: "core",',
    "  },",
    "  {",
    '    key: "orgs",',
    '    label: "Organizations",',
    '    description: "Shared organizations, membership, and invitation foundation for CRM, Marketing, and Projects.",',
    `    enabled: ${String(orgsEnabled)},`,
    '    packageName: "@brightweblabs/module-orgs",',
    '    placement: "hidden",',
    "  },",
    "  {",
    '    key: "crm",',
    '    label: "CRM",',
    '    description: "Contacts and CRM server/data layer, with marketing-adjacent operational data stored in Supabase.",',
    `    enabled: ${String(selected.has("crm"))},`,
    '    packageName: "@brightweblabs/module-crm",',
    '    routeHref: "/crm",',
    '    placement: "primary",',
    "  },",
    "  {",
    '    key: "marketing",',
    '    label: "Marketing",',
    '    description: "Consent-first campaigns, segments, analytics, and automated email workflows.",',
    `    enabled: ${String(selected.has("marketing"))},`,
    '    packageName: "@brightweblabs/module-marketing",',
    '    routeHref: "/marketing",',
    '    placement: "primary",',
    "  },",
    "  {",
    '    key: "projects",',
    '    label: "Projects",',
    '    description: "Project portfolio, detail routes, and work-management server logic.",',
    `    enabled: ${String(selected.has("projects"))},`,
    '    packageName: "@brightweblabs/module-projects",',
    '    routeHref: "/projetos",',
    '    placement: "primary",',
    "  },",
    "  {",
    '    key: "admin",',
    '    label: "Admin",',
    '    description: "User role governance, admin tools, and access-control surfaces.",',
    `    enabled: ${String(selected.has("admin"))},`,
    '    packageName: "@brightweblabs/module-admin",',
    '    routeHref: "/admin/users",',
    '    placement: "admin",',
    "  },",
    "];",
    "",
    "export function getEnabledStarterModules() {",
    "  return starterModuleConfig.filter((moduleConfig) => moduleConfig.enabled);",
    "}",
    "",
  ].join("\n");
}

function createEnvFileContent(supabaseRegion) {
  return [
    "NEXT_PUBLIC_APP_URL=http://localhost:3000",
    "PUBLIC_APP_URL=http://localhost:3000",
    "NEXT_PUBLIC_SUPABASE_URL=",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY=",
    "SUPABASE_SECRET_DEFAULT_KEY=",
    `SUPABASE_PROJECT_REGION=${normalizeSupabaseRegion(supabaseRegion) || ""}`,
    "RESEND_API_KEY=",
    "RESEND_WEBHOOK_SECRET=",
    "RESEND_FROM_TRANSACTIONAL=",
    "EMAIL_BRAND_NAME=",
    "EMAIL_BRAND_LOGO_URL=",
    "EMAIL_BRAND_COLOR_CANVAS=",
    "EMAIL_BRAND_COLOR_SURFACE=",
    "EMAIL_BRAND_COLOR_HEADER=",
    "EMAIL_BRAND_COLOR_HEADER_TEXT=",
    "EMAIL_BRAND_COLOR_HEADER_MUTED_TEXT=",
    "EMAIL_BRAND_COLOR_ACCENT=",
    "EMAIL_BRAND_COLOR_TEXT=",
    "EMAIL_BRAND_COLOR_MUTED_TEXT=",
    "EMAIL_BRAND_COLOR_BORDER=",
    "EMAIL_BRAND_COLOR_PANEL=",
    "EMAIL_BRAND_COLOR_BUTTON=",
    "EMAIL_BRAND_COLOR_BUTTON_TEXT=",
    "EMAIL_BRAND_COLOR_WARNING=",
    "RESEND_FROM_MARKETING=",
    "RESEND_FROM_EMAIL=",
    "RESEND_FROM_NAME=",
    "MARKETING_FROM_EMAIL=",
    "MARKETING_FROM_NAME=BrightWeb",
    "MARKETING_WORKER_SECRET=",
    "CONTACT_TO_EMAIL=",
    "MARKETING_TEST_EMAIL=",
    "",
  ].join("\n");
}

function createGitignore() {
  return [
    "# See https://help.github.com/articles/ignoring-files/ for more about ignoring files.",
    "",
    "# dependencies",
    "/node_modules",
    "/.pnp",
    ".pnp.*",
    ".yarn/*",
    "!.yarn/patches",
    "!.yarn/plugins",
    "!.yarn/releases",
    "!.yarn/versions",
    "",
    "# testing",
    "/coverage",
    "",
    "# next.js",
    "/.next/",
    "/out/",
    "",
    "# production",
    "/build",
    "",
    "# misc",
    ".DS_Store",
    "*.pem",
    "",
    "# debug",
    "npm-debug.log*",
    "yarn-debug.log*",
    "yarn-error.log*",
    ".pnpm-debug.log*",
    "",
    "# env files",
    ".env*",
    "",
    "# vercel",
    ".vercel",
    "",
    "# typescript",
    "*.tsbuildinfo",
    "next-env.d.ts",
    "",
  ].join("\n");
}

function getPlatformStarterRoutes(selectedModules) {
  return [
    "/login",
    "/forgot-password",
    "/reset-password",
    "/account",
    "/dashboard",
    ...selectedModules.flatMap((moduleKey) => {
      if (moduleKey === "crm") return ["/crm"];
      if (moduleKey === "marketing") return ["/marketing"];
      if (moduleKey === "projects") return ["/projetos", "/account/projetos"];
      if (moduleKey === "admin") return ["/admin/users"];
      return [];
    }),
  ];
}

function getSiteStarterRoutes() {
  return [];
}

function createPlatformReadme({
  slug,
  selectedModules,
  workspaceMode,
  packageManager,
  dbInstallPlan,
  supabaseRegion,
}) {
  const moduleLines = SELECTABLE_MODULES.map((moduleDefinition) => {
    const enabled = selectedModules.includes(moduleDefinition.key);
    return `- ${moduleDefinition.key}: ${enabled ? "enabled" : "disabled"}`;
  });
  const resolvedDbStackLines = dbInstallPlan.resolvedOrder.map((moduleKey) => `- ${getModuleLabel(moduleKey)}`);
  const dependencyNotes = dbInstallPlan.notes.map((note) => `- ${note}`);

  const localSteps = workspaceMode
    ? [
        "1. Review `.env.local` and fill in real service credentials.",
        "2. Run `pnpm install` from the BrightWeb workspace root.",
        "3. Link the Supabase project and run `supabase db push` from this app.",
        "4. Run `bw admin create --email you@example.com` to create the first administrator.",
        `5. Run \`pnpm --filter ${slug} dev\`.`,
      ]
    : [
        "1. Review `.env.local` and fill in real service credentials.",
        `2. Run \`${packageManager} install\`.`,
        "3. Link the Supabase project and run `supabase db push`.",
        "4. Run `bw admin create --email you@example.com` to create the first administrator.",
        `5. Run \`${packageManager} dev\`.`,
      ];

  return [
    `# ${titleizeSlug(slug)}`,
    "",
    `Project scaffolded with ${CLI_DISPLAY_NAME}.`,
    "",
    "## Local setup",
    "",
    ...localSteps,
    "",
    "## Enabled modules",
    "",
    ...moduleLines,
    "",
    "## Resolved database stack",
    "",
    ...resolvedDbStackLines,
    "",
    ...(workspaceMode
      ? []
      : [
          "Bundled Supabase SQL migrations live under `supabase/modules/<module>/migrations`.",
          "",
        ]),
    ...(dependencyNotes.length > 0
      ? [
          "## Dependency notes",
          "",
          ...dependencyNotes,
          "",
        ]
      : []),
    "## First administrator",
    "",
    "Run `bw admin create --email you@example.com` after the generated migrations and `.env.local` values are in place.",
    "The command refuses projects that already contain an admin unless `--force` is explicit, refuses to promote an existing Auth user, never accepts a password, and sends the new user through the Core Auth `/reset-password` flow.",
    "",
    "## Function region",
    "",
    regionSetupNote(supabaseRegion),
    "Keep `SUPABASE_PROJECT_REGION` current if the Supabase project is replaced, then run `bw doctor --deployment-url https://your-app.example` to compare it with the deployed Vercel Function region.",
    "",
    "## Package mounts",
    "",
    ...getPlatformStarterRoutes(selectedModules).map((route) => `- \`${route}\``),
    "",
    "## AI handoff",
    "",
    "- `AGENTS.md`",
    "- `docs/ai/README.md`",
    "- `docs/ai/examples.md`",
    "- `docs/ai/app-context.json`",
    "",
  ].join("\n");
}

function createSiteReadme({ slug, workspaceMode, packageManager }) {
  const localSteps = workspaceMode
    ? [
        "1. Run `pnpm install` from the BrightWeb workspace root.",
        `2. Run \`pnpm --filter ${slug} dev\`.`,
      ]
    : [
        `1. Run \`${packageManager} install\`.`,
        `2. Run \`${packageManager} dev\`.`,
      ];

  return [
    `# ${titleizeSlug(slug)}`,
    "",
    `Site scaffolded with ${CLI_DISPLAY_NAME}.`,
    "",
    "## Stack",
    "",
    "- Next.js App Router",
    "- Tailwind CSS v4",
    "- App-owned settings and theme tokens",
    "",
    "## Local setup",
    "",
    ...localSteps,
    "",
    "## Package mounts",
    "",
    ...getSiteStarterRoutes().map((route) => `- \`${route}\``),
    "",
    "This thin scaffold intentionally ships no feature page. Add routes only as thin mounts of package-owned surfaces.",
    "",
    "## AI handoff",
    "",
    "- `AGENTS.md`",
    "- `docs/ai/README.md`",
    "- `docs/ai/examples.md`",
    "- `docs/ai/app-context.json`",
    "",
  ].join("\n");
}

export function createAppContextFile({
  slug,
  template,
  selectedModules = [],
  dbInstallPlan = { resolvedOrder: [] },
}) {
  if (template === "site") {
    return `${JSON.stringify(
      {
        schemaVersion: 1,
        template: "site",
        app: {
          slug,
          name: titleizeSlug(slug),
        },
        docs: {
          agentGuide: "AGENTS.md",
          routingGuide: "docs/ai/README.md",
          setupGuide: "README.md",
          examples: "docs/ai/examples.md",
        },
        paths: {
          readFirst: [
            "AGENTS.md",
            "docs/ai/README.md",
            "README.md",
            "config/site.ts",
            "app/globals.css",
          ],
          appRoutesRoot: "app",
          configRoot: "config",
        },
        starterRoutes: getSiteStarterRoutes(),
        ownership: {
          ...fileOwnership({ template: "site" }),
          packageOwned: [],
        },
        agentRules: {
          keepRoutesAsThinPackageMounts: true,
          doNotAddFeatureOrLibraryCodeToTheApp: true,
        },
      },
      null,
      2,
    )}\n`;
  }

  return `${JSON.stringify(
    {
      schemaVersion: 1,
      template: "platform",
      app: {
        slug,
        name: titleizeSlug(slug),
      },
      modules: {
        enabled: selectedModules,
        resolvedDatabaseStack: dbInstallPlan.resolvedOrder,
      },
      docs: {
        agentGuide: "AGENTS.md",
        routingGuide: "docs/ai/README.md",
        setupGuide: "README.md",
        examples: "docs/ai/examples.md",
      },
      paths: {
        readFirst: [
          "AGENTS.md",
          "docs/ai/README.md",
          "README.md",
          "app/globals.css",
          "app/theme.css",
          "config/brand.ts",
          "config/modules.ts",
          "config/shell.ts",
          "config/shell.overrides.ts",
          ".env.local",
        ],
        appRoutesRoot: "app",
        configRoot: "config",
        brandAssetsRoot: "public/brand",
      },
      starterRoutes: getPlatformStarterRoutes(selectedModules),
      ownership: {
        ...fileOwnership({ template: "platform", modules: selectedModules }),
        packageOwned: [
          ...CORE_PACKAGES,
          ...(selectedModules.includes("crm") || selectedModules.includes("marketing") || selectedModules.includes("projects") ? [ORGS_PACKAGE_NAME] : []),
          ...SELECTABLE_MODULES
            .filter((moduleDefinition) => selectedModules.includes(moduleDefinition.key))
            .map((moduleDefinition) => moduleDefinition.packageName),
        ],
      },
      agentRules: {
        checkModulesBeforeEditing: true,
        keepRoutesAsThinPackageMounts: true,
        moveFeatureAndLibraryCodeToPackages: true,
      },
    },
    null,
    2,
  )}\n`;
}

export function createPackageJson({
  slug,
  dependencyMode,
  selectedModules,
  versionMap,
  template,
}) {
  if (template === "site") {
    return {
      name: slug,
      private: true,
      version: "0.0.0",
      scripts: {
        dev: "next dev",
        build: "next build",
        start: "next start",
        lint: "tsc --noEmit",
      },
      dependencies: sortObjectKeys({
        "geist": versionMap.geist,
        "next": versionMap.next,
        "react": versionMap.react,
        "react-dom": versionMap["react-dom"],
      }),
      devDependencies: sortObjectKeys({
        "@tailwindcss/postcss": versionMap["@tailwindcss/postcss"],
        "@types/node": versionMap["@types/node"],
        "@types/react": versionMap["@types/react"],
        "@types/react-dom": versionMap["@types/react-dom"],
        "tailwindcss": versionMap.tailwindcss,
        "typescript": versionMap.typescript,
      }),
    };
  }

  const internalDependencyVersion = (packageName) =>
    dependencyMode === "workspace" ? "workspace:*" : versionMap[packageName];

  const dependencies = {
    "@brightweblabs/app-shell": internalDependencyVersion("@brightweblabs/app-shell"),
    "@brightweblabs/core-auth": internalDependencyVersion("@brightweblabs/core-auth"),
    "@brightweblabs/infra": internalDependencyVersion("@brightweblabs/infra"),
    "@brightweblabs/theme": internalDependencyVersion("@brightweblabs/theme"),
    "@brightweblabs/ui": internalDependencyVersion("@brightweblabs/ui"),
    "geist": versionMap.geist,
    "lucide-react": versionMap["lucide-react"],
    "next": versionMap.next,
    "react": versionMap.react,
    "react-dom": versionMap["react-dom"],
  };

  for (const moduleDefinition of SELECTABLE_MODULES) {
    if (selectedModules.includes(moduleDefinition.key)) {
      dependencies[moduleDefinition.packageName] = internalDependencyVersion(moduleDefinition.packageName);
    }
  }
  if (selectedModules.includes("crm") || selectedModules.includes("marketing") || selectedModules.includes("projects")) {
    dependencies[ORGS_PACKAGE_NAME] = internalDependencyVersion(ORGS_PACKAGE_NAME);
  }

  return {
    name: slug,
    private: true,
    version: "0.0.0",
    scripts: {
      dev: "next dev",
      build: "next build --webpack",
      start: "next start",
      lint: "tsc --noEmit",
    },
    dependencies: sortObjectKeys(dependencies),
    devDependencies: sortObjectKeys({
      "@tailwindcss/postcss": versionMap["@tailwindcss/postcss"],
      "@types/node": versionMap["@types/node"],
      "@types/react": versionMap["@types/react"],
      "@types/react-dom": versionMap["@types/react-dom"],
      tailwindcss: versionMap.tailwindcss,
      typescript: versionMap.typescript,
    }),
  };
}

export function createNextConfig({ template, selectedModules }) {
  if (template === "site") {
    return [
      'import type { NextConfig } from "next";',
      "",
      "const nextConfig: NextConfig = {};",
      "",
      "export default nextConfig;",
      "",
    ].join("\n");
  }

  const transpilePackages = [...CORE_PACKAGES];
  // Barrel entry points whose unused exports Next should skip, so a page only
  // loads the components it renders.
  const optimizePackageImports = [
    "@brightweblabs/app-shell",
    "@brightweblabs/core-auth/ui",
    "@brightweblabs/ui",
  ];
  if (selectedModules.includes("crm") || selectedModules.includes("marketing") || selectedModules.includes("projects")) {
    transpilePackages.push(ORGS_PACKAGE_NAME);
    optimizePackageImports.push(`${ORGS_PACKAGE_NAME}/ui`);
  }

  for (const moduleDefinition of SELECTABLE_MODULES) {
    if (selectedModules.includes(moduleDefinition.key)) {
      transpilePackages.push(moduleDefinition.packageName);
      optimizePackageImports.push(`${moduleDefinition.packageName}/ui`);
    }
  }

  return [
    'import type { NextConfig } from "next";',
    "",
    "const nextConfig: NextConfig = {",
    "  transpilePackages: [",
    ...transpilePackages.map((packageName) => `    "${packageName}",`),
    "  ],",
    "  experimental: {",
    "    // Load only the components a page uses from these entry points.",
    "    optimizePackageImports: [",
    ...optimizePackageImports.map((entryPoint) => `      "${entryPoint}",`),
    "    ],",
    "  },",
    "};",
    "",
    "export default nextConfig;",
    "",
  ].join("\n");
}

export async function createPlatformGlobalsCss(selectedModules) {
  const template = await fs.readFile(path.join(TEMPLATE_ROOT, "base", "app", "globals.css"), "utf8");
  const sourcePackages = [
    "@brightweblabs/ui",
    "@brightweblabs/app-shell",
    "@brightweblabs/core-auth",
    ...SELECTABLE_MODULES
      .filter((moduleDefinition) => selectedModules.includes(moduleDefinition.key))
      .map((moduleDefinition) => moduleDefinition.packageName),
  ];
  const sourceBlock = [
    "/* BRIGHTWEB_SOURCES_START */",
    ...sourcePackages.map((packageName) => `@source "../node_modules/${packageName}/src";`),
    "/* BRIGHTWEB_SOURCES_END */",
  ].join("\n");

  return template.replace(
    /\/\* BRIGHTWEB_SOURCES_START \*\/[\s\S]*?\/\* BRIGHTWEB_SOURCES_END \*\//,
    sourceBlock,
  );
}

export function createShellConfig(selectedModules) {
  const importLines = [];
  const registrationLines = [];

  if (selectedModules.includes("crm") || selectedModules.includes("marketing") || selectedModules.includes("projects")) {
    importLines.push('import { orgsModuleRegistration } from "@brightweblabs/module-orgs/registration";');
    registrationLines.push('  if (enabled.has("orgs")) registrations.push(orgsModuleRegistration);');
  }

  if (selectedModules.includes("admin")) {
    importLines.push('import { adminModuleRegistration } from "@brightweblabs/module-admin/registration";');
    registrationLines.push('  if (enabled.has("admin")) registrations.push(adminModuleRegistration);');
  }

  if (selectedModules.includes("crm")) {
    importLines.push('import { crmModuleRegistration } from "@brightweblabs/module-crm/registration";');
    registrationLines.push('  if (enabled.has("crm")) registrations.push(crmModuleRegistration);');
  }

  if (selectedModules.includes("marketing")) {
    importLines.push('import { marketingModuleRegistration } from "@brightweblabs/module-marketing/registration";');
    registrationLines.push('  if (enabled.has("marketing")) registrations.push(marketingModuleRegistration);');
  }

  if (selectedModules.includes("projects")) {
    importLines.push('import { projectsModuleRegistration } from "@brightweblabs/module-projects/registration";');
    registrationLines.push('  if (enabled.has("projects")) registrations.push(projectsModuleRegistration);');
  }
  return [
    "// MANAGED BY BRIGHTWEB — regenerated by create-bw-app update; put customizations in config/shell.overrides.ts",
    'import { LayoutDashboard, Wrench } from "lucide-react";',
    "import {",
    "  applyShellRegistrationOverrides,",
    "  buildClientAppShellRegistration,",
    "  resolveClientAppShellConfig,",
    "  type ClientAppShellRegistration,",
    "  type ShellContextualAction,",
    "  type ShellModuleRegistration,",
    '} from "@brightweblabs/app-shell";',
    ...importLines,
    'import { starterShellBrand } from "./brand";',
    'import { getEnabledStarterModules } from "./modules";',
    'import { additionalShellModules, shellRegistrationOverrides } from "./shell.overrides";',
    "",
    "const dashboardModuleRegistration: ShellModuleRegistration<ShellContextualAction> = {",
    '  key: "dashboard",',
    '  placement: "primary",',
    '  navItems: [{ href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, visibility: "staff" }],',
    '  toolbarRoutes: [{ surface: "dashboard", match: { exact: ["/dashboard"] } }],',
    "};",
    "",
    "function getStarterModuleRegistrations() {",
    '  const enabled = new Set(getEnabledStarterModules().map((moduleConfig) => moduleConfig.key));',
    "  const registrations: ShellModuleRegistration<ShellContextualAction>[] = [dashboardModuleRegistration];",
    "",
    ...registrationLines,
    "",
    "  // App-owned surfaces. Declared in config/shell.overrides.ts because",
    "  // applyShellRegistrationOverrides can only transform existing",
    "  // registrations, and this file is regenerated by create-bw-app update.",
    "  registrations.push(...additionalShellModules);",
    "",
    "  return registrations;",
    "}",
    "",
    "export function getStarterShellConfig(viewer = { isAdmin: true, isStaff: true }) {",
    "  const enabledModules = getEnabledStarterModules();",
    "  const modules = applyShellRegistrationOverrides(",
    "    getStarterModuleRegistrations(),",
    "    shellRegistrationOverrides,",
    "  );",
    "  const shellRegistration: ClientAppShellRegistration<ShellContextualAction> = {",
    "    // Logos and the home href live in config/brand.ts, which is written once",
    "    // at scaffold time and never regenerated — so rebranding survives update.",
    "    brand: starterShellBrand,",
    "    toolsSection: {",
    '      key: "tools",',
    '      label: "Ferramentas",',
    "      icon: Wrench,",
    "      collapsedHref: additionalShellModules[0]?.navItems?.[0]?.href",
    '        ?? enabledModules.find((moduleConfig) => moduleConfig.routeHref)?.routeHref ?? "/",',
    "    },",
    "    modules,",
    "  };",
    "",
    "  const builtRegistration = buildClientAppShellRegistration(shellRegistration);",
    "  const shellPreview = resolveClientAppShellConfig(builtRegistration.shellConfig, viewer);",
    "",
    "  return {",
    "    enabledModules,",
    "    shellConfig: builtRegistration.shellConfig,",
    "    shellPreview,",
    "    toolbarRoutes: builtRegistration.toolbarRoutes,",
    "    toolbarActions: builtRegistration.toolbarActions,",
    "    dashboardContributions: builtRegistration.dashboardContributions,",
    "  };",
    "}",
    "",
  ].join("\n");
}

export function createModuleToolbarControlsConfig(selectedModules) {
  const imports = [];
  const entries = [];

  if (selectedModules.includes("admin")) {
    imports.push('import { AdminToolbarControls } from "@brightweblabs/module-admin/ui";');
    entries.push('  "admin-users": () => <AdminToolbarControls />,');
  }
  if (selectedModules.includes("crm")) {
    imports.push('import { CrmToolbarControls } from "@brightweblabs/module-crm/ui";');
    entries.push('  crm: () => <CrmToolbarControls />,');
  }
  if (selectedModules.includes("projects")) {
    imports.push('import { ProjectBoardToolbarControls, ProjectsToolbarControls } from "@brightweblabs/module-projects/ui";');
    entries.push('  projects: (viewer) => <ProjectsToolbarControls viewer={viewer} />,');
    entries.push('  "project-board": () => <ProjectBoardToolbarControls />,');
  }
  if (selectedModules.includes("marketing")) {
    imports.push('import { MarketingToolbarControls } from "@brightweblabs/module-marketing/ui";');
    entries.push('  marketing: () => <MarketingToolbarControls />,');
  }

  return [
    '"use client";',
    "",
    'import type { ReactNode } from "react";',
    'import { resolveShellToolbarSurface, type ShellToolbarRouteConfig, type ShellToolbarSurface } from "@brightweblabs/app-shell";',
    "// MANAGED BY BRIGHTWEB — regenerated when modules are added, removed, or updated.",
    ...imports,
    "",
    "type ModuleToolbarViewer = { isAdmin: boolean };",
    "",
    "const toolbarControlBySurface: Partial<Record<ShellToolbarSurface, (viewer: ModuleToolbarViewer) => ReactNode>> = {",
    ...entries,
    "};",
    "",
    "export function getModuleToolbarControls(pathname: string, toolbarRoutes: ShellToolbarRouteConfig[], viewer: ModuleToolbarViewer) {",
    "  const surface = resolveShellToolbarSurface(pathname, toolbarRoutes);",
    "  return surface ? toolbarControlBySurface[surface]?.(viewer) ?? null : null;",
    "}",
    "",
  ].join("\n");
}

function createOrganizationRoute(methods, enabled) {
  const lines = ['export const dynamic = "force-dynamic";', ""];
  for (const { method, handler, context = false, packageName = "@brightweblabs/module-orgs" } of methods) {
    if (enabled) {
      lines.push(
        `export async function ${method}(request: Request${context ? ', context: { params: Promise<{ id: string }> }' : ""}) {`,
        `  const { ${handler} } = await import("${packageName}");`,
        `  return ${handler}(request${context ? ", context" : ""});`,
        "}",
        "",
      );
    } else {
      lines.push(
        `export async function ${method}(_request: Request${context ? ', _context: { params: Promise<{ id: string }> }' : ""}) {`,
        '  return new Response(null, { status: 404 });',
        "}",
        "",
      );
    }
  }
  return lines.join("\n");
}

export function createOptionalModuleRouteFiles(selectedModules) {
  const adminEnabled = selectedModules.includes("admin");
  const crmEnabled = selectedModules.includes("crm");
  const orgsEnabled = selectedModules.includes("orgs")
    || crmEnabled
    || selectedModules.includes("marketing")
    || selectedModules.includes("projects");
  const dependencyImports = [
    'import { requireServerUserAccess } from "@brightweblabs/core-auth/server";',
    'import type { InvitationHttpDependencies } from "@brightweblabs/core-auth/routes";',
    'import { requireServiceRoleClient } from "@brightweblabs/infra/server";',
  ];

  if (adminEnabled) {
    dependencyImports.push(
      'import { acceptAdminUserInvitation, getAdminUserInvitationDetails, registerUserFromAdminInvitation } from "@brightweblabs/module-admin";',
    );
  }
  if (orgsEnabled) {
    dependencyImports.push(
      'import { acceptOrganizationInvitation, getOrganizationInvitationDetails, registerUserFromOrganizationInvitation } from "@brightweblabs/module-orgs";',
    );
  }
  if (crmEnabled) {
    dependencyImports.push(
      'import { ensureCrmContactForProfile } from "@brightweblabs/module-crm";',
    );
  }

  const invitationDependencies = adminEnabled && orgsEnabled && crmEnabled
    ? [
      'import { requireServerUserAccess } from "@brightweblabs/core-auth/server";',
      'import { requireServiceRoleClient } from "@brightweblabs/infra/server";',
      "import {",
      "  acceptAdminUserInvitation,",
      "  getAdminUserInvitationDetails,",
      "  registerUserFromAdminInvitation,",
      '} from "@brightweblabs/module-admin";',
      'import { ensureCrmContactForProfile } from "@brightweblabs/module-crm";',
      "import {",
      "  acceptOrganizationInvitation,",
      "  getOrganizationInvitationDetails,",
      "  registerUserFromOrganizationInvitation,",
      '} from "@brightweblabs/module-orgs";',
      "",
      "export const invitationHttpDependencies = {",
      "  getServiceClient: requireServiceRoleClient,",
      "  getAccess: requireServerUserAccess,",
      "  getOrganizationInvitation: getOrganizationInvitationDetails,",
      "  getAdminInvitation: getAdminUserInvitationDetails,",
      "  registerOrganizationInvitation: (client: never, input: {",
      "    invitationId: string;",
      "    firstName: string;",
      "    lastName: string;",
      "    password: string;",
      "  }) => registerUserFromOrganizationInvitation(client, {",
      "    ...input,",
      "    ensureCrmContactForProfile,",
      "  }),",
      "  registerAdminInvitation: registerUserFromAdminInvitation,",
      "  acceptAdminInvitation: acceptAdminUserInvitation,",
      "  acceptOrganizationInvitation: (client: never, input: {",
      "    invitationId: string;",
      "    profileId: string;",
      "    userEmail: string;",
      "  }) => acceptOrganizationInvitation(client, {",
      "    ...input,",
      "    ensureCrmContactForProfile,",
      "  }),",
      "};",
      "",
    ].join("\n")
    : [
    ...dependencyImports,
    "",
    ...(!adminEnabled ? [
      "const getAdminUserInvitationDetails = async (_client: never, _invitationId: string) => null;",
      'const registerUserFromAdminInvitation = async (_client: never, _input: unknown): Promise<never> => { throw new Error("INVITATION_NOT_FOUND"); };',
    ] : []),
    ...(!orgsEnabled ? [
      "const getOrganizationInvitationDetails = async (_client: never, _invitationId: string) => null;",
      'const registerUserFromOrganizationInvitation = async (_client: never, _input: unknown): Promise<never> => { throw new Error("INVITATION_NOT_FOUND"); };',
      'const acceptOrganizationInvitation = async (_client: never, _input: unknown): Promise<never> => { throw new Error("Convite não encontrado."); };',
    ] : []),
    ...(!crmEnabled ? [
      "const ensureCrmContactForProfile = undefined;",
    ] : []),
    (!adminEnabled || !orgsEnabled || !crmEnabled) ? "" : null,
    "export const invitationHttpDependencies = {",
    "  getServiceClient: requireServiceRoleClient,",
    "  getAccess: requireServerUserAccess,",
    "  getOrganizationInvitation: getOrganizationInvitationDetails,",
    "  getAdminInvitation: getAdminUserInvitationDetails,",
    "  registerOrganizationInvitation: (client: never, input: {",
    "    invitationId: string;",
    "    firstName: string;",
    "    lastName: string;",
    "    password: string;",
    "  }) => registerUserFromOrganizationInvitation(client, {",
    "    ...input,",
    "    ensureCrmContactForProfile,",
    "  }),",
    "  registerAdminInvitation: registerUserFromAdminInvitation,",
    ...(adminEnabled ? ["  acceptAdminInvitation: acceptAdminUserInvitation,"] : []),
    "  acceptOrganizationInvitation: (client: never, input: {",
    "    invitationId: string;",
    "    profileId: string;",
    "    userEmail: string;",
    "  }) => acceptOrganizationInvitation(client, {",
    "    ...input,",
    "    ensureCrmContactForProfile,",
    "  }),",
    "} satisfies InvitationHttpDependencies;",
    "",
    ].filter((line) => line !== null).join("\n");

  return assertGeneratedFileInventory({
    "app/api/invitations/_dependencies.ts": invitationDependencies,
    "app/api/organizations/route.ts": createOrganizationRoute([
      crmEnabled
        ? { method: "POST", handler: "handleCrmOrganizationsPostRequest", packageName: "@brightweblabs/module-crm" }
        : { method: "POST", handler: "handleOrganizationsPostRequest" },
    ], orgsEnabled),
    "app/api/organizations/[id]/route.ts": createOrganizationRoute([
      crmEnabled
        ? { method: "PATCH", handler: "handleCrmOrganizationPatchRequest", packageName: "@brightweblabs/module-crm", context: true }
        : { method: "PATCH", handler: "handleOrganizationPatchRequest", context: true },
      { method: "DELETE", handler: "handleOrganizationDeleteRequest", context: true },
    ], orgsEnabled),
    "app/api/organizations/[id]/invitations/route.ts": createOrganizationRoute([
      { method: "GET", handler: "handleOrganizationInvitationsGetRequest", context: true },
      crmEnabled
        ? { method: "POST", handler: "handleCrmOrganizationInvitationsPostRequest", packageName: "@brightweblabs/module-crm", context: true }
        : { method: "POST", handler: "handleOrganizationInvitationsPostRequest", context: true },
    ], orgsEnabled),
    "app/api/organizations/[id]/invitations/[invitationId]/route.ts": orgsEnabled
      ? [
        'export const dynamic = "force-dynamic";',
        "",
        "export async function POST(",
        "  request: Request,",
        "  context: { params: Promise<{ id: string; invitationId: string }> },",
        ") {",
        '  const { handleOrganizationInvitationResendRequest } = await import("@brightweblabs/module-orgs");',
        "  return handleOrganizationInvitationResendRequest(request, context);",
        "}",
        "",
        "export async function DELETE(",
        "  request: Request,",
        "  context: { params: Promise<{ id: string; invitationId: string }> },",
        ") {",
        '  const { handleOrganizationInvitationDeleteRequest } = await import("@brightweblabs/module-orgs");',
        "  return handleOrganizationInvitationDeleteRequest(request, context);",
        "}",
        "",
      ].join("\n")
      : [
        'export const dynamic = "force-dynamic";',
        "",
        'type RouteContext = { params: Promise<{ id: string; invitationId: string }> };',
        "",
        "export async function POST(_request: Request, _context: RouteContext) {",
        "  return new Response(null, { status: 404 });",
        "}",
        "",
        "export async function DELETE(_request: Request, _context: RouteContext) {",
        "  return new Response(null, { status: 404 });",
        "}",
        "",
      ].join("\n"),
    "app/api/organizations/[id]/members/[profileId]/route.ts": orgsEnabled
      ? [
        'export const dynamic = "force-dynamic";',
        'export { handleOrganizationMemberPatchRequest as PATCH, handleOrganizationMemberDeleteRequest as DELETE } from "@brightweblabs/module-orgs";',
        "",
      ].join("\n")
      : [
        'export const dynamic = "force-dynamic";',
        "",
        "type RouteContext = { params: Promise<{ id: string; profileId: string }> };",
        "",
        "export async function PATCH(_request: Request, _context: RouteContext) {",
        "  return new Response(null, { status: 404 });",
        "}",
        "",
        "export async function DELETE(_request: Request, _context: RouteContext) {",
        "  return new Response(null, { status: 404 });",
        "}",
        "",
      ].join("\n"),
  }, MODULE_SELECTED_FILES, "Module-selected routes");
}

/** The same module-aware outputs drive initial scaffolding and every topology refresh. */
export async function createManagedPlatformFiles({ slug, selectedModules, dbInstallPlan }) {
  return assertGeneratedFileInventory({
    "next.config.ts": createNextConfig({ template: "platform", selectedModules }),
    "app/globals.css": await createPlatformGlobalsCss(selectedModules),
    "config/module-toolbar-controls.tsx": createModuleToolbarControlsConfig(selectedModules),
    "config/modules.ts": createPlatformModulesConfigFile(selectedModules),
    "config/shell.ts": createShellConfig(selectedModules),
    ...createOptionalModuleRouteFiles(selectedModules),
    "docs/ai/app-context.json": createAppContextFile({ slug, template: "platform", selectedModules, dbInstallPlan }),
  }, MANAGED_PLATFORM_FILES, "Managed platform files");
}

function createSiteConfigFile(slug) {
  const siteName = titleizeSlug(slug);

  return [
    "export const siteConfig = {",
    `  name: "${siteName}",`,
    '  description: "A refined BrightWeb site starter built with Next.js and Tailwind CSS.",',
    '  eyebrow: "BrightWeb Site Starter",',
    '  primaryCta: { label: "Start a project", href: "mailto:hello@example.com" },',
    '  secondaryCta: { label: "See the build notes", href: "#process" },',
    "};",
    "",
  ].join("\n");
}

async function copyDirectory(sourceDir, targetDir) {
  await fs.cp(sourceDir, targetDir, { recursive: true });
}

async function copyFileIfPresent(sourcePath, targetPath) {
  if (!(await pathExists(sourcePath))) {
    return;
  }

  await ensureDirectory(path.dirname(targetPath));
  await fs.copyFile(sourcePath, targetPath);
}

export async function ensureDirectory(targetDir) {
  await fs.mkdir(targetDir, { recursive: true });
}

function createGeneratedSupabaseConfig(projectId) {
  return [
    `project_id = "${projectId}"`,
    "",
    "[db]",
    "major_version = 17",
    "",
    "[db.migrations]",
    "enabled = true",
    'schema_paths = []',
    "",
    "[db.seed]",
    "enabled = false",
    'sql_paths = []',
    "",
  ].join("\n");
}

function createScopedDbModuleRegistry(registry, moduleKeys) {
  return {
    modules: Object.fromEntries(
      moduleKeys
        .map((moduleKey) => [moduleKey, registry.modules?.[moduleKey]])
        .filter(([, moduleConfig]) => Boolean(moduleConfig)),
    ),
  };
}

async function writeClientStack(baseRoot, slug, dbInstallPlan, options = {}) {
  const generatedInWorkspaceMode = options.workspaceMode === true;
  const clientDir = path.join(baseRoot, "supabase", "clients", slug);
  const stackPath = path.join(clientDir, "stack.json");
  const migrationsDir = path.join(clientDir, "migrations");
  const enabledModules = dbInstallPlan.resolvedOrder;

  if (await pathExists(stackPath)) {
    throw new Error(`Client stack already exists: ${stackPath}`);
  }

  await ensureDirectory(migrationsDir);
  await fs.writeFile(path.join(migrationsDir, ".gitkeep"), "", "utf8");
  await fs.writeFile(
    stackPath,
    `${JSON.stringify(
      {
        client: {
          slug,
          label: titleizeSlug(slug),
        },
        historyMode: "greenfield-modular",
        futureMode: "forward-only-modular",
        enabledModules,
        infrastructure: {
          supabaseRegion: normalizeSupabaseRegion(options.supabaseRegion),
          vercelRegion: nearestVercelRegion(options.supabaseRegion),
        },
        clientMigrationPath: `supabase/clients/${slug}/migrations`,
        notes: [
          generatedInWorkspaceMode
            ? "Generated by create-bw-app in workspace mode."
            : "Generated by create-bw-app in published mode.",
          `Selected app modules: ${dbInstallPlan.selectedLabels.length > 0 ? dbInstallPlan.selectedLabels.join(", ") : "none"}.`,
          `Resolved database stack: ${enabledModules.map((moduleKey) => getModuleLabel(moduleKey)).join(" -> ")}.`,
          "Platform always resolves to the Core + Admin database baseline; selecting Admin only controls whether the Admin package mount and wiring are scaffolded.",
          "The database install order is resolved from supabase/module-registry.json.",
        ],
      },
      null,
      2,
    )}\n`,
  );
}

async function writeSupabaseCliMigrations({ targetDir, dbInstallPlan }) {
  const targetSupabaseDir = path.join(targetDir, "supabase");
  const targetMigrationsDir = path.join(targetSupabaseDir, "migrations");

  await ensureDirectory(targetMigrationsDir);
  await fs.writeFile(path.join(targetSupabaseDir, "config.toml"), createGeneratedSupabaseConfig(path.basename(targetDir)), "utf8");

  const sources = [];
  for (const moduleKey of dbInstallPlan.resolvedOrder) {
    const sourceModuleDir = path.join(TEMPLATE_SUPABASE_ROOT, "modules", moduleKey, "migrations");
    if (!(await pathExists(sourceModuleDir))) {
      continue;
    }

    const fileNames = (await fs.readdir(sourceModuleDir))
      .filter((fileName) => fileName.endsWith(".sql"))
      .sort();

    for (const fileName of fileNames) {
      sources.push({ moduleKey, fileName, sourcePath: path.join(sourceModuleDir, fileName) });
    }
  }
  for (const [index, source] of orderFreshMigrationSources(sources).entries()) {
    const targetFileName = `${String(index + 1).padStart(4, "0")}_${source.moduleKey}__${source.fileName}`;
    await fs.copyFile(source.sourcePath, path.join(targetMigrationsDir, targetFileName));
  }
}

async function writeBundledSupabaseBaseline({
  targetDir,
  slug,
  dbInstallPlan,
  registry,
  supabaseRegion,
}) {
  const shippedModuleKeys = dbInstallPlan.resolvedOrder;
  if (shippedModuleKeys.length === 0) {
    return;
  }

  const targetSupabaseDir = path.join(targetDir, "supabase");
  const targetModulesDir = path.join(targetSupabaseDir, "modules");
  const scopedRegistry = createScopedDbModuleRegistry(registry, shippedModuleKeys);

  await ensureDirectory(targetModulesDir);
  await copyFileIfPresent(path.join(TEMPLATE_SUPABASE_ROOT, "README.md"), path.join(targetSupabaseDir, "README.md"));
  await copyFileIfPresent(
    path.join(TEMPLATE_SUPABASE_ROOT, "clients", "README.md"),
    path.join(targetSupabaseDir, "clients", "README.md"),
  );
  await fs.writeFile(
    path.join(targetSupabaseDir, "module-registry.json"),
    `${JSON.stringify(scopedRegistry, null, 2)}\n`,
    "utf8",
  );

  for (const moduleKey of shippedModuleKeys) {
    await copyDirectory(
      path.join(TEMPLATE_SUPABASE_ROOT, "modules", moduleKey),
      path.join(targetModulesDir, moduleKey),
    );
  }

  await writeClientStack(targetDir, slug, dbInstallPlan, { supabaseRegion });
  await writeSupabaseCliMigrations({ targetDir, dbInstallPlan });
}

export async function runInstall(command, cwd, { updateLockfile = false } = {}) {
  // Explicit upgrades change dependency inputs and must reconcile their lockfile,
  // including in CI. Ordinary/scaffold installs retain the caller's policy.
  const args = ["install"];
  if (command === "pnpm" && updateLockfile) args.push("--no-frozen-lockfile");
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: "inherit",
      shell: process.platform === "win32",
    });

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`Install command failed with exit code ${code ?? "unknown"}.`));
    });
  });
}

function renderPlanSummary({
  targetDir,
  dependencyMode,
  selectedModules,
  packageManager,
  workspaceMode,
  install,
  template,
  dbInstallPlan,
  supabaseRegion,
}) {
  const installLocation = workspaceMode ? "workspace root" : "project directory";
  const templateLabel = TEMPLATE_OPTIONS.find((templateOption) => templateOption.key === template)?.label || template;
  const selectedModuleSummary =
    template === "platform"
      ? dbInstallPlan.selectedLabels.length > 0
        ? dbInstallPlan.selectedLabels.join(", ")
        : "none"
      : "n/a";

  return [
    `Template: ${templateLabel}`,
    `Target directory: ${targetDir}`,
    `Dependency mode: ${dependencyMode}`,
    `Selected modules: ${selectedModuleSummary}`,
    ...(template === "platform" && workspaceMode
      ? [
          `Resolved database stack: ${dbInstallPlan.resolvedOrder.map((moduleKey) => getModuleLabel(moduleKey)).join(" -> ")}`,
          ...dbInstallPlan.notes.map((note) => `- ${note}`),
        ]
      : []),
    ...(template === "platform"
      ? [
          `Supabase region: ${normalizeSupabaseRegion(supabaseRegion) || "unknown"}`,
          `Vercel Functions region: ${nearestVercelRegion(supabaseRegion) || "placeholder (not pinned)"}`,
        ]
      : []),
    `Install dependencies: ${install ? `yes (${packageManager} in ${installLocation})` : "no"}`,
  ].join("\n");
}

async function collectAnswers(argvOptions, runtimeOptions) {
  const slugFromFlag = argvOptions.name || argvOptions.slug;
  const slug = slugify(slugFromFlag || "");

  if (!slug && argvOptions.yes) {
    throw new Error("`--yes` requires `--name` or `--slug`.");
  }

  output.write(`\n${runtimeOptions.banner || "BrightWeb app installer"}\n\n`);

  const templateFromFlag = argvOptions.template ? parseTemplateInput(argvOptions.template) : null;
  const template = templateFromFlag
    || (argvOptions.yes
      ? "platform"
      : await select({
        message: "What kind of app are you creating?",
        default: "platform",
        choices: TEMPLATE_OPTIONS.map((templateOption) => ({
          value: templateOption.key,
          name: templateOption.label,
          description: templateOption.description,
        })),
      }));

  const resolvedSlug = slug || slugify(await promptInput({ message: "What is your project named?" }));
  if (!resolvedSlug) {
    throw new Error("A valid project name is required.");
  }

  let selectedModules = [];
  let supabaseRegion = null;

  if (template === "platform") {
    const askedModules = [];
    if (!argvOptions.modules && !argvOptions.yes) {
      const selectedByPrompt = await checkbox({
        message: "Which modules should be installed?",
        choices: SELECTABLE_MODULES.map((moduleDefinition) => ({
          value: moduleDefinition.key,
          name: moduleDefinition.label,
          description: `Install ${moduleDefinition.label} routes, config wiring, and package dependencies.`,
        })),
      });

      askedModules.push(...selectedByPrompt);
    }

    selectedModules = argvOptions.modules
      ? parseModulesInput(argvOptions.modules)
      : argvOptions.yes
        ? []
        : askedModules;

    supabaseRegion = normalizeSupabaseRegion(
      argvOptions.supabaseRegion
        || (argvOptions.yes
          ? null
          : await promptInput({
              message: "What Supabase region is the project in? (for example eu-west-3; leave blank if unknown)",
            })),
    );
  }

  const install =
    typeof argvOptions.install === "boolean"
      ? argvOptions.install
      : argvOptions.yes
        ? true
        : await confirm({
          message: "Install dependencies now?",
          default: true,
        });

  return {
    slug: resolvedSlug,
    template,
    selectedModules,
    supabaseRegion,
    install,
  };
}

function resolveTargetDirectory(runtimeOptions, answers) {
  if (runtimeOptions.targetDir) {
    return path.resolve(runtimeOptions.targetDir);
  }

  const outputRoot = path.resolve(runtimeOptions.outputDir || process.cwd());
  return path.join(outputRoot, answers.slug);
}

async function scaffoldPlatformProject({
  targetDir,
  selectedModules,
  versionMap,
  dependencyMode,
  packageManager,
  workspaceMode,
  workspaceRoot,
  answers,
  dbInstallPlan,
  dbRegistry,
}) {
  const brandValues = createDerivedBrandValues(answers.slug);
  const managedFiles = await createManagedPlatformFiles({ slug: answers.slug, selectedModules, dbInstallPlan });
  const baseTemplateDir = path.join(TEMPLATE_ROOT, "base");

  await ensureDirectory(path.dirname(targetDir));
  await copyDirectory(baseTemplateDir, targetDir);

  if (!workspaceMode && packageManager === "pnpm") {
    await fs.writeFile(path.join(targetDir, "pnpm-workspace.yaml"), "allowBuilds:\n  sharp: true\n");
  }

  for (const moduleDefinition of SELECTABLE_MODULES) {
    if (!selectedModules.includes(moduleDefinition.key)) continue;
    const moduleTemplateDir = path.join(TEMPLATE_ROOT, "modules", moduleDefinition.templateFolder);
    if (await pathExists(moduleTemplateDir)) {
      await copyDirectory(moduleTemplateDir, targetDir);
    }
  }

  await fs.writeFile(
    path.join(targetDir, "package.json"),
    `${JSON.stringify(
      createPackageJson({
        slug: answers.slug,
        dependencyMode,
        selectedModules,
        versionMap,
        template: "platform",
      }),
      null,
      2,
    )}\n`,
  );
  await fs.writeFile(
    path.join(targetDir, "config", "brand.ts"),
    createPlatformBrandConfigFile({ slug: answers.slug, brandValues }),
  );
  for (const [relativePath, content] of Object.entries(managedFiles)) {
    await ensureDirectory(path.dirname(path.join(targetDir, relativePath)));
    await fs.writeFile(path.join(targetDir, relativePath), content);
  }

  const vercelConfig = createVercelConfig(answers.supabaseRegion);

  await fs.writeFile(path.join(targetDir, ".env.local"), createEnvFileContent(answers.supabaseRegion));
  await fs.writeFile(path.join(targetDir, "vercel.json"), `${JSON.stringify(vercelConfig.config, null, 2)}\n`);
  await fs.writeFile(path.join(targetDir, ".gitignore"), createGitignore());
  await fs.writeFile(
    path.join(targetDir, "README.md"),
    createPlatformReadme({
      slug: answers.slug,
      selectedModules,
      workspaceMode,
      packageManager,
      dbInstallPlan,
      supabaseRegion: answers.supabaseRegion,
    }),
  );

  if (workspaceMode) {
    await writeClientStack(workspaceRoot, answers.slug, dbInstallPlan, {
      workspaceMode: true,
      supabaseRegion: answers.supabaseRegion,
    });
    await writeSupabaseCliMigrations({ targetDir, dbInstallPlan });
  } else {
    await writeBundledSupabaseBaseline({
      targetDir,
      slug: answers.slug,
      dbInstallPlan,
      registry: dbRegistry,
      supabaseRegion: answers.supabaseRegion,
    });
  }

  const cliPackage = await readJsonIfPresent(path.join(PACKAGE_ROOT, "package.json"));
  await writeAppManifest(targetDir, await createInitialAppManifest({
    targetDir,
    slug: answers.slug,
    template: "platform",
    selectedModules,
    versionMap,
    dbInstallPlan,
    cliVersion: cliPackage?.version || "0.0.0",
    infrastructure: {
      supabaseRegion: vercelConfig.supabaseRegion,
      vercelRegion: vercelConfig.vercelRegion,
    },
  }));
}

async function scaffoldSiteProject({
  targetDir,
  versionMap,
  dependencyMode,
  packageManager,
  workspaceMode,
  answers,
}) {
  void dependencyMode;

  const baseTemplateDir = path.join(TEMPLATE_ROOT, "site", "base");

  await ensureDirectory(path.dirname(targetDir));
  await copyDirectory(baseTemplateDir, targetDir);
  if (!workspaceMode && packageManager === "pnpm") {
    await fs.writeFile(path.join(targetDir, "pnpm-workspace.yaml"), "allowBuilds:\n  sharp: true\n");
  }
  await ensureDirectory(path.join(targetDir, "config"));
  await ensureDirectory(path.join(targetDir, "docs", "ai"));

  await fs.writeFile(
    path.join(targetDir, "package.json"),
    `${JSON.stringify(
      createPackageJson({
        slug: answers.slug,
        dependencyMode: "published",
        selectedModules: [],
        versionMap,
        template: "site",
      }),
      null,
      2,
    )}\n`,
  );
  await fs.writeFile(path.join(targetDir, "next.config.ts"), createNextConfig({ template: "site", selectedModules: [] }));
  await fs.writeFile(path.join(targetDir, ".gitignore"), createGitignore());
  await fs.writeFile(path.join(targetDir, "config", "site.ts"), createSiteConfigFile(answers.slug));
  await fs.writeFile(
    path.join(targetDir, "docs", "ai", "app-context.json"),
    createAppContextFile({
      slug: answers.slug,
      template: "site",
    }),
  );
  await fs.writeFile(
    path.join(targetDir, "README.md"),
    createSiteReadme({
      slug: answers.slug,
      workspaceMode,
      packageManager,
    }),
  );
  const cliPackage = await readJsonIfPresent(path.join(PACKAGE_ROOT, "package.json"));
  await writeAppManifest(targetDir, await createInitialAppManifest({
    targetDir,
    slug: answers.slug,
    template: "site",
    selectedModules: [],
    versionMap,
    dbInstallPlan: { resolvedOrder: [] },
    cliVersion: cliPackage?.version || "0.0.0",
  }));
}

function printCompletionMessage({ targetDir, workspaceMode, slug, packageManager, install }) {
  const relativeTargetDir = path.relative(process.cwd(), targetDir) || path.basename(targetDir);

  output.write(`\nCreated app at ${relativeTargetDir}\n`);
  if (!install) {
    output.write("Dependencies were not installed.\n");
  }

  if (workspaceMode) {
    output.write(`Next step: pnpm --filter ${slug} dev\n\n`);
    return;
  }

  output.write(`Next step: cd ${targetDir} && ${packageManager} dev\n\n`);
}

export async function createBrightwebClientApp(argvOptions, runtimeOptions = {}) {
  const dependencyMode = runtimeOptions.dependencyMode || argvOptions.dependencyMode || "published";
  const workspaceRoot = runtimeOptions.workspaceRoot
    ? path.resolve(runtimeOptions.workspaceRoot)
    : argvOptions.workspaceRoot
      ? path.resolve(argvOptions.workspaceRoot)
      : null;
  const workspaceMode = dependencyMode === "workspace";
  const packageManager = detectPackageManager(workspaceMode ? "pnpm" : argvOptions.packageManager);

  const answers = await collectAnswers(argvOptions, runtimeOptions);
  const targetDir = resolveTargetDirectory(
    {
      outputDir: runtimeOptions.outputDir || argvOptions.outputDir,
      targetDir: runtimeOptions.targetDir || argvOptions.targetDir,
    },
    answers,
  );

  if (await pathExists(targetDir)) {
    throw new Error(`Target directory already exists: ${targetDir}`);
  }

  const versionMap = await getVersionMap(workspaceRoot);
  const dbModuleRegistry = await getDbModuleRegistry(workspaceRoot);
  const dbInstallPlan = createDbInstallPlan({
    selectedModules: answers.selectedModules,
    workspaceMode,
    registry: dbModuleRegistry,
  });
  const requestedModules = new Set(answers.selectedModules);
  const selectedModules = dbInstallPlan.resolvedOrder.filter(
    (moduleKey) =>
      SELECTABLE_MODULES.some((moduleDefinition) => moduleDefinition.key === moduleKey)
      && (moduleKey !== "admin" || requestedModules.has("admin")),
  );
  const install = answers.install && !argvOptions.dryRun;

  if (argvOptions.dryRun) {
    output.write(`${renderPlanSummary({
      targetDir,
      dependencyMode,
      selectedModules,
      packageManager,
      workspaceMode,
      install: answers.install,
      template: answers.template,
      dbInstallPlan,
      supabaseRegion: answers.supabaseRegion,
    })}\n\n`);
    return {
      answers,
      targetDir,
      dependencyMode,
      workspaceMode,
      packageManager,
      dryRun: true,
    };
  }

  output.write(`${renderPlanSummary({
    targetDir,
    dependencyMode,
    selectedModules,
    packageManager,
    workspaceMode,
    install: answers.install,
    template: answers.template,
    dbInstallPlan,
    supabaseRegion: answers.supabaseRegion,
  })}\n\n`);

  if (answers.template === "site") {
    await scaffoldSiteProject({
      targetDir,
      versionMap,
      dependencyMode,
      packageManager,
      workspaceMode,
      answers,
    });
  } else {
    await scaffoldPlatformProject({
      targetDir,
      selectedModules,
      versionMap,
      dependencyMode,
      packageManager,
      workspaceMode,
      workspaceRoot,
      answers,
      dbInstallPlan,
      dbRegistry: dbModuleRegistry,
    });
  }

  const notice = await planNotice(targetDir);
  if (notice.write) await fs.writeFile(notice.write.targetPath, notice.write.content, { flag: "wx" });

  if (install) {
    const installCwd = workspaceMode ? workspaceRoot : targetDir;
    const installRunner = runtimeOptions.installRunner || runInstall;
    await installRunner(packageManager, installCwd);
  }

  printCompletionMessage({
    targetDir,
    workspaceMode,
    slug: answers.slug,
    packageManager,
    install,
  });

  return {
    answers,
    targetDir,
    dependencyMode,
    workspaceMode,
    packageManager,
    dryRun: false,
  };
}
