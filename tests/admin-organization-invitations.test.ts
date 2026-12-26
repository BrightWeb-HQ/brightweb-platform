import assert from "node:assert/strict";
import test from "node:test";

import { createAdminUserInvitationsHandler } from "../packages/module-admin/src/http.ts";
import {
  ADMIN_ORGANIZATION_INVITATIONS_MAX,
  listAdminOrganizationInvitations,
} from "../packages/module-admin/src/invitations.ts";
import { createAdminUiClient } from "../packages/module-admin/src/ui/client.ts";

type Row = {
  id: string;
  organization_id: string;
  invited_email: string;
  role: string;
  status: string;
  expires_at: string;
  created_at: string;
  token_hash: string;
  organizations: { name: string; created_at: string };
};

const FUTURE = "2999-01-01T00:00:00+00:00";

function row(index: number, overrides: Partial<Row> = {}): Row {
  return {
    id: `id-${String(index).padStart(6, "0")}`,
    organization_id: "org-1",
    invited_email: `person${index}@example.test`,
    role: "member",
    status: "pending",
    expires_at: FUTURE,
    created_at: "2026-12-01T10:00:00.000001+00:00",
    token_hash: "secret",
    organizations: { name: "Org 1", created_at: "2026-01-01T00:00:00+00:00" },
    ...overrides,
  };
}

/** Serves rows the way PostgREST does: filter by cursor, order, count, then cap. */
function createDatabase(rows: Row[], options: { maxRows?: number; error?: { code: string; message: string } } = {}) {
  const queries: string[] = [];
  const client = {
    from(table: string) {
      assert.equal(table, "organization_invitations");
      let cursor: { createdAt: string; id: string } | null = null;
      let limit = Infinity;
      const query = {
        select(columns: string) {
          queries.push(columns);
          return query;
        },
        or(filter: string) {
          const match = /^created_at\.lt\."(.+)",and\(created_at\.eq\."(.+)",id\.lt\.(.+)\)$/.exec(filter);
          assert.ok(match);
          assert.equal(match[1], match[2]);
          cursor = { createdAt: match[1], id: match[3] };
          return query;
        },
        order: () => query,
        limit(value: number) {
          limit = value;
          return query;
        },
        async overrideTypes() {
          if (options.error) return { data: null, error: options.error, count: null };
          const matching = rows
            .filter((item) => !cursor || item.created_at < cursor.createdAt
              || (item.created_at === cursor.createdAt && item.id < cursor.id))
            .sort((left, right) => (left.created_at === right.created_at
              ? (left.id < right.id ? 1 : -1)
              : (left.created_at < right.created_at ? 1 : -1)));
          return { data: matching.slice(0, Math.min(limit, options.maxRows ?? 1_000)), error: null, count: matching.length };
        },
      };
      return query;
    },
  };
  return { client: client as never, queries };
}

const OPT_IN = { "x-brightweb-include": "organization-invitations" };

function createHandlers(overrides: Record<string, unknown> = {}) {
  return createAdminUserInvitationsHandler({
    getAccess: async () => ({ ok: true, profileId: "admin" }),
    getServiceClient: () => ({}),
    listInvitations: async () => [{ id: "global-1" }],
    listOrganizationInvitations: async () => [{ id: "organization-1" }],
    createInvitation: async () => ({}),
    revokeInvitation: async () => {},
    ...overrides,
  } as never);
}

test("one query returns every organization's invitations with only the fields the page uses", async () => {
  const { client, queries } = createDatabase([
    row(1, { invited_email: " Person1@Example.test ", role: "admin" }),
    row(2, { expires_at: "2020-01-01T00:00:00+00:00" }),
    row(3, { status: "revoked", expires_at: "2020-01-01T00:00:00+00:00" }),
    row(4, { organization_id: "org-2", organizations: { name: "Org 2", created_at: "2026-02-01T00:00:00+00:00" } }),
  ]);
  const invitations = await listAdminOrganizationInvitations(client);

  assert.equal(queries.length, 1);
  assert.doesNotMatch(queries[0], /token/);
  // Newest organization first settles invitations created at the same moment.
  assert.equal(invitations?.[0].organizationName, "Org 2");
  assert.deepEqual(invitations?.find((item) => item.id === "id-000001"), {
    id: "id-000001",
    email: "person1@example.test",
    role: "admin",
    status: "pending",
    createdAt: "2026-12-01T10:00:00.000001+00:00",
    expiresAt: FUTURE,
    organizationId: "org-1",
    organizationName: "Org 1",
  });
  assert.equal(invitations?.find((item) => item.id === "id-000002")?.status, "expired");
  assert.equal(invitations?.find((item) => item.id === "id-000003")?.status, "revoked");
});

test("reading past the 1,000 row cap neither loses nor repeats invitations created at the same moment", async () => {
  const { client, queries } = createDatabase(Array.from({ length: 2_500 }, (_, index) => row(index)));
  const invitations = await listAdminOrganizationInvitations(client);

  assert.equal(queries.length, 3);
  assert.equal(new Set(invitations?.map((item) => item.id)).size, 2_500);
  assert.equal(invitations?.length, 2_500);
});

