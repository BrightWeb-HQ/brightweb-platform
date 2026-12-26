import assert from "node:assert/strict";
import test from "node:test";

import { queryProjectActivity } from "../packages/module-projects/src/server.ts";

const event = (id: string, createdAt: string) => ({
  id,
  created_at: createdAt,
  event_type: "project_task_created",
  summary: `Event ${id}`,
  payload: { project_id: "project-1" },
  actor_profile_id: null,
});

function client(response: { data: unknown; error: unknown }, tableResults: Array<Record<string, unknown>> = []) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  let tableReads = 0;
  const supabase = {
    async rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, args });
      return response;
    },
    from(table: string) {
      assert.equal(table, "app_activity_events");
      const result = tableResults[tableReads++];
      if (!result) throw new Error("unexpected table read");
      const query = {
        select: () => query,
        eq: () => query,
        filter: () => query,
        order: () => query,
        range: () => query,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null, ...result }).then(resolve),
      };
      return query;
    },
  };
  return { supabase: supabase as never, calls, tableReads: () => tableReads };
}

test("project activity reads the page and total in one RPC call", async () => {
  const { supabase, calls, tableReads } = client({
    data: { total: 12, items: [event("b", "2026-01-02T00:00:00+00:00"), event("a", "2026-01-01T00:00:00+00:00")] },
    error: null,
  });
  const result = await queryProjectActivity(supabase, "project-1", { page: 3, pageSize: 5 });

  assert.equal(tableReads(), 0);
  assert.deepEqual(calls, [{ fn: "get_project_activity", args: { p_project_id: "project-1", p_limit: 5, p_offset: 10 } }]);
  assert.deepEqual(result.items.map((item) => item.id), ["b", "a"]);
  assert.deepEqual([result.page, result.pageSize, result.total, result.totalPages], [3, 5, 12, 3]);
});

test("project activity still loads when the migration has not been applied", async () => {
  const shared = event("shared", "2026-01-03T00:00:00+00:00");
  const { supabase, tableReads } = client(
    { data: null, error: { code: "PGRST202", message: "Could not find the function public.get_project_activity(p_limit, p_offset, p_project_id) in the schema cache" } },
    [
      { data: [shared, event("task", "2026-01-01T00:00:00+00:00")], count: 2 },
      { data: [shared, event("legacy", "2026-01-02T00:00:00+00:00")], count: 2 },
      { data: null, count: 1 },
    ],
  );
  const result = await queryProjectActivity(supabase, "project-1", { page: 1, pageSize: 3 });

  assert.equal(tableReads(), 3);
  assert.deepEqual(result.items.map((item) => item.id), ["shared", "legacy", "task"]);
  assert.equal(result.total, 3);
});

test("project activity reports other RPC errors instead of falling back", async () => {
  for (const error of [
    { code: "42501", message: "permission denied for function get_project_activity" },
    { code: "42883", message: "function public.current_profile_id() does not exist" },
  ]) {
    const { supabase, tableReads } = client({ data: null, error });
    await assert.rejects(queryProjectActivity(supabase, "project-1"), new RegExp(error.message.replace(/[()]/g, "\\$&")));
    assert.equal(tableReads(), 0);
  }
});
