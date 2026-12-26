import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test, { afterEach, beforeEach } from "node:test";
import { getServerAccess, requireServerUserAccess } from "../packages/core-auth/src/server.ts";
import { cookieStore, installBackend, json, profileId, session, userId } from "./support/access-backend.mjs";

type Call = { name: string; n: number; token: string };
type Answers = Record<string, (n: number, calls: Call[]) => Response | Promise<Response>>;

const originalFetch = globalThis.fetch;
const originalConsoleError = console.error;
const originalConsoleWarn = console.warn;
let logs: unknown[][] = [];
let warnings: unknown[][] = [];
const unhandled: unknown[] = [];
process.on("unhandledRejection", (reason) => { unhandled.push(reason); });

beforeEach(() => {
  logs = [];
  warnings = [];
  unhandled.length = 0;
  console.error = (...args) => { logs.push(args); };
  console.warn = (...args) => { warnings.push(args); };
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  console.error = originalConsoleError;
  console.warn = originalConsoleWarn;
});

function setup(answers: Answers = {}, cookie: unknown = session(1)): Call[] {
  const store = cookieStore(cookie);
  Object.assign(globalThis, { __testCookieStore: () => store });
  return installBackend(answers);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const never = () => new Promise<Response>(() => {});
const drop = () => { throw new TypeError("fetch failed"); };
const revoked = () => json(401, { code: "PT401", message: "A current session is required" });
const broken = () => json(500, { code: "XX000", message: "database failure" });

const denied = { ok: false, status: 401, error: "Não autorizado." };
const noProfile = { ok: false, status: 409, error: "Perfil em falta." };
const profileFailed = { ok: false, status: 503, error: "Não foi possível carregar o perfil." };
const roleFailed = { ok: false, status: 503, error: "Não foi possível validar o acesso." };
const profileLog = ["[core-auth.getProfileIdForUser]", { userId: userId(1), code: "XX000", message: "database failure" }];
const roleLog = ["[core-auth.requireServerUserAccess.role]", { userId: userId(1), code: "XX000", message: "database failure" }];

const refusals: Record<string, () => Response> = {
  "forged or tampered token": () => json(403, { code: 403, error_code: "bad_jwt", msg: "invalid JWT" }),
  "banned user": () => json(403, { code: 403, error_code: "user_banned", msg: "User is banned" }),
  "deleted user": () => json(403, { code: 403, error_code: "user_not_found", msg: "User not found" }),
  "revoked session": () => json(403, { code: 403, error_code: "session_not_found", msg: "Session not found" }),
  "auth server failure": () => json(500, { msg: "failure" }),
  "dropped auth connection": drop,
};

for (const [name, auth] of Object.entries(refusals)) {
  test(`${name} is refused although the database would answer`, async () => {
    setup({ auth });
    assert.deepEqual(await requireServerUserAccess(), denied);
    assert.equal((await getServerAccess()).user, null);
    assert.deepEqual(logs, []);
  });
}

const outcomes: [string, Answers, object, unknown[][]][] = [
  ["PT401 from the profile lookup", { profile: revoked }, denied, []],
  ["PT401 from the role lookup", { role: revoked }, denied, []],
  ["missing profile", { profile: () => json(200, null) }, noProfile, []],
  ["profile error", { profile: broken }, profileFailed, [profileLog]],
  ["role error", { role: broken }, roleFailed, [roleLog]],
  ["dropped role connection", { role: drop }, roleFailed, [["[core-auth.requireServerUserAccess.role]",
    { userId: userId(1), code: "", message: "TypeError: fetch failed" }]]],
  ["profile error and revoked role", { profile: broken, role: revoked }, profileFailed, [profileLog]],
  ["revoked profile and role error", { profile: revoked, role: broken }, denied, []],
  ["missing profile and role error", { profile: () => json(200, null), role: broken }, noProfile, []],
  ["refused user, profile error and role error", { auth: refusals["revoked session"], profile: broken, role: broken }, denied, []],
];

for (const [name, answers, expected, expectedLogs] of outcomes) {
  test(`${name}: status, message and log`, async () => {
    // Every completion order must give the same answer.
    for (const slow of ["none", "auth", "profile", "role"]) {
      logs = [];
      const delayed = Object.fromEntries(["auth", "profile", "role"].map((key) => [key, async (n: number, calls: Call[]) => {
        if (slow === key) await new Promise((resolve) => setTimeout(resolve, 15));
        const fallback: Answers = {
          auth: () => json(200, { id: userId(n), aud: "authenticated" }),
          profile: () => json(200, profileId(n)),
          role: () => json(200, "staff"),
        };
        return (answers[key] ?? fallback[key])(n, calls);
      }]));
      setup(delayed);
      assert.deepEqual(await requireServerUserAccess(), expected);
      assert.deepEqual(logs, expectedLogs);
    }
  });
}

test("a signed-in user gets the verified identity, never the one stored in the cookie", async () => {
  for (const [value, role] of [["admin", "admin"], ["staff", "staff"], ["client", "client"], [null, null], ["owner", null], [7, null]]) {
    const calls = setup({ role: () => json(200, value) });
    const access = await requireServerUserAccess();
    assert.ok(access.ok);
    assert.equal(access.user.id, userId(1));
    assert.equal(access.profileId, profileId(1));
    assert.equal(access.role, role);
    assert.deepEqual(calls.map((call) => call.name).sort(), ["auth", "profile", "role"]);
  }
  assert.deepEqual([logs, warnings], [[], []]);
});

test("getServerAccess still ignores profile and role errors other than PT401", async () => {
  setup({ role: broken });
  let access = await getServerAccess();
  assert.equal(access.user?.id, userId(1));
  assert.deepEqual([access.profile, access.role, access.isStaff], [{ id: profileId(1) }, null, false]);
  assert.deepEqual(logs, []);

  setup({ profile: broken });
  access = await getServerAccess();
  assert.deepEqual([access.user?.id, access.profile, access.role], [userId(1), null, "staff"]);
  assert.deepEqual(logs, [profileLog]);

  for (const answers of [{ profile: revoked }, { role: revoked }] as Answers[]) {
    setup(answers);
    assert.equal((await getServerAccess()).user, null);
  }
});

test("the three checks start together", { timeout: 5000 }, async () => {
  let started = 0;
  let release = () => {};
  const all = new Promise<void>((resolve) => { release = resolve; });
  const wait = async () => { if (++started === 3) release(); await all; };
  setup({
    auth: async (n) => { await wait(); return json(200, { id: userId(n) }); },
    profile: async (n) => { await wait(); return json(200, profileId(n)); },
    role: async () => { await wait(); return json(200, "staff"); },
  });
  assert.equal((await requireServerUserAccess()).ok, true);
});

test("visitors without a usable session start no requests", async () => {
  for (const cookie of [null, { access_token: "incomplete" }]) {
    const calls = setup({}, cookie);
    assert.deepEqual(await requireServerUserAccess(), denied);
    assert.equal((await getServerAccess()).user, null);
    assert.deepEqual(calls, []);
  }
});

test("a refused token costs one profile and one role request, and no retry", async () => {
  const calls = setup({ auth: refusals["forged or tampered token"], profile: revoked, role: revoked });
  assert.deepEqual(await requireServerUserAccess(), denied);
  await settle();
  assert.deepEqual(calls.map((call) => call.name).sort(), ["auth", "profile", "role"]);
});

test("a hanging check cannot grant access or delay a refusal", { timeout: 5000 }, async () => {
  setup({ auth: refusals["revoked session"], profile: never, role: never });
  assert.deepEqual(await requireServerUserAccess(), denied);
  setup({ profile: () => json(200, null), role: never });
  assert.deepEqual(await requireServerUserAccess(), noProfile);

  for (const key of ["auth", "profile", "role"]) {
    setup({ [key]: never });
    const result = await Promise.race([requireServerUserAccess(), settle().then(() => "pending")]);
    assert.equal(result, "pending");
  }
});

test("unread failures do not become unhandled rejections", async () => {
  setup();
  const access = await requireServerUserAccess();
  assert.ok(access.ok);
  const client = Object.getPrototypeOf(access.supabase);
  const { rpc } = client;
  client.rpc = () => Promise.reject(new Error("client failure"));
  setup({ auth: refusals["revoked session"] });
  try {
    assert.deepEqual(await requireServerUserAccess(), denied);
    await settle();
    setup();
    await assert.rejects(requireServerUserAccess(), /client failure/);
    await settle();
  } finally {
    client.rpc = rpc;
  }
  assert.deepEqual(unhandled, []);
});

test("one dropped profile connection is retried", async () => {
  let attempts = 0;
  setup({ profile: (n) => (++attempts === 1 ? drop() : json(200, profileId(n))) });
  assert.equal((await requireServerUserAccess()).ok, true);
  assert.equal(attempts, 2);
});

test("an expired token refreshes once and all checks use the new token", async () => {
  const calls = setup({}, session(1, -60));
  const access = await requireServerUserAccess();
  assert.ok(access.ok);
  assert.deepEqual(calls.map((call) => call.name).sort(), ["auth", "profile", "refresh", "role"]);
  assert.equal(calls[0].name, "refresh");
  const tokens = new Set(calls.slice(1).map((call) => call.token));
  assert.equal(tokens.size, 1);
  assert.equal(calls[1].n, 1);
});

test("a failed refresh is refused without database requests", async () => {
  const calls = setup({ refresh: () => json(400, { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" }) }, session(1, -60));
  assert.deepEqual(await requireServerUserAccess(), denied);
  assert.deepEqual(calls.map((call) => call.name), ["refresh"]);
});

test("outside a render every call checks again", async () => {
  let role = "admin";
  const calls = setup({ role: () => json(200, role) });
  const first = await requireServerUserAccess();
  role = "client";
  const second = await requireServerUserAccess();
  assert.deepEqual([first.ok && first.role, second.ok && second.role], ["admin", "client"]);
  assert.equal(calls.length, 6);
});

test("one React server render shares the checks and separate renders never do", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [
    "--conditions=react-server",
    "--experimental-strip-types",
    "--loader", "./tests/support/ts-extension-loader.mjs",
    "./tests/support/access-render-scenarios.mjs",
  ], { cwd: fileURLToPath(new URL("..", import.meta.url)), timeout: 30_000 });
  assert.match(stdout, /PASS access render scenarios/);
});
