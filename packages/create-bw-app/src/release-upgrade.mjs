import fs from "node:fs/promises";
import path from "node:path";
import { stdout as output } from "node:process";
import { CLI_PACKAGE_NAME } from "./constants.mjs";
import {
  CLI_VERSION,
  classifyVersionChange,
  evaluateReviewRequirements,
  isAuthorizationSensitiveSql,
  readReleaseSet,
  releaseSetId,
} from "./release-set.mjs";

const RESULT_SCHEMA_VERSION = 1;

// Options that widen what an unattended upgrade may change. Automation always
// runs the default, conservative scope; humans can use them in a reviewed PR.
const SCOPE_WIDENING_OPTIONS = {
  throughMigration: "--through-migration",
  includeDestructiveMigrations: "--include-destructive-migrations",
  refreshStarters: "--refresh-starters",
  allowStaleFallback: "--allow-stale-fallback",
  workspaceRoot: "--workspace-root",
};

function emptyResult(releaseSet, releaseId) {
  return {
    schemaVersion: RESULT_SCHEMA_VERSION,
    status: "blocked",
    releaseId,
    releaseSet,
    cliVersion: CLI_VERSION,
    packageChanges: [],
    migrations: { appended: [], recovered: [], deferred: [] },
    managedFiles: { written: [], recovered: [], deleted: [], drifted: [], missing: [], protected: [] },
    review: { required: true, reasons: [], labels: ["bw-upgrade", "bw-upgrade:needs-review"] },
  };
}

async function writeResult(resultFile, result) {
  if (!resultFile) return;
  await fs.mkdir(path.dirname(path.resolve(resultFile)), { recursive: true });
  await fs.writeFile(resultFile, `${JSON.stringify(result, null, 2)}\n`, "utf8");
}

async function readPackageJson(targetDir) {
  try {
    return JSON.parse(await fs.readFile(path.join(targetDir, "package.json"), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function hasSharedRuntime(manifest) {
  return ["dependencies", "devDependencies"].some((section) =>
    Object.keys(manifest?.[section] ?? {}).some((name) => name.startsWith("@brightweblabs/")));
}

export async function releaseSetUpgrade(moduleKey, argvOptions, runtimeOptions, performUpgrade) {
  if (typeof argvOptions.releaseSet !== "string" || !argvOptions.releaseSet.trim()) {
    throw new Error("--result-file requires --release-set <file>.");
  }
  if (argvOptions.resultFile != null && (typeof argvOptions.resultFile !== "string" || !argvOptions.resultFile.trim())) {
    throw new Error("--result-file requires a file path.");
  }
  const resultFile = argvOptions.resultFile ? path.resolve(argvOptions.resultFile) : null;
  let releaseSet;
  try {
    releaseSet = await readReleaseSet(path.resolve(argvOptions.releaseSet));
  } catch (error) {
    const invalid = { ...emptyResult(null, null), error: `Invalid release set: ${error instanceof Error ? error.message : String(error)}` };
    invalid.review.reasons = [invalid.error];
    await writeResult(resultFile, invalid);
    throw new Error(invalid.error);
  }
  const releaseId = releaseSetId(releaseSet);
  const result = emptyResult(releaseSet, releaseId);
  try {
    if (moduleKey) throw new Error("--release-set upgrades the whole app; a module key cannot narrow or widen its scope.");
    const widening = Object.entries(SCOPE_WIDENING_OPTIONS).filter(([key]) => argvOptions[key] != null && argvOptions[key] !== false);
    if (widening.length) throw new Error(`--release-set cannot be combined with ${widening.map(([, flag]) => flag).join(", ")}.`);
    // Published apps take their SQL bundle from this CLI, so the CLI that runs
    // must be the exact create-bw-app version the release set was cut with.
    const cliVersion = runtimeOptions.cliVersion ?? CLI_VERSION;
    if (releaseSet.packages[CLI_PACKAGE_NAME] !== cliVersion) {
      throw new Error(`Release set ${releaseId} requires ${CLI_PACKAGE_NAME}@${releaseSet.packages[CLI_PACKAGE_NAME]}; this CLI is ${cliVersion}. Run the exact CLI version from the release set.`);
    }

    const targetDir = await fs.realpath(path.resolve(runtimeOptions.targetDir || argvOptions.targetDir || process.cwd()));
    const manifest = await readPackageJson(targetDir);
    if (!manifest) throw new Error(`Target directory does not contain package.json: ${targetDir}`);
    if (!hasSharedRuntime(manifest)) {
      // Standalone sites ship no shared BrightWeb runtime packages yet: there is
      // nothing this release can upgrade, so say so instead of guessing.
      Object.assign(result, {
        status: "unsupported",
        reason: "No @brightweblabs runtime packages are installed (standalone site); nothing to upgrade.",
        review: { required: false, reasons: [], labels: [] },
      });
      output.write(`bw upgrade --release-set: unsupported. ${result.reason}\n`);
      await writeResult(resultFile, result);
      return { result };
    }

    const upgrade = await performUpgrade(undefined, {
      ...argvOptions,
      releaseSet: undefined,
      resultFile: undefined,
      releaseSetPackages: releaseSet.packages,
    }, runtimeOptions);
    const { plan, migrationPlan } = upgrade;
    result.packageChanges = plan.packageUpdates.map((update) => ({
      name: update.packageName,
      from: update.from,
      to: update.to,
      kind: classifyVersionChange(update.from, update.to),
    }));
    result.migrations.appended = migrationPlan.appends.map((entry) => ({
      moduleKey: entry.moduleKey,
      fileName: entry.originalFileName,
      targetFileName: entry.targetFileName,
      destructive: /^\s*--\s*bw-migration-safety:\s*destructive\s*$/im.test(entry.content),
      authorizationSensitive: isAuthorizationSensitiveSql(entry.content),
    }));
    result.migrations.recovered = migrationPlan.recovered.map((entry) => ({ moduleKey: entry.moduleKey, fileName: entry.originalFileName }));
    result.migrations.deferred = migrationPlan.deferred.map((entry) => ({ moduleKey: entry.moduleKey, fileName: entry.fileName, destructive: entry.destructive === true }));
    result.managedFiles = {
      written: plan.fileWrites.map((entry) => entry.relativePath),
      recovered: (plan.recoveredApiStarters ?? []).map((entry) => entry.relativePath),
      deleted: plan.fileDeletes.map((entry) => entry.relativePath),
      drifted: upgrade.drifted,
      missing: upgrade.missing,
      protected: upgrade.intentional ?? [],
    };
    const changed = result.packageChanges.length + result.managedFiles.written.length
      + result.managedFiles.recovered.length + result.managedFiles.deleted.length
      + result.migrations.appended.length + result.migrations.recovered.length;
    result.status = changed === 0 ? "no-op" : upgrade.dryRun ? "planned" : "upgraded";
    result.review = changed === 0 && result.managedFiles.missing.length === 0
      ? { required: false, reasons: [], labels: [] }
      : evaluateReviewRequirements(result);
    output.write(`bw upgrade --release-set ${releaseId}: ${result.status}${result.review.required ? ` (review required: ${result.review.reasons.length} reason${result.review.reasons.length === 1 ? "" : "s"})` : ""}\n`);
    await writeResult(resultFile, result);
    return { ...upgrade, result };
  } catch (error) {
    result.status = "blocked";
    result.error = error instanceof Error ? error.message : String(error);
    result.review = { required: true, reasons: [result.error], labels: ["bw-upgrade", "bw-upgrade:needs-review"] };
    await writeResult(resultFile, result);
    throw error;
  }
}
