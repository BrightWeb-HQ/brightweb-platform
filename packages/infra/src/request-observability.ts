export type UiRequestOutcome = "completed" | "aborted" | "failed";

export type UiRequestMetric = {
  domain: string;
  operation: string;
  outcome: UiRequestOutcome;
  durationMs: number;
  status: number | null;
  responseBytes: number | null;
};

export type UiRequestMetricObserver = (metric: UiRequestMetric) => void;

export type ObservedRequest = {
  domain: string;
  operation: string;
  observer?: UiRequestMetricObserver;
};

export type ServerTimingMetric = {
  name: string;
  durationMs: number;
  description?: string;
};

export type LatestRequest = {
  signal: AbortSignal;
  isCurrent: () => boolean;
  finish: () => void;
};

export type LatestRequestController = {
  begin: () => LatestRequest;
  abort: () => void;
  hasActiveRequest: () => boolean;
};

export function isAbortError(error: unknown) {
  return error instanceof Error && error.name === "AbortError";
}

/**
 * Owns a single replaceable request. Starting the next request aborts the
 * previous one, and the guard prevents stale state commits when a custom
 * fetcher does not honor AbortSignal.
 */
export function createLatestRequestController(): LatestRequestController {
  let current: AbortController | null = null;
  return {
    begin() {
      current?.abort();
      const controller = new AbortController();
      current = controller;
      return {
        signal: controller.signal,
        isCurrent: () => current === controller && !controller.signal.aborted,
        finish: () => {
          if (current === controller) current = null;
        },
      };
    },
    abort() {
      current?.abort();
      current = null;
    },
    hasActiveRequest: () => current !== null,
  };
}

/**
 * Shared pace for refreshes caused by live events: a few changes in a row stay
 * prompt, a steady stream settles at one refresh every two seconds.
 */
export const LIVE_REFRESH_PACE = { intervalMs: 500, maxIntervalMs: 2_000 };

export type RefreshSchedulerOptions = {
  /**
   * Performs the refresh. A returned promise keeps the refresh in flight until
   * it settles. Return `false` when nothing was refreshed, so the next request
   * is not held back.
   */
  run: () => void | false | Promise<unknown>;
  /** Wait before the first refresh, so changes made together share it. */
  delayMs?: number;
  /** Shortest time between two refreshes. Doubles while requests keep coming. */
  intervalMs?: number;
  /** Upper bound for the doubling interval. */
  maxIntervalMs?: number;
  /** A refresh that has not settled by now no longer holds back the next one. */
  maxInFlightMs?: number;
};

export type RefreshScheduler = {
  /** Asks for a refresh that starts after this call. */
  request: () => void;
  /**
   * Registers a load started elsewhere, such as after saving. It replaces the
   * load in flight and answers every request made so far. Call the returned
   * function when it settles.
   */
  begin: () => () => void;
  /** Drops the wait left over from earlier refreshes, for a new page. */
  resetInterval: () => void;
  cancel: () => void;
};

/**
 * Spreads out refreshes caused by live events: the first is prompt, later ones
 * are limited while events keep coming, and one always runs after the last
 * event. A refresh asked for while another is in flight runs afterwards.
 */
