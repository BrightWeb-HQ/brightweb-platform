import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { createNextConfig } from "../packages/create-bw-app/src/generator.mjs";

const root = new URL("../", import.meta.url);
const core = ["@brightweblabs/app-shell", "@brightweblabs/core-auth/ui", "@brightweblabs/ui"];
const allModules = ["crm", "marketing", "projects", "admin"];

function optimizedEntryPoints(config: string): string[] {
  const list = /optimizePackageImports: \[([^\]]*)\]/.exec(config)?.[1] ?? "";
  return [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]!);
}

const scaffolded = (selectedModules: string[]) =>
  optimizedEntryPoints(createNextConfig({ template: "platform", selectedModules }));

test("scaffolded apps optimize only the entry points of installed packages", () => {
  assert.deepEqual(scaffolded([]), core);
  assert.deepEqual(scaffolded(["admin"]), [...core, "@brightweblabs/module-admin/ui"]);
  assert.deepEqual(scaffolded(["crm"]), [...core, "@brightweblabs/module-orgs/ui", "@brightweblabs/module-crm/ui"]);
  assert.deepEqual(optimizedEntryPoints(createNextConfig({ template: "site", selectedModules: [] })), []);
});

test("the platform preview optimizes the same entry points as a full scaffold", async () => {
  const preview = await readFile(new URL("apps/platform-preview/next.config.ts", root), "utf8");
  assert.deepEqual(optimizedEntryPoints(preview), scaffolded(allModules));
});

// Next skips an entry point that holds anything besides imports and re-exports,
// and the whole file goes back into every page that uses it.
for (const entryPoint of scaffolded(allModules)) {
  test(`${entryPoint} stays a pure re-export file`, async () => {
    const [, name, subpath] = /^@brightweblabs\/([^/]+)(\/.+)?$/.exec(entryPoint)!;
    const packageUrl = new URL(`packages/${name}/`, root);
    const manifest = JSON.parse(await readFile(new URL("package.json", packageUrl), "utf8"));
    const target = manifest.exports[subpath ? `.${subpath}` : "."];
    const file = typeof target === "string" ? target : target?.import ?? target?.default;
    assert.ok(file, `${entryPoint} is exported by its package`);

    const source = ts.createSourceFile(file, await readFile(new URL(file, packageUrl), "utf8"), ts.ScriptTarget.Latest, true);
    const other = source.statements.filter((statement) =>
      !(ts.isExportDeclaration(statement) || (ts.isImportDeclaration(statement) && statement.importClause)
        || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)));
    assert.deepEqual(other.map((statement) => statement.getText().slice(0, 80)), []);
  });
}
