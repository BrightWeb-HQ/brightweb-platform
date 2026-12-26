import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { createElement as h } from "react";
import TestRenderer, { act } from "react-test-renderer";

import { resolveShellNavigationHref, useShellNavigate } from "../packages/app-shell/src/lib/navigation.ts";

const requireFromShell = createRequire(new URL("../packages/app-shell/package.json", import.meta.url));
const { AppRouterContext } = requireFromShell("next/dist/shared/lib/app-router-context.shared-runtime.js");

const current = "https://portal.example/crm?contact=contact-1";

test("in-app hrefs resolve to an absolute URL with query and hash intact", () => {
  assert.equal(resolveShellNavigationHref("/crm/organizations", current), "https://portal.example/crm/organizations");
  assert.equal(
    resolveShellNavigationHref("https://portal.example/crm/organizations?create=organization#members", current),
    "https://portal.example/crm/organizations?create=organization#members",
  );
  assert.equal(resolveShellNavigationHref("organizations", "https://portal.example/crm/"), "https://portal.example/crm/organizations");
});

test("the browser keeps other origins, other schemes, invalid URLs and the current path", () => {
  for (const href of [
    "https://crm.example/organizations",
    "//crm.example/organizations",
    "http://portal.example/crm/organizations",
    "mailto:team@portal.example",
    "blob:https://portal.example/1234",
    "http://",
    "#members",
    "/crm",
    "/crm?create=contact",
  ]) {
    assert.equal(resolveShellNavigationHref(href, current), null, href);
  }
});

async function navigateWith(router: unknown, href: string) {
  const assigned: string[] = [];
  const previousWindow = globalThis.window;
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: { location: { href: current, assign: (value: string) => assigned.push(value) } },
  });
  try {
    let navigate: (href: string) => void = () => assert.fail("not rendered");
    function Probe() {
      navigate = useShellNavigate();
      return null;
    }
    let renderer: TestRenderer.ReactTestRenderer;
    await act(async () => { renderer = TestRenderer.create(h(AppRouterContext.Provider, { value: router }, h(Probe))); });
    navigate(href);
    await act(async () => renderer.unmount());
    return assigned;
  } finally {
    Object.assign(globalThis, { window: previousWindow });
  }
}

test("navigation uses the app router in the app and the browser everywhere else", async () => {
  const pushed: string[] = [];
  const router = { push: (href: string) => pushed.push(href) };

  assert.deepEqual(await navigateWith(router, "/crm/organizations?organization=org-1"), []);
  assert.deepEqual(pushed, ["https://portal.example/crm/organizations?organization=org-1"]);

  assert.deepEqual(await navigateWith(router, "https://crm.example/organizations"), ["https://crm.example/organizations"]);
  assert.deepEqual(await navigateWith(null, "/crm/organizations"), ["/crm/organizations"]);
  assert.equal(pushed.length, 1);
});
