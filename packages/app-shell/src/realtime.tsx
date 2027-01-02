"use client";

import { useEffect, useRef, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  subscribeToAppActivityEvents,
  type AppActivityRealtimePayload,
} from "@brightweblabs/infra/realtime";
import {
  createRefreshScheduler,
  type RefreshScheduler,
  type RefreshSchedulerOptions,
} from "@brightweblabs/infra/request-observability";
import {
  DASHBOARD_EVENTS,
  mergeDashboardRefreshEventDetails,
  type DashboardRefreshEventDetail,
} from "./dashboard/events";

export const APP_ACTIVITY_REALTIME_EVENT = "brightweb:realtime:activity";
export const NOTIFICATIONS_REALTIME_REFRESH_EVENT =
  "brightweb:notifications:refresh";
export const CRM_REALTIME_REFRESH_EVENT = "brightweb:crm:refresh";
export const ADMIN_REALTIME_REFRESH_EVENT = "admin:refresh";
export const PROJECTS_REALTIME_REFRESH_EVENT = "projects:refresh";

export type ShellRealtimeViewer = {
  profileId: string | null;
  isAdmin: boolean;
  isStaff: boolean;
};

export type ShellRealtimeBridgeProps = {
  enabled?: boolean;
  viewer: ShellRealtimeViewer;
};

type ProjectRouteContext =
  | {
      baseHref: string;
      projectId: null;
      surface: "portfolio";
    }
  | {
      baseHref: string;
      projectId: string;
      surface: "detail";
    };

function dispatchCustomEvent<T>(name: string, detail: T) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function readString(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}

function readStringArray(value: unknown) {
  return Array.isArray(value)
    ? value.filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0
      )
    : [];
}

function eventPayload(payload: AppActivityRealtimePayload) {
  return payload.new.payload && typeof payload.new.payload === "object"
    ? payload.new.payload
    : {};
}

export function getRealtimeProjectId(payload: AppActivityRealtimePayload) {
  if (payload.new.domain !== "projects") return null;
  const projectId = readString(eventPayload(payload).project_id);
  if (projectId) return projectId;
  return payload.new.entity_table === "projects"
    ? readString(payload.new.entity_id)
    : null;
}

export function isRealtimeProjectDeleted(payload: AppActivityRealtimePayload) {
  return (
    payload.new.domain === "projects" &&
    (payload.new.event_type === "project_deleted" ||
      payload.new.event_type === "projects.project.deleted")
  );
}

export function isRealtimeProjectAccessRemoved(
  payload: AppActivityRealtimePayload,
  profileId: string | null
) {
  if (!profileId || payload.new.domain !== "projects") return false;
  const data = eventPayload(payload);
  if (payload.new.event_type === "project_members_synced") {
    return readStringArray(data.removed_profile_ids).includes(profileId);
  }
  return (
    payload.new.event_type === "member_removed" &&
    readString(data.profile_id) === profileId
  );
}

export function getProjectRouteContext(
  pathname: string
): ProjectRouteContext | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] === "account" && segments[1] === "projetos") {
    return segments[2]
      ? {
          baseHref: "/account/projetos",
          projectId: segments[2],
          surface: "detail",
        }
      : {
          baseHref: "/account/projetos",
          projectId: null,
          surface: "portfolio",
        };
  }
  if (segments[0] !== "projetos" && segments[0] !== "projects") return null;
  const baseHref = `/${segments[0]}`;
  return segments[1]
    ? {
        baseHref,
        projectId: segments[1],
        surface: "detail",
      }
    : {
        baseHref,
        projectId: null,
        surface: "portfolio",
      };
}

export function getRealtimeProjectRoutePayloads(
  payloads: readonly AppActivityRealtimePayload[],
  projectId: string
) {
  return payloads.filter((payload) => {
    const eventProjectId = getRealtimeProjectId(payload);
    return !eventProjectId || eventProjectId === projectId;
  });
}

/**
 * One authenticated activity stream fans out invalidation hints to every
 * mounted platform surface. Receiving modules always refetch authoritative data.
 */
