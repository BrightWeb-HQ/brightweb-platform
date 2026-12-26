// Runs in its own process: cache() only shares inside the React server build.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createRequire, registerHooks } from "node:module";
import { cookieStore, installBackend, json, profileId, session, userId } from "./access-backend.mjs";

const require = createRequire(new URL("../../packages/core-auth/package.json", import.meta.url));
registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === "next/navigation" ? "next/dist/client/components/navigation.react-server.js" : specifier, context);
  },
});
const React = require("react");
const { renderToReadableStream } = require("next/dist/compiled/react-server-dom-webpack/server.node");
const { getServerAccess, requireServerUserAccess } = await import("../../packages/core-auth/src/server.ts");

const request = new AsyncLocalStorage();
globalThis.__testCookieStore = () => request.getStore();
const render = async (seen) => {
  const Check = async ({ read, children }) => {
    const access = await read();
    seen.push([access.user?.id, access.profileId ?? access.profile?.id, access.role]);
    return children ?? null;
  };
  const page = React.createElement(Check, { read: getServerAccess });
  const layout = React.createElement(Check, { read: requireServerUserAccess }, page);
  const errors = [];
  await new Response(renderToReadableStream(layout, {}, { onError: (error) => { errors.push(error); } })).text();
  assert.deepEqual(errors, []);
};

const roles = new Map();
const calls = installBackend({
  auth: async (n) => {
    await new Promise((resolve) => setTimeout(resolve, n % 7));
    return json(200, { id: userId(n) });
  },
  role: (n) => json(200, roles.get(n) ?? "staff"),
});

// Overlapping requests: each layout and page sees only its own user, with one set of checks.
await Promise.all(Array.from({ length: 200 }, (_, index) => request.run(cookieStore(session(index + 1)), async () => {
  const seen = [];
  await render(seen);
  const own = [userId(index + 1), profileId(index + 1), "staff"];
  assert.deepEqual(seen, [own, own]);
})));
assert.equal(calls.length, 600);

// Same request, as when a server action changes identity and the page renders again.
await request.run(cookieStore(session(1)), async () => {
  const store = request.getStore();
  const seen = [];
  await render(seen);
  assert.equal((await requireServerUserAccess()).role, "staff");
  roles.set(1, "client");
  assert.equal((await requireServerUserAccess()).role, "client");
  await render(seen);
  store.set("sb-stub-auth-token", cookieStore(session(2)).getAll()[0].value);
  await render(seen);
  store.set("sb-stub-auth-token", "");
  await render(seen);
  assert.deepEqual(seen.map(([user, , role]) => [user, role]), [
    [userId(1), "staff"], [userId(1), "staff"],
    [userId(1), "client"], [userId(1), "client"],
    [userId(2), "staff"], [userId(2), "staff"],
    [undefined, undefined], [undefined, null],
  ]);
});
console.log("PASS access render scenarios");
