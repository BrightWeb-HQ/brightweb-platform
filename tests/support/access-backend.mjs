// In-memory Supabase API for access tests. The real @supabase/ssr client runs
// against it, so token refresh, retries and error handling are not imitated.
export const userId = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const profileId = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
let issued = 0;

export function session(n, expiresIn = 3600) {
  const exp = Math.floor(Date.now() / 1000) + expiresIn;
  return {
    access_token: [encode({ alg: "HS256", typ: "JWT" }), encode({ sub: userId(n), exp, jti: ++issued }), "c2ln"].join("."),
    token_type: "bearer",
    expires_in: expiresIn,
    expires_at: exp,
    refresh_token: `refresh-${n}`,
    // Deliberately wrong: nothing may use the user stored in the cookie.
    user: { id: "unverified-cookie-user", email: "unverified@example.invalid" },
  };
}

export function cookieStore(value) {
  const jar = new Map(value ? [["sb-stub-auth-token", `base64-${encode(value)}`]] : []);
  return {
    getAll: () => [...jar].map(([name, content]) => ({ name, value: content })),
    set: (name, content) => (content ? jar.set(name, content) : jar.delete(name)),
  };
}

export const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export function installBackend(answers = {}) {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://stub.example.invalid";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY = "sb_publishable_test";
  const calls = [];
  const defaults = {
    auth: (n) => json(200, { id: userId(n), aud: "authenticated", email: `user${n}@example.invalid` }),
    profile: (n) => json(200, profileId(n)),
    role: () => json(200, "staff"),
    refresh: (n) => json(200, session(n)),
  };
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const token = new Headers(init.headers).get("authorization")?.slice(7) ?? "";
    const name = {
      "/auth/v1/user": "auth",
      "/auth/v1/token": "refresh",
      "/rest/v1/rpc/current_profile_id": "profile",
      "/rest/v1/rpc/current_global_role": "role",
    }[url.pathname];
    if (!name) throw new Error(`Unexpected request: ${url.pathname}`);
    let n;
    try {
      n = name === "refresh"
        ? Number(JSON.parse(init.body).refresh_token.split("-")[1])
        : Number(JSON.parse(Buffer.from(token.split(".")[1], "base64url")).sub.slice(-12));
    } catch { n = 0; }
    calls.push({ name, n, token });
    return (answers[name] ?? defaults[name])(n, calls);
  };
  return calls;
}