export function ShellRealtimeBridge({
  enabled = true,
  viewer,
}: ShellRealtimeBridgeProps) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const pathnameRef = useRef(pathname);

  const schedulersRef = useRef<RefreshScheduler[]>([]);
  const routeRefreshDoneRef = useRef<(() => void) | null>(null);
  const [isRouteRefreshing, startRouteRefresh] = useTransition();

  // router.refresh() returns nothing; its transition ends once the new data shows.
  useEffect(() => {
    if (isRouteRefreshing) return;
    routeRefreshDoneRef.current?.();
    routeRefreshDoneRef.current = null;
  });

  useEffect(() => {
    if (pathnameRef.current === pathname) return;
    pathnameRef.current = pathname;
    for (const scheduler of schedulersRef.current) scheduler.resetInterval();
  }, [pathname]);

  useEffect(() => {
    if (!enabled) return;

    let connection: "initial" | "subscribed" | "disconnected" | "stopped" = "initial";
    let projectPayloads: AppActivityRealtimePayload[] = [];
    let catchUpProjects = false;
    let dashboardDetail: DashboardRefreshEventDetail | null = null;

    // Each callback returns false when the current page has nothing to refresh,
    // so events for other pages never hold back this one.
    const live = (run: RefreshSchedulerOptions["run"], delayMs = 250) =>
      createRefreshScheduler({ run, delayMs });

    const refreshRoute = () =>
      new Promise<void>((resolve) => {
        routeRefreshDoneRef.current = resolve;
        startRouteRefresh(() => router.refresh());
      });

    const schedulers = {
      notifications: live(() => {
        window.dispatchEvent(new Event(NOTIFICATIONS_REALTIME_REFRESH_EVENT));
      }, 100),
      crm: live(() => {
        if (pathnameRef.current !== "/crm") return false;
        dispatchCustomEvent(CRM_REALTIME_REFRESH_EVENT, { source: "realtime" });
      }),
      admin: live(() => {
        if (
          pathnameRef.current !== "/admin" &&
          !pathnameRef.current.startsWith("/admin/")
        )
          return false;
        window.dispatchEvent(new Event(ADMIN_REALTIME_REFRESH_EVENT));
      }),
      dashboard: live(() => {
        const pending = dashboardDetail;
        dashboardDetail = null;
        if (pathnameRef.current !== "/dashboard" || !pending) return false;
        dispatchCustomEvent(DASHBOARD_EVENTS.refresh, pending);
      }),
      projects: live(() => {
        const pending = projectPayloads;
        const refreshAll = catchUpProjects;
        projectPayloads = [];
        catchUpProjects = false;
        if (!refreshAll && pending.length === 0) return false;

        const route = getProjectRouteContext(pathnameRef.current);
        if (!route) return false;

        if (route.surface === "portfolio") {
          if (route.baseHref.startsWith("/account/")) return refreshRoute();
          dispatchCustomEvent(PROJECTS_REALTIME_REFRESH_EVENT, {
            source: "realtime",
          });
          return;
        }

        const routePayloads = getRealtimeProjectRoutePayloads(
          pending,
          route.projectId
        );
        if (!refreshAll && routePayloads.length === 0) return false;

        if (
          routePayloads.some(
            (event) =>
              isRealtimeProjectDeleted(event) ||
              isRealtimeProjectAccessRemoved(event, viewer.profileId)
          )
        ) {
          router.replace(route.baseHref);
          return;
        }
        return refreshRoute();
      }),
    };
    schedulersRef.current = Object.values(schedulers);
    const stopRefreshes = () => {
      connection = "stopped";
      for (const scheduler of Object.values(schedulers)) scheduler.cancel();
      projectPayloads = [];
      catchUpProjects = false;
      dashboardDetail = null;
    };

    const scheduleDashboardRefresh = (detail: DashboardRefreshEventDetail) => {
      dashboardDetail = mergeDashboardRefreshEventDetails(dashboardDetail, detail);
      schedulers.dashboard.request();
    };

    // A gap can affect any section. Keep real project events queued so a known
    // deletion or access removal still takes precedence over a route refresh.
    const catchUp = () => {
      catchUpProjects = true;
      schedulers.projects.request();
      if (viewer.isStaff) {
        schedulers.notifications.request();
        schedulers.crm.request();
        scheduleDashboardRefresh({ source: "realtime" });
      }
      if (viewer.isAdmin) schedulers.admin.request();
    };

    const onStatus = (status: string, error?: Error) => {
      if (connection === "stopped") return;
      const { dataset } = document.documentElement;
      dataset.brightwebRealtimeStatus = status;
      if (error) dataset.brightwebRealtimeError = error.message;
      else delete dataset.brightwebRealtimeError;

      if (status === "NO_SESSION") {
        stopRefreshes();
      } else if (status === "SUBSCRIBED") {
        const reconnected = connection === "disconnected";
        connection = "subscribed";
        if (reconnected) catchUp();
      } else if (connection === "subscribed") {
        connection = "disconnected";
      }
    };

    onStatus("CONNECTING");
    const unsubscribe = subscribeToAppActivityEvents({
      // Project clients only need project changes. Staff subscribe without a
      // client filter so newly added platform domains work by default.
      domains: viewer.isStaff ? undefined : ["projects"],
      onInsert: (payload) => {
        if (connection === "stopped") return;
        const count = Number.parseInt(
          document.documentElement.dataset.brightwebRealtimeEventCount ?? "0",
          10
        );
        document.documentElement.dataset.brightwebRealtimeEventCount = String(
          Number.isFinite(count) ? count + 1 : 1
        );
        document.documentElement.dataset.brightwebRealtimeLastEventAt =
          new Date().toISOString();
        document.documentElement.dataset.brightwebRealtimeLastDomain =
          payload.new.domain;
        document.documentElement.dataset.brightwebRealtimeLastEventType =
          payload.new.event_type;

        dispatchCustomEvent(APP_ACTIVITY_REALTIME_EVENT, payload);

        if (viewer.isStaff) {
          schedulers.notifications.request();
        }

        if (payload.new.domain === "crm" && viewer.isStaff) {
          schedulers.crm.request();
          scheduleDashboardRefresh({
            source: "realtime",
            domain: "crm",
            eventType: payload.new.event_type,
            sections: ["crm"],
          });
        }

        if (payload.new.domain === "admin" && viewer.isAdmin) {
          schedulers.admin.request();
        }

        if (payload.new.domain === "projects") {
          projectPayloads.push(payload);
          schedulers.projects.request();
          if (viewer.isStaff) {
            scheduleDashboardRefresh({
              source: "realtime",
              domain: "projects",
              eventType: payload.new.event_type,
              sections: ["projects", "tasks"],
            });
          }
        }
      },
      onAuth: (state) => {
        if (connection === "stopped") return;
        document.documentElement.dataset.brightwebRealtimeAuth = state;
        // A sign-out in another tab invalidates the mounted viewer and its channels.
        if (state === "NO_SESSION") {
          onStatus(state);
          window.location.replace("/login");
        }
      },
      onStatus,
    });

    return () => {
      stopRefreshes();
      unsubscribe();
      schedulersRef.current = [];
    };
  }, [enabled, router, viewer.isAdmin, viewer.isStaff, viewer.profileId]);

  return null;
}