export function createRefreshScheduler({
  run,
  delayMs = 0,
  intervalMs = 0,
  maxIntervalMs = intervalMs,
  maxInFlightMs = 5_000,
}: RefreshSchedulerOptions): RefreshScheduler {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let requestedAt: number | null = null;
  let active: { startedAt: number } | null = null;
  let nextIntervalMs = intervalMs;
  let lastStart: { at: number; intervalMs: number } | null = null;

  // Clamped so that a changed system clock can never stretch a wait.
  const remaining = (since: number, wait: number) =>
    Math.min(wait, Math.max(0, since + wait - Date.now()));
  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const begin = () => {
    clearTimer();
    requestedAt = null;
    const load = { startedAt: Date.now() };
    active = load;
    return () => {
      if (active !== load) return;
      active = null;
      arm();
    };
  };
  const fire = () => {
    const finish = begin();
    const previous = { lastStart, nextIntervalMs };
    lastStart = { at: Date.now(), intervalMs: nextIntervalMs };
    nextIntervalMs = Math.min(maxIntervalMs, nextIntervalMs * 2);
    let result: ReturnType<typeof run>;
    try {
      result = run();
    } catch (error) {
      finish();
      throw error;
    }
    if (result === false) ({ lastStart, nextIntervalMs } = previous);
    if (result instanceof Promise) void result.then(finish, finish);
    else finish();
  };
  function arm() {
    clearTimer();
    if (requestedAt === null) return;
    const wait = Math.max(
      remaining(requestedAt, delayMs),
      lastStart ? remaining(lastStart.at, lastStart.intervalMs) : 0,
      active ? remaining(active.startedAt, maxInFlightMs) : 0,
    );
    if (wait > 0) timer = setTimeout(fire, wait);
    else fire();
  }

  return {
    request() {
      if (requestedAt !== null) return;
      requestedAt = Date.now();
      if (!lastStart || remaining(lastStart.at, maxIntervalMs) === 0) {
        nextIntervalMs = intervalMs;
      }
      arm();
    },
    begin,
    resetInterval() {
      lastStart = null;
      nextIntervalMs = intervalMs;
      arm();
    },
    cancel() {
      clearTimer();
      requestedAt = null;
      active = null;
      lastStart = null;
      nextIntervalMs = intervalMs;
    },
  };
}

function now() {
  return typeof globalThis.performance === "undefined" ? Date.now() : globalThis.performance.now();
}

function responseBytes(response: Response) {
  const value = response.headers.get("content-length");
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function emitMetric(request: ObservedRequest, metric: Omit<UiRequestMetric, "domain" | "operation">) {
  const complete = { domain: request.domain, operation: request.operation, ...metric };
  try {
    request.observer?.(complete);
  } catch {
    // Telemetry is best-effort and must never change the request outcome.
  }
  if (typeof globalThis.performance?.measure !== "function") return;
  try {
    const endedAt = globalThis.performance.now();
    const measureName = `brightweb:${request.domain}:${request.operation}:${metric.outcome}`;
    globalThis.performance.clearMeasures(measureName);
    globalThis.performance.measure(measureName, {
      start: endedAt - metric.durationMs,
      end: endedAt,
      detail: complete,
    });
  } catch {
    // Older browsers may not support PerformanceMeasureOptions.detail.
  }
}

export async function observedFetch(
  fetcher: typeof fetch,
  input: URL | RequestInfo,
  init: RequestInit | undefined,
  request: ObservedRequest,
): Promise<Response> {
  const startedAt = now();
  try {
    const response = await fetcher(input, init);
    emitMetric(request, {
      outcome: response.ok ? "completed" : "failed",
      durationMs: Math.max(0, now() - startedAt),
      status: response.status,
      responseBytes: responseBytes(response),
    });
    return response;
  } catch (error) {
    emitMetric(request, {
      outcome: error instanceof Error && error.name === "AbortError" ? "aborted" : "failed",
      durationMs: Math.max(0, now() - startedAt),
      status: null,
      responseBytes: null,
    });
    throw error;
  }
}

function timingToken(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

export function appendServerTiming(response: Response, metrics: ServerTimingMetric[]) {
  const values = metrics
    .filter((metric) => Number.isFinite(metric.durationMs) && metric.durationMs >= 0)
    .map((metric) => {
      const description = metric.description?.replace(/["\\]/g, "");
      return `${timingToken(metric.name)};dur=${metric.durationMs.toFixed(1)}${description ? `;desc="${description}"` : ""}`;
    });
  if (values.length === 0) return response;
  const existing = response.headers.get("server-timing");
  response.headers.set("server-timing", [...(existing ? [existing] : []), ...values].join(", "));
  return response;
}

export function elapsedMs(startedAt: number) {
  return Math.max(0, now() - startedAt);
}

export function requestStartedAt() {
  return now();
}
