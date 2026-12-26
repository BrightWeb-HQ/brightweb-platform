import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { APP_ACTIVITY_REALTIME_EVENT } from "../packages/app-shell/src/realtime.tsx";
import { LIVE_REFRESH_PACE, createRefreshScheduler } from "../packages/infra/src/request-observability.ts";
import { ProjectActivityCard } from "../packages/module-projects/src/ui/project-activity-card.tsx";
import { ProjectRecentActivity } from "../packages/module-projects/src/ui/project-recent-activity.tsx";
import { ProjectsUiProvider } from "../packages/module-projects/src/ui/context.tsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function clock(t: test.TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const startedAt = Date.now();
  // Step, because a single large tick shows every callback the final time.
  return { tick: (ms: number) => { for (let left = ms; left > 0; left -= 50) t.mock.timers.tick(Math.min(50, left)); }, now: () => Date.now() - startedAt };
}
function browserGlobals(t: test.TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const window = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  Object.defineProperty(globalThis, "window", { configurable: true, value: window });
  Object.defineProperty(globalThis, "document", { configurable: true, value: Object.assign(new EventTarget(), { querySelector: () => null, body: { style: {} } }) });
  t.after(() => {
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument); else Reflect.deleteProperty(globalThis, "document");
    if (previous) Object.defineProperty(globalThis, "window", previous); else Reflect.deleteProperty(globalThis, "window");
  });
  return window;
}
const settle = async () => { for (let index = 0; index < 5; index += 1) await Promise.resolve(); };

test("the first live refresh is prompt, a steady stream is limited, and one refresh follows the last event", (t) => {
  const time = clock(t);
  const runs: number[] = [];
  const scheduler = createRefreshScheduler({ run: () => { runs.push(time.now()); }, delayMs: 250, ...LIVE_REFRESH_PACE });
  for (let index = 0; index < 100; index += 1) { scheduler.request(); time.tick(300); }
  const lastEventAt = 99 * 300;
  time.tick(5_000);
  assert.equal(runs[0], 250);
  assert.ok(runs.length <= 18, `${runs.length} refreshes for 100 events`);
  assert.ok(runs.at(-1)! >= lastEventAt && runs.at(-1)! <= lastEventAt + 2_000);
  for (let index = 1; index < runs.length; index += 1) assert.ok(runs[index] - runs[index - 1] <= 2_100, "a stream must not postpone refreshes");
});

test("two changes one second apart both refresh without extra delay", (t) => {
  const time = clock(t);
  const runs: number[] = [];
  const scheduler = createRefreshScheduler({ run: () => { runs.push(time.now()); }, delayMs: 250, ...LIVE_REFRESH_PACE });
  scheduler.request(); time.tick(1_000); scheduler.request(); time.tick(1_000);
  assert.deepEqual(runs, [250, 1_250]);
});

test("a refresh requested in flight runs once afterwards, also when the first one fails", async (t) => {
  clock(t);
  const settlers: Array<(ok: boolean) => void> = [];
  const scheduler = createRefreshScheduler({ run: () => new Promise((resolve, reject) => settlers.push((ok) => ok ? resolve(null) : reject(new Error("offline")))) });
  scheduler.request(); scheduler.request(); scheduler.request();
  assert.equal(settlers.length, 1);
  settlers[0](false); await settle();
  assert.equal(settlers.length, 2);
  settlers[1](true); await settle();
  assert.equal(settlers.length, 2);
});

test("a refresh that never answers stops blocking the next one", (t) => {
  const time = clock(t);
  let runs = 0;
  const scheduler = createRefreshScheduler({ run: () => { runs += 1; return new Promise(() => {}); } });
  scheduler.request(); scheduler.request();
  time.tick(4_999); assert.equal(runs, 1);
  time.tick(1); assert.equal(runs, 2);
});

