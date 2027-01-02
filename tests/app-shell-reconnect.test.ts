import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";
import { createElement as h } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type { AppActivitySubscriptionOptions } from "../packages/infra/src/realtime.ts";
import { DASHBOARD_EVENTS } from "../packages/app-shell/src/dashboard/events.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const requireFromShell = createRequire(new URL("../packages/app-shell/package.json", import.meta.url));
const { AppRouterContext } = requireFromShell("next/dist/shared/lib/app-router-context.shared-runtime.js");
const { PathnameContext } = requireFromShell("next/dist/shared/lib/hooks-client-context.shared-runtime.js");

// Drive the actual bridge and schedulers without opening a Supabase channel.
register("./support/app-shell-reconnect-loader.mjs", import.meta.url);
const {
  ShellRealtimeBridge, ADMIN_REALTIME_REFRESH_EVENT: adminRefresh,
  CRM_REALTIME_REFRESH_EVENT: crm, NOTIFICATIONS_REALTIME_REFRESH_EVENT: notifications,
  PROJECTS_REALTIME_REFRESH_EVENT: projects, APP_ACTIVITY_REALTIME_EVENT: activity,
} = await import("../packages/app-shell/src/realtime.tsx");

const staff = { profileId: "staff", isStaff: true, isAdmin: false };
const admin = { ...staff, isAdmin: true };
const client = { profileId: "client", isStaff: false, isAdmin: false };

async function mount(t: test.TestContext, pathname: string, viewer = staff) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const calls: string[] = [];
  const details = new Map<string, unknown>();
  let channel!: AppActivitySubscriptionOptions;
  const unsubscribe = t.mock.fn();
  const window = Object.assign(new EventTarget(), {
    subscribe(options: AppActivitySubscriptionOptions) { channel = options; return unsubscribe; },
    location: { replace: (url: string) => calls.push(url) },
  });
  const document = Object.assign(new EventTarget(), {
    visibilityState: "visible", documentElement: { dataset: {} },
  });
  const navigator = { onLine: true };
  for (const [key, value] of Object.entries({ window, document, navigator })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  for (const type of [notifications, crm, adminRefresh, projects, DASHBOARD_EVENTS.refresh, activity]) {
    window.addEventListener(type, (event) => {
      calls.push(type);
      details.set(type, (event as CustomEvent).detail);
    });
  }
  const router = { refresh: () => calls.push("route"), replace: (url: string) => calls.push(url) };
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(h(AppRouterContext.Provider, { value: router },
      h(PathnameContext.Provider, { value: pathname }, h(ShellRealtimeBridge, { viewer }))));
  });
  const unmount = () => act(async () => tree.unmount());
  t.after(async () => { if (!unsubscribe.mock.callCount()) await unmount(); });
  const status = (...states: string[]) => states.forEach((state) => channel.onStatus!(state));
  const tick = (ms = 1000) => act(async () => t.mock.timers.tick(ms));
  return { calls, details, status, tick, channel, window, document, navigator, unmount, unsubscribe };
}

test("initial subscription, startup errors and duplicate success callbacks never request a catch-up", async (t) => {
  const ui = await mount(t, "/dashboard");
  ui.status("CHANNEL_ERROR", "SUBSCRIBED", "SUBSCRIBED");
  await ui.tick();
  assert.deepEqual(ui.calls, []);
});

test("a known project removal takes precedence over a reconnect in the same burst", async (t) => {
  const ui = await mount(t, "/account/projetos/one", client);
  ui.status("SUBSCRIBED");
  ui.channel.onInsert({
    commit_timestamp: "", errors: null, eventType: "INSERT", old: {}, schema: "public", table: "app_activity_events",
    new: {
      id: "removed", created_at: "", domain: "projects", event_type: "member_removed",
      entity_table: "project_members", entity_id: "member", actor_profile_id: null, summary: "",
      payload: { project_id: "one", profile_id: client.profileId },
    },
  });
  ui.status("CHANNEL_ERROR", "SUBSCRIBED");
  await ui.tick();
  assert.deepEqual(ui.calls, [activity, "/account/projetos"]);
});

