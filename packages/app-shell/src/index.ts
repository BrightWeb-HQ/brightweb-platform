export { AppHeader } from "./components/app-header";
export type { AppHeaderProps } from "./components/app-header";
export type { AppHeaderBreadcrumb } from "./components/app-header";
export { AlertsMenu } from "./components/alerts-menu";
export type { AlertsMenuProps, ShellNotification } from "./components/alerts-menu";
export { useShellNotifications } from "./use-shell-notifications";
export type { UseShellNotificationsOptions } from "./use-shell-notifications";
export {
  ADMIN_REALTIME_REFRESH_EVENT,
  APP_ACTIVITY_REALTIME_EVENT,
  CRM_REALTIME_REFRESH_EVENT,
  NOTIFICATIONS_REALTIME_REFRESH_EVENT,
  PROJECTS_REALTIME_REFRESH_EVENT,
  ShellRealtimeBridge,
  getProjectRouteContext,
  getRealtimeProjectId,
  getRealtimeProjectRoutePayloads,
  isRealtimeProjectAccessRemoved,
  isRealtimeProjectDeleted,
} from "./realtime";
export type { ShellRealtimeBridgeProps, ShellRealtimeViewer } from "./realtime";
export {
  AppSheetBody,
  AppSheetFooter,
  AppSheetHeader,
  SheetSelect,
  SheetSection,
  sheetAccentTextareaClassName,
  sheetBodyClassName,
  sheetDatePickerButtonClassName,
  sheetEditControlClassName,
  sheetFieldLabelClassName,
  sheetFooterClassName,
  sheetHeaderClassName,
  sheetHeaderEditingClassName,
  sheetSectionClassName,
  sheetSectionEditingClassName,
  sheetSectionHeaderClassName,
  sheetSectionHeaderEditingClassName,
  sheetSectionTitleClassName,
  sheetShellClassName,
  sheetViewControlClassName,
} from "./components/app-sheet";
export type { AppSheetHeaderProps, SheetSelectOption, SheetSelectProps } from "./components/app-sheet";
export { AppShellFrame } from "./components/app-shell-frame";
export type { AppShellFrameProps } from "./components/app-shell-frame";
export { ClientPortalFrame } from "./components/client-portal-frame";
export type { ClientPortalFrameProps } from "./components/client-portal-frame";
export { AccountMenu } from "./components/account-menu";
export {
  applyShellRegistrationOverrides,
  buildClientAppShellRegistration,
  getShellNavGroup,
  getShellNavItem,
  isShellNavItemActive,
  matchesShellPath,
  overrideNavHref,
  resolveClientAppShellConfig,
  resolveShellToolbarSurface,
} from "./config";
export { DesktopSidebar } from "./components/desktop-sidebar";
export {
  ShellActionsProvider,
  triggerShellToolbarAction,
  useRegisteredShellActions,
  useShellAction,
  useShellActionDispatch,
  useShellActionReady,
  useShellActionsReady,
  useShellActionsRegistry,
} from "./lib/shell-actions";
export type { ShellActionsProviderProps } from "./lib/shell-actions";
export { useShellNavigate } from "./lib/navigation";
export { ShellActionRegistry } from "./lib/shell-action-registry";
export type { ShellActionAliases, ShellActionHandler } from "./lib/shell-action-registry";
export { MobileNav } from "./components/mobile-nav";
export { PillTabs } from "./components/pill-tabs";
export type { PillTabItem, PillTabsProps } from "./components/pill-tabs";
export { ThemeMenu } from "./components/theme-menu";
export * from "./theme/index";
export {
  ToolbarDropdownChip,
  ToolbarFiltersPill,
  ToolbarFilterToggle,
  ToolbarNewMenu,
  ToolbarSearchRefreshPill,
  ToolbarSearchField,
} from "./components/toolbar-shared";
export type { ToolbarSearchFieldProps } from "./components/toolbar-shared";
export type {
  AccountMenuProps,
  BuiltClientAppShellRegistration,
  ClientAppShellRegistration,
  ClientAppShellConfig,
  AppNavItem,
  DesktopSidebarProps,
  LayoutUser,
  MobileNavProps,
  NavGroupConfig,
  PrimaryNavItem,
  ResolvedClientAppShellConfig,
  ResolvedShellNavGroupConfig,
  ShellAccessLevel,
  ShellBrand,
  ShellBrandAsset,
  ShellContextualAction,
  ShellModulePlacement,
  ShellModuleRegistration,
  ShellRegistrationOverride,
  ShellRegistrationOverrides,
  ShellNavGroupConfig,
  ShellNavItemConfig,
  ShellNavSectionConfig,
  ShellPathMatcher,
  ShellToolsSectionBase,
  ShellToolbarRouteConfig,
  ShellToolbarSurface,
  ShellViewerContext,
  ThemeMenuProps,
  ToolNavItem,
} from "./types";
export { computeInitials } from "./utils";
export {
  createShellNavState,
  getActiveShellNavGroupKeys,
  shellNavStateReducer,
  useShellNavState,
} from "./use-shell-nav-state";
export type {
  ShellNavState,
  ShellNavStateAction,
  ShellNavStateGroup,
  UseShellNavStateOptions,
} from "./use-shell-nav-state";
export * from "./dashboard/index";
export * from "./status-pages/index";
