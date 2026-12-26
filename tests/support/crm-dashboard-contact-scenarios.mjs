import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h, StrictMode } from "react";
import { act, create } from "react-test-renderer";

import { CrmDashboard } from "../../packages/module-crm/src/ui/dashboard.tsx";
import { CRM_UI_EVENTS } from "../../packages/module-crm/src/ui/hooks.ts";
import { CrmContactDialog, CrmContactsTable, shellActions } from "./crm-dashboard-ui.mjs";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const contact = (id) => ({ id, first_name: id, last_name: null, email: null, phone: null, status: "lead", source: null, owner_id: null, organization_id: null, created_at: "2026-07-01T00:00:00Z", updated_at: "2026-07-01T00:00:00Z" });
const list = (...items) => ({ items, page: 1, pageSize: 20, total: items.length, totalPages: 1 });

function visit(href) {
  const location = { href: new URL(href, "http://localhost").href };
  globalThis.window = {
    location,
    history: { state: null, replaceState(_state, _title, next) { location.href = new URL(next, location.href).href; } },
    dispatchEvent() {},
    setTimeout,
    clearTimeout,
  };
}
const currentPath = () => window.location.href.slice("http://localhost".length);

/** `lookup` answers requests for one contact; every other request gets the first page. */
async function open(href, { lookup, page = list(contact("listed")), strict = false, initialData } = {}) {
  visit(href);
  const lookups = [];
  const client = {
    async listContacts(params, options) {
      if (!params.contactId) return { ...page, items: [...page.items] };
      lookups.push({ params, signal: options?.signal });
      return lookup(params.contactId, options?.signal);
    },
    getStats: async () => ({ total: 0, byStatus: {} }),
    listOwners: async () => [],
    listOrganizations: async () => [],
    listTimeline: async () => [],
    deleteContacts: async () => {},
  };
  const dashboard = h(CrmDashboard, { client, initialData });
  let tree;
  await act(async () => { tree = create(strict ? h(StrictMode, null, dashboard) : dashboard); });
  const dialog = () => tree.root.findByType(CrmContactDialog).props;
  return {
    lookups,
    dialog,
    opened: () => (dialog().open ? dialog().contact?.id ?? "new" : null),
    clickRow: (id) => act(async () => tree.root.findByType(CrmContactsTable).props.onRowClick(contact(id))),
    close: () => act(async () => dialog().onOpenChange(false)),
    shell: (event) => act(async () => { shellActions.get(event)(); }),
    unmount: () => act(async () => tree.unmount()),
    alerts: () => tree.root.findAll((node) => node.props.role === "alert").length,
  };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test("a contact on the first page opens without another request", async () => {
  const view = await open("/crm?contact=listed", { lookup: () => assert.fail("already loaded") });
  assert.equal(view.opened(), "listed");
  assert.equal(view.lookups.length, 0);
});

test("a contact outside the first page is fetched and opened", async () => {
  for (const options of [
    {},
    { strict: true },
    { page: list() },
    { initialData: { contacts: list(contact("listed")) } },
  ]) {
    const view = await open("/crm?contact=far", { ...options, lookup: async (id) => list(contact(id)) });
    assert.equal(view.opened(), "far", JSON.stringify(options));
    assert.equal(currentPath(), "/crm?contact=far");
    assert.equal(view.lookups.at(-1).params.contactId, "far");
    if (!options.strict) assert.equal(view.lookups.length, 1);
  }
});

test("closing the dialog clears the link and a list refresh does not reopen it", async () => {
  const view = await open("/crm?view=all&contact=far", { lookup: async (id) => list(contact(id)) });
  await view.close();
  assert.equal(view.opened(), null);
  assert.equal(currentPath(), "/crm?view=all");
  await view.shell(CRM_UI_EVENTS.refresh);
  assert.equal(view.opened(), null);
  assert.equal(view.lookups.length, 1);
});

test("a contact that cannot be read leaves the list usable and drops the link", async () => {
  // A client app may pass its own client that ignores contactId, so other contacts must not open.
  for (const answer of [list(), list(contact("someone-else"))]) {
    const view = await open("/crm?contact=gone", { lookup: async () => answer });
    assert.equal(view.opened(), null);
    assert.equal(view.alerts(), 0);
    assert.equal(currentPath(), "/crm");
  }
});

test("a failed lookup stays quiet and keeps the link for a reload", async () => {
  const view = await open("/crm?contact=far", { lookup: async () => { throw new Error("offline"); } });
  assert.equal(view.opened(), null);
  assert.equal(view.alerts(), 0);
  assert.equal(currentPath(), "/crm?contact=far");
  await view.shell(CRM_UI_EVENTS.createContact);
  await view.shell(CRM_UI_EVENTS.refresh);
  assert.equal(view.opened(), "new");
  assert.equal(view.lookups.length, 1);
});

test("a slow lookup never replaces what the user opened meanwhile", async () => {
  for (const [action, expected] of [
    [(view) => view.clickRow("listed"), "listed"],
    [(view) => view.shell(CRM_UI_EVENTS.createContact), "new"],
  ]) {
    const answer = deferred();
    const view = await open("/crm?contact=far", { lookup: () => answer.promise });
    await action(view);
    assert.equal(view.lookups[0].signal.aborted, true);
    await act(async () => answer.resolve(list(contact("far"))));
    assert.equal(view.opened(), expected);
  }
});

test("leaving the page cancels the lookup and keeps the next page's address", async () => {
  const answer = deferred();
  const view = await open("/crm?contact=far", { lookup: () => answer.promise });
  await view.unmount();
  window.location.href = "http://localhost/crm/organizations?contact=far";
  await act(async () => answer.resolve(list()));
  assert.equal(view.lookups[0].signal.aborted, true);
  assert.equal(currentPath(), "/crm/organizations?contact=far");
});