for (const [viewer, path, outage, expected] of [
  [staff, "/dashboard", "CHANNEL_ERROR", [notifications, DASHBOARD_EVENTS.refresh]],
  [staff, "/crm", "TIMED_OUT", [notifications, crm]],
  [staff, "/projects", "CLOSED", [notifications, projects]],
  [admin, "/admin/users", "CHANNEL_ERROR", [notifications, adminRefresh]],
  [staff, "/admin", "CLOSED", [notifications]],
  [client, "/account/projetos/one", "TIMED_OUT", ["route"]],
  [client, "/account/projetos", "CLOSED", ["route"]],
  [client, "/crm", "CHANNEL_ERROR", []],
  [client, "/dashboard", "CLOSED", []],
] as const) {
  test(`rejoining ${path} after ${outage} refreshes only permitted surfaces for ${viewer.profileId}`, async (t) => {
    const ui = await mount(t, path, viewer);
    ui.status("SUBSCRIBED", outage);
    await ui.tick();
    assert.deepEqual(ui.calls, []);
    ui.status("SUBSCRIBED", "SUBSCRIBED");
    await ui.tick();
    assert.deepEqual(ui.calls, expected);
    if (ui.details.has(DASHBOARD_EVENTS.refresh)) {
      assert.deepEqual(ui.details.get(DASHBOARD_EVENTS.refresh), {
        source: "realtime", sections: ["projects", "crm", "tasks"], domain: undefined, eventType: undefined,
      });
    }
    for (const type of [projects, crm]) {
      if (ui.details.has(type)) assert.deepEqual(ui.details.get(type), { source: "realtime" });
    }
    ui.status("SUBSCRIBED");
    await ui.tick(5000);
    assert.deepEqual(ui.calls, expected);
  });
}

test("reconnects share the existing delays, burst limits and hidden/offline deferral", async (t) => {
  const ui = await mount(t, "/crm");
  ui.document.visibilityState = "hidden";
  ui.navigator.onLine = false;
  ui.status("SUBSCRIBED", "CHANNEL_ERROR", "SUBSCRIBED", "CLOSED", "SUBSCRIBED");
  await ui.tick();
  assert.deepEqual(ui.calls, []);
  ui.document.visibilityState = "visible";
  ui.document.dispatchEvent(new Event("visibilitychange"));
  assert.deepEqual(ui.calls, []);
  ui.navigator.onLine = true;
  ui.window.dispatchEvent(new Event("online"));
  assert.deepEqual(ui.calls, [notifications, crm]);
  ui.status("TIMED_OUT", "SUBSCRIBED");
  await ui.tick(499);
  assert.deepEqual(ui.calls, [notifications, crm]);
  await ui.tick(1);
  assert.deepEqual(ui.calls, [notifications, crm, notifications, crm]);
});

for (const stop of ["unmount", "NO_SESSION"] as const) {
  test(`${stop} cancels deferred catch-up and ignores late channel callbacks`, async (t) => {
    const ui = await mount(t, "/dashboard");
    ui.document.visibilityState = "hidden";
    ui.status("SUBSCRIBED", "CLOSED", "SUBSCRIBED");
    await ui.tick();
    if (stop === "unmount") {
      await ui.unmount();
      assert.equal(ui.unsubscribe.mock.callCount(), 1);
    } else {
      ui.channel.onAuth!("NO_SESSION");
      ui.status("NO_SESSION");
    }
    ui.document.visibilityState = "visible";
    ui.document.dispatchEvent(new Event("visibilitychange"));
    ui.status("CHANNEL_ERROR", "SUBSCRIBED");
    await ui.tick();
    assert.deepEqual(ui.calls, stop === "unmount" ? [] : ["/login"]);
  });
}
