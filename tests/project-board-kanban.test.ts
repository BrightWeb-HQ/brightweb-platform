import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

test("typing and dragging on the task board leave the other cards alone and keep drafts, saves and moves intact", () => {
  const result = spawnSync(process.execPath, ["--experimental-strip-types", "--loader", "./tests/support/ts-extension-loader.mjs", "--loader", "./tests/support/projects-form-loader.mjs", "./tests/support/project-board-kanban-scenarios.mjs"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
