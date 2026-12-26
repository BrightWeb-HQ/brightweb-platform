// Stand-ins for the dashboard's children: the scenarios only check what the dashboard passes them.
export function CrmContactDialog() { return null; }
export function CrmContactsTable() { return null; }
export function CrmDashboardSidebar() { return null; }
export function CrmDeleteDialog() { return null; }
export function CrmStatusDialog() { return null; }
export function CrmTimelineBrowser() { return null; }
export function CrmReportBanner() { return null; }

export const shellActions = new Map();
export function useShellAction(name, handler) { shellActions.set(name, handler); }
export function useShellNavigate() { return () => {}; }