test("a load started elsewhere answers earlier requests and holds later ones", (t) => {
  const time = clock(t);
  let runs = 0;
  const scheduler = createRefreshScheduler({ run: () => { runs += 1; }, delayMs: 250 });
  scheduler.request();
  const finishSaved = scheduler.begin();
  time.tick(1_000); assert.equal(runs, 0);
  scheduler.request();
  time.tick(1_000); assert.equal(runs, 0);
  finishSaved(); assert.equal(runs, 1);
});

test("skipped refreshes, page changes and cancellation leave no wait or timer behind", (t) => {
  const time = clock(t);
  const runs: number[] = [];
  let relevant = false;
  const scheduler = createRefreshScheduler({ run: () => { if (!relevant) return false; runs.push(time.now()); }, delayMs: 250, intervalMs: 2_000 });
  scheduler.request(); time.tick(250);
  relevant = true;
  scheduler.request(); time.tick(250);
  assert.deepEqual(runs, [500]);
  scheduler.request(); scheduler.resetInterval(); time.tick(250);
  assert.deepEqual(runs, [500, 750]);
  scheduler.request(); scheduler.cancel(); time.tick(10_000);
  assert.deepEqual(runs, [500, 750]);
});

test("the project activity card keeps one request in flight, ignores other projects and shows the last event", async (t) => {
  const time = clock(t);
  const window = browserGlobals(t);
  const answers: Array<(total: number) => void> = [];
  const client = { queryProjectActivity: () => new Promise((resolve) => answers.push((total) => resolve({ items: [], total }))) };
  const initialActivity: never[] = [];
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(React.createElement(ProjectsUiProvider, { client } as never,
      React.createElement(ProjectActivityCard, { projectId: "one", initialActivity, initialActivityTotal: 0 })));
  });
  const emit = (projectId: string) => act(async () => {
    window.dispatchEvent(new CustomEvent(APP_ACTIVITY_REALTIME_EVENT, { detail: { new: { domain: "projects", payload: { project_id: projectId } } } }));
  });
  const total = () => renderer.root.findByType(ProjectRecentActivity).props.total;

  await emit("two");
  assert.equal(answers.length, 0);
  await emit("one");
  assert.equal(answers.length, 1, "a single event refreshes at once");
  for (let index = 0; index < 5; index += 1) { await emit("one"); await act(async () => time.tick(300)); }
  assert.equal(answers.length, 1);
  await act(async () => answers[0](1));
  assert.equal(total(), 1, "a slow answer still reaches the screen during a burst");
  assert.equal(answers.length, 2);
  await act(async () => answers[1](6));
  assert.equal(total(), 6);
  await emit("one");
  await act(async () => renderer.unmount());
  time.tick(10_000);
  assert.equal(answers.length, 2, "leaving the page cancels the pending refresh");
});

test("a slow page refresh never puts older entries back on the project activity card", async (t) => {
  clock(t);
  const window = browserGlobals(t);
  const entries = (minute: number) => [{ id: String(minute), createdAt: `2026-01-01T00:0${minute}:00Z`, eventType: "task_updated", actorProfileId: null, actorLabel: null, summary: "", payload: {} }];
  const client = { queryProjectActivity: async () => ({ items: entries(3), total: 3 }) };
  const page = (projectId: string, minute: number) => React.createElement(ProjectsUiProvider, { client } as never,
    React.createElement(ProjectActivityCard, { projectId, initialActivity: entries(minute), initialActivityTotal: minute }));
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(page("one", 1)); });
  const total = () => renderer.root.findByType(ProjectRecentActivity).props.total;
  const pageRefresh = (projectId: string, minute: number) => act(async () => renderer.update(page(projectId, minute)));

  await act(async () => {
    window.dispatchEvent(new CustomEvent(APP_ACTIVITY_REALTIME_EVENT, { detail: { new: { domain: "projects", payload: { project_id: "one" } } } }));
    await settle();
  });
  assert.equal(total(), 3);
  await pageRefresh("one", 2);
  assert.equal(total(), 3, "older server data is ignored");
  await pageRefresh("one", 4);
  assert.equal(total(), 4, "newer server data is shown");
  await pageRefresh("two", 1);
  assert.equal(total(), 1, "another project always shows its own data");
  await act(async () => renderer.unmount());
});
