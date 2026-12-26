import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { listCrmContacts } from "../packages/module-crm/src/data.ts";
import { parseCrmContactsRequest } from "../packages/module-crm/src/http.ts";
import { createCrmUiClient } from "../packages/module-crm/src/ui/client.ts";

const contactId = "00000000-0000-0000-0000-000000000042";

test("CRM dashboard opens the contact named in the address", () => {
  const env = { ...process.env };
  // Without this, the nested run reports to this test runner instead of printing its results.
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, [
    "--experimental-strip-types",
    "--loader", "./tests/support/ts-extension-loader.mjs",
    "--loader", "./tests/support/crm-dashboard-loader.mjs",
    "./tests/support/crm-dashboard-contact-scenarios.mjs",
  ], { cwd: new URL("..", import.meta.url), encoding: "utf8", env });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("CRM contacts endpoint accepts one contact id", async () => {
  let requested = "";
  const client = createCrmUiClient("/api/crm", (async (url: string) => {
    requested = url;
    return Response.json({ items: [], page: 1, pageSize: 1, total: 0, totalPages: 1 });
  }) as unknown as typeof fetch);
  await client.listContacts({ contactId, page: 1, pageSize: 1 });
  assert.equal(parseCrmContactsRequest(new URL(requested, "http://localhost")).contactId, contactId);
  assert.equal("contactId" in parseCrmContactsRequest("http://localhost/api/crm/contacts?contactId="), false);
});

test("CRM contacts list filters by one contact id and never widens a malformed one", async () => {
  const filters: unknown[][] = [];
  let queries = 0;
  const supabase = {
    from() {
      queries += 1;
      const query = {
        select: () => query,
        order: () => query,
        range: () => query,
        eq: (...filter: unknown[]) => { filters.push(filter); return query; },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [{ id: contactId }], count: 1, error: null }).then(resolve),
      };
      return query;
    },
  };
  const found = await listCrmContacts(supabase as never, { contactId });
  assert.equal(found.items[0]?.id, contactId);
  assert.deepEqual(filters, [["id", contactId]]);

  const malformed = await listCrmContacts(supabase as never, { contactId: "1' or true", pageSize: 1 });
  assert.deepEqual(malformed, { items: [], page: 1, pageSize: 1, total: 0, totalPages: 1 });
  assert.equal(queries, 1);
});
