"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";

/**
 * Resolves `href` like `window.location.assign` does and returns the absolute URL when the
 * router can open it in place. Returns null when the browser has to load it: another origin,
 * a non-web scheme, or the current path, where pages that read the URL at mount would not
 * see new query parameters.
 */
export function resolveShellNavigationHref(href: string, currentHref: string) {
  const current = new URL(currentHref);
  let target: URL;
  try {
    target = new URL(href, current);
  } catch {
    return null;
  }
  if (target.origin !== current.origin || !/^https?:$/.test(target.protocol)) return null;
  // An absolute URL also keeps the router from adding a configured basePath a second time.
  return target.pathname === current.pathname ? null : target.href;
}

function useOptionalRouter() {
  try {
    return useRouter();
  } catch {
    // Module UI can also render outside the App Router, where only the browser can navigate.
    return null;
  }
}

/** Opens an app URL without reloading the app, and any other URL as a normal browser navigation. */
export function useShellNavigate() {
  const router = useOptionalRouter();
  return useCallback((href: string) => {
    const routerHref = router ? resolveShellNavigationHref(href, window.location.href) : null;
    if (router && routerHref) router.push(routerHref);
    else window.location.assign(href);
  }, [router]);
}
