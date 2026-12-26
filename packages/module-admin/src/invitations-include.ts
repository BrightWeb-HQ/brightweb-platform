/**
 * Request header that asks the admin invitations endpoint to also return
 * `organizationInvitations`. A header rather than a query parameter, because
 * app-owned route files call the handler without passing the request on.
 */
export const ADMIN_INVITATIONS_INCLUDE_HEADER = "x-brightweb-include";
export const ADMIN_INVITATIONS_INCLUDE_ORGANIZATIONS = "organization-invitations";
