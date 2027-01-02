import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import semver from "semver";
import { BRIGHTWEB_PACKAGE_NAMES, CLI_PACKAGE_NAME } from "./constants.mjs";

const require = createRequire(import.meta.url);
export const CLI_VERSION = require("../package.json").version;

const RELEASE_SET_PACKAGES = new Set([...BRIGHTWEB_PACKAGE_NAMES, CLI_PACKAGE_NAME]);

// A release set names one exact, already published version per package. It
// never carries ranges, dist-tags or unknown packages: automated upgrades
// must be reproducible and must not follow a mutable `latest` tag.
export function parseReleaseSet(value) {
  const set = typeof value === "string" ? JSON.parse(value) : value;
  if (!set || typeof set !== "object" || Array.isArray(set)) throw new Error("Release set must be a JSON object.");
  const unknownKeys = Object.keys(set).filter((key) => key !== "contractVersion" && key !== "packages");
  if (unknownKeys.length) throw new Error(`Release set has unsupported keys: ${unknownKeys.join(", ")}.`);
  if (set.contractVersion !== 1) throw new Error("Release set contractVersion must be 1.");
  if (!set.packages || typeof set.packages !== "object" || Array.isArray(set.packages)) throw new Error("Release set packages must be an object.");
  const packages = {};
  for (const [name, version] of Object.entries(set.packages)) {
    if (!RELEASE_SET_PACKAGES.has(name)) throw new Error(`Release set names an unsupported package: ${name}.`);
    if (typeof version !== "string" || semver.valid(version) !== version) {
      throw new Error(`Release set version for ${name} must be an exact version, received ${JSON.stringify(version)}.`);
    }
    packages[name] = version;
  }
  if (!packages[CLI_PACKAGE_NAME]) throw new Error(`Release set must include ${CLI_PACKAGE_NAME}.`);
  return { contractVersion: 1, packages: sortedPackages(packages) };
}

export async function readReleaseSet(filePath) {
  return parseReleaseSet(await fs.readFile(filePath, "utf8"));
}

// Code-point ordering keeps this id identical to the platform dispatcher's
// (scripts/distribution/release.mjs), which names the upgrade branch with it.
const sortedPackages = (packages) => Object.fromEntries(Object.entries(packages).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

export function releaseSetId(set) {
  const canonical = JSON.stringify(sortedPackages(set.packages));
  return `cba-${set.packages[CLI_PACKAGE_NAME]}-${createHash("sha256").update(canonical).digest("hex").slice(0, 12)}`;
}

export function classifyVersionChange(from, to) {
  const previous = from ? semver.minVersion(from)?.version ?? semver.valid(semver.coerce(from)) : null;
  if (!previous) return "added";
  if (semver.eq(previous, to)) return "none";
  if (semver.lt(to, previous)) return "downgrade";
  const diff = semver.diff(previous, to);
  if (diff === "major" || diff === "premajor") return "major";
  // Below 1.0 a minor bump is semver-breaking.
  if (semver.major(previous) === 0 && (diff === "minor" || diff === "preminor")) return "major";
  if (diff === "minor" || diff === "preminor") return "minor";
  return "patch";
}

// SQL that changes who can see or change data must always reach a human.
const AUTHORIZATION_SQL = /\b(create|alter|drop)\s+policy\b|\b(grant|revoke)\b|\bsecurity\s+definer\b|\b(enable|disable|force|no\s+force)\s+row\s+level\s+security\b|\balter\s+(role|default\s+privileges)\b|\bauth\.(uid|jwt|role)\s*\(/i;

export function isAuthorizationSensitiveSql(source) {
  return AUTHORIZATION_SQL.test(String(source).replace(/--[^\n]*/g, ""));
}

export function evaluateReviewRequirements(result) {
  const reasons = [];
  for (const change of result.packageChanges) {
    if (change.kind === "major") reasons.push(`breaking version change: ${change.name} ${change.from} -> ${change.to}`);
    if (change.kind === "added") reasons.push(`new package: ${change.name}@${change.to}`);
    if (change.kind === "downgrade") reasons.push(`version moves backwards: ${change.name} ${change.from} -> ${change.to}`);
  }
  for (const migration of result.migrations.appended) {
    reasons.push(`migration appended: ${migration.moduleKey}/${migration.fileName}${migration.authorizationSensitive ? " (authorization-sensitive)" : ""}`);
  }
  for (const migration of result.migrations.recovered ?? []) {
    reasons.push(`previously written migration file recovered: ${migration.moduleKey}/${migration.fileName}`);
  }
  for (const migration of result.migrations.deferred) {
    reasons.push(`migration held for review: ${migration.moduleKey}/${migration.fileName}${migration.destructive ? " (destructive)" : ""}`);
  }
  for (const file of result.managedFiles.deleted) reasons.push(`managed file removed: ${file}`);
  for (const file of result.managedFiles.drifted) reasons.push(`client-modified managed file left untouched: ${file}`);
  for (const file of result.managedFiles.missing ?? []) reasons.push(`managed file missing: ${file}`);
  for (const file of result.managedFiles.recovered ?? []) reasons.push(`API file recovered into manifest: ${file}`);
  for (const file of result.managedFiles.written ?? []) {
    if (file.startsWith("app/api/")) reasons.push(`API file written: ${file}`);
  }
  const labels = new Set(["bw-upgrade"]);
  if (result.packageChanges.some((change) => change.kind === "major")) labels.add("bw-upgrade:breaking");
  if (result.migrations.appended.length) labels.add("bw-upgrade:migrations");
  if (result.migrations.appended.some((entry) => entry.authorizationSensitive)) labels.add("bw-upgrade:authorization");
  if (result.migrations.deferred.some((entry) => entry.destructive)) labels.add("bw-upgrade:destructive-held");
  labels.add(reasons.length ? "bw-upgrade:needs-review" : "bw-upgrade:auto-merge-eligible");
  return { required: reasons.length > 0, reasons, labels: Array.from(labels) };
}