test("an incomplete list is never returned", async () => {
  const full = createDatabase(Array.from({ length: ADMIN_ORGANIZATION_INVITATIONS_MAX }, (_, index) => row(index)));
  assert.equal((await listAdminOrganizationInvitations(full.client))?.length, ADMIN_ORGANIZATION_INVITATIONS_MAX);
  assert.equal(full.queries.length, 5);

  const tooMany = createDatabase(Array.from({ length: ADMIN_ORGANIZATION_INVITATIONS_MAX + 1 }, (_, index) => row(index)));
  assert.equal(await listAdminOrganizationInvitations(tooMany.client), null);
  assert.equal(tooMany.queries.length, 1);

  const lowCap = createDatabase(Array.from({ length: 1_000 }, (_, index) => row(index)), { maxRows: 100 });
  assert.equal(await listAdminOrganizationInvitations(lowCap.client), null);
  assert.equal(lowCap.queries.length, 5);
});

test("missing Organizations tables give no list; other errors are raised", async () => {
  const missing = createDatabase([], { error: { code: "PGRST205", message: "not found" } });
  assert.equal(await listAdminOrganizationInvitations(missing.client), null);
  const broken = createDatabase([], { error: { code: "57014", message: "timeout" } });
  await assert.rejects(listAdminOrganizationInvitations(broken.client), /timeout/);
});

test("the admin route adds organization invitations only when asked, with or without a request argument", async () => {
  const plain = { data: [{ id: "global-1" }] };
  const combined = { ...plain, organizationInvitations: [{ id: "organization-1" }] };
  const url = "https://example.test";

  assert.deepEqual(await (await createHandlers().GET()).json(), plain);
  assert.deepEqual(await (await createHandlers().GET(new Request(url))).json(), plain);
  assert.deepEqual(await (await createHandlers().GET(new Request(url, { headers: OPT_IN }))).json(), combined);
  // Scaffolded routes call the handler without the request.
  const scaffolded = createHandlers({ getRequestHeaders: async () => new Headers(OPT_IN) });
  assert.deepEqual(await (await scaffolded.GET()).json(), combined);
});

test("denied callers never reach the organization read", async () => {
  let read = false;
  for (const status of [401, 403, 409, 503]) {
    const handlers = createHandlers({
      getAccess: async () => ({ ok: false, status, error: "denied" }),
      getServiceClient: () => { read = true; return {}; },
      listOrganizationInvitations: async () => { read = true; return []; },
    });
    const response = await handlers.GET(new Request("https://example.test", { headers: OPT_IN }));
    assert.equal(response.status, status);
    assert.equal("organizationInvitations" in await response.json(), false);
  }
  assert.equal(read, false);
});

test("a failed or incomplete organization read keeps the plain response", async (t) => {
  t.mock.method(console, "error", () => {});
  for (const listOrganizationInvitations of [
    undefined,
    async () => null,
    async () => { throw new Error("timeout"); },
  ]) {
    const response = await createHandlers({ listOrganizationInvitations })
      .GET(new Request("https://example.test", { headers: OPT_IN }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { data: [{ id: "global-1" }] });
  }
});

const globalInvitation = {
  id: "global-1", email: "g@example.test", role: "staff", status: "pending",
  createdAt: "2026-12-01T10:00:00+00:00", expiresAt: FUTURE,
};
const organizationInvitation = {
  id: "organization-1", email: "o@example.test", role: "admin", status: "expired",
  createdAt: "2026-12-01T10:00:00+00:00", expiresAt: "2026-12-02T00:00:00+00:00",
};

function createPage(responses: Record<string, unknown>) {
  const urls: string[] = [];
  const fetcher = async (url: string) => {
    urls.push(url);
    return url in responses ? Response.json(responses[url]) : Response.json({ error: "no" }, { status: 500 });
  };
  return { urls, client: createAdminUiClient("/api/admin/users", fetcher as typeof fetch) };
}

test("the page makes one request, and an older server gives the same list through each organization", async () => {
  const current = createPage({
    "/api/admin/users/invitations": {
      data: [globalInvitation],
      organizationInvitations: [{ ...organizationInvitation, organizationId: "org-1", organizationName: "Org 1" }],
    },
  });
  const older = createPage({
    "/api/admin/users/invitations": { data: [globalInvitation] },
    "/api/crm/organizations?page=1&pageSize=100": { data: { items: [{ id: "org-1", name: "Org 1" }] } },
    "/api/organizations/org-1/invitations?status=all": { data: { members: [], invitations: [organizationInvitation] } },
  });

  const list = await current.client.listInvitations();
  assert.equal(current.urls.length, 1);
  assert.deepEqual(list.map((item) => item.id), ["global-1", "organization-1"]);
  assert.equal(list[1].organizationRole, "admin");
  assert.deepEqual(await older.client.listInvitations(), list);
  assert.equal(older.urls.length, 3);
});
