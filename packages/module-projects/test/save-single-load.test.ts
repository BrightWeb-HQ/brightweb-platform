import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

// Run the shipped handlers with their real wiring; only sign-in and the database client are replaced.
const stubs = {
  "@brightweblabs/core-auth/server": "export const requireServerUserAccess = async () => globalThis.__projectsTestAccess;",
  "@brightweblabs/infra/server": "export const createServiceRoleClient = () => globalThis.__projectsTestAccess.supabase;",
};
register(`data:text/javascript,${encodeURIComponent(`
  const stubs = ${JSON.stringify(stubs)};
  export const resolve = (specifier, context, next) => specifier in stubs
    ? { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(stubs[specifier]) }
    : next(specifier, context);
`)}`);

const handlers = await import("../src/handlers.ts");
const { getProjectDashboard } = await import("../src/server.ts");

type Call = { table: string; verb: string; args: string };

function fakeSupabase() {
  const calls: Call[] = [];
  const rows: Record<string, Record<string, unknown>[]> = {
    projects: [{ id: "project-1", name: "Portal", status: "active", owner_profile_id: "admin-1" }],
    project_tasks: [{ id: "task-1", project_id: "project-1", title: "Task", status: "todo" }],
    project_milestones: [{ id: "milestone-1", project_id: "project-1", title: "Milestone", status: "planned" }],
  };
  const request = (table: string) => {
    const call: Call = { table, verb: "read", args: "" };
    let single = false;
    const builder: unknown = new Proxy({}, {
      get(_target, method: string) {
        if (method === "then") {
          const data = rows[table] ?? [];
          const result = { data: single ? data[0] ?? null : data, error: null, count: data.length };
          return (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
        }
        return (...args: unknown[]) => {
          if (["insert", "update", "delete", "upsert"].includes(method)) call.verb = method;
          if (method === "single" || method === "maybeSingle") single = true;
          call.args += `${method}(${JSON.stringify(args)})`;
          return builder;
        };
      },
    });
    calls.push(call);
    return builder;
  };
  return { calls, client: { from: request, rpc: (name: string) => request(`rpc:${name}`) } };
}

function signIn(client: unknown) {
  Object.assign(globalThis, {
    __projectsTestAccess: { ok: true, supabase: client, profileId: "admin-1", role: "admin" },
  });
}

const saves = [
  ["project save", "handleProjectsPatchRequest", undefined, { name: "Renamed", targetDate: "2026-12-01" }],
  ["milestone create", "handleProjectsMilestonesPostRequest", undefined, { title: "New" }],
  ["milestone update", "handleProjectsMilestonesPatchRequest", "milestone-1", { title: "Renamed" }],
  ["milestone delete", "handleProjectsMilestonesDeleteRequest", "milestone-1", undefined],
  ["task update", "handleProjectsTasksPatchRequest", "task-1", { status: "in_progress" }],
  ["task delete", "handleProjectsTasksDeleteRequest", "task-1", undefined],
] as const;

for (const [name, handler, itemId, body] of saves) {
  test(`${name} loads the dashboard once, after its last write`, async () => {
    const dashboard = fakeSupabase();
    signIn(dashboard.client);
    await getProjectDashboard(dashboard.client as never, "project-1");

    const save = fakeSupabase();
    signIn(save.client);
    const response = await handlers[handler](
      new Request("https://example.test/api/projects/project-1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      { params: Promise.resolve({ id: "project-1", itemId: itemId as string }) },
    );
    assert.ok(response.ok, `status ${response.status}`);
    assert.equal((await response.json()).data.project.id, "project-1");

    const lastWrite = save.calls.findLastIndex((call) => call.verb !== "read");
    assert.ok(lastWrite >= 0);
    assert.deepEqual(save.calls.slice(lastWrite + 1), dashboard.calls);
  });
}
