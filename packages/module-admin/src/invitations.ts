import type { SupabaseClient } from "@supabase/supabase-js";
import { sendAdminUserInviteEmail } from "./invite-email";

export const ADMIN_USER_INVITE_EXPIRY_DAYS = 14;
export const ADMIN_USER_INVITE_EMAIL_DELIVERY_ERROR =
  "Não foi possível enviar o email de convite. O convite não foi guardado. Verifique a configuração do Resend.";
export const ADMIN_USER_INVITE_CLEANUP_FAILED_ERROR =
  "Não foi possível enviar o email. O convite pendente foi mantido; revogue-o antes de tentar novamente.";
export const ADMIN_USER_INVITE_STATE_CHANGED_ERROR =
  "O estado do convite mudou durante o envio. Atualize a lista para confirmar o resultado.";
export const ADMIN_USER_INVITE_SCHEMA_MISSING_ERROR =
  "A tabela de convites de utilizadores ainda não existe na base de dados. Aplique a migration admin_user_invitations.";

export type AdminInviteRole = "client" | "staff" | "admin";
export type AdminUserInvitation = {
  id: string;
  email: string;
  role: AdminInviteRole;
  status: "pending" | "accepted" | "revoked" | "expired";
  createdAt: string;
  expiresAt: string;
  invitedByProfileId: string | null;
  acceptedAt: string | null;
  acceptedByProfileId: string | null;
  revokedAt: string | null;
};

export type AdminUserInvitationDetails = {
  id: string;
  invitedEmail: string;
  role: AdminInviteRole;
  status: AdminUserInvitation["status"];
  expiresAt: string;
  acceptedByProfileId?: string | null;
};

/** The fields the admin page shows for an invitation to one organization. */
export type AdminOrganizationInvitation = {
  id: string;
  email: string;
  role: "admin" | "member";
  status: AdminUserInvitation["status"];
  createdAt: string;
  expiresAt: string;
  organizationId: string;
  organizationName: string;
};

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function normalizeRole(value: unknown): AdminInviteRole {
  if (value === "admin" || value === "client") return value;
  return "staff";
}

function normalizeStatus(value: unknown): AdminUserInvitation["status"] {
  return value === "accepted" || value === "revoked" || value === "expired" ? value : "pending";
}

function normalizeInvitation(raw: Record<string, unknown>): AdminUserInvitation {
  return {
    id: String(raw.id),
    email: typeof raw.invited_email === "string" ? normalizeEmail(raw.invited_email) : "",
    role: normalizeRole(raw.role_code),
    status: normalizeStatus(raw.status),
    createdAt: String(raw.created_at),
    expiresAt: String(raw.expires_at),
    invitedByProfileId: typeof raw.invited_by_profile_id === "string" ? raw.invited_by_profile_id : null,
    acceptedAt: typeof raw.accepted_at === "string" ? raw.accepted_at : null,
    acceptedByProfileId: typeof raw.accepted_by_profile_id === "string" ? raw.accepted_by_profile_id : null,
    revokedAt: typeof raw.revoked_at === "string" ? raw.revoked_at : null,
  };
}

function isMissingTableError(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

function isMissingSchemaError(error: { code?: string; message?: string } | null): boolean {
  const message = (error?.message ?? "").toLowerCase();
  return isMissingTableError(error)
    || (message.includes("admin_user_invitations")
      && (message.includes("does not exist") || message.includes("could not find the table")));
}

function throwInviteError(error: { code?: string; message?: string } | null): never {
  if (isMissingSchemaError(error)) throw new Error(ADMIN_USER_INVITE_SCHEMA_MISSING_ERROR);
  throw new Error(error?.message ?? "Erro ao aceder aos convites de utilizadores.");
}

function isInvitationExpired(expiresAt: string): boolean {
  const date = new Date(expiresAt);
  return Number.isNaN(date.getTime()) || date.getTime() < Date.now();
}

async function expirePendingAdminUserInvitations(
  supabase: SupabaseClient,
  email?: string,
): Promise<void> {
  let query = supabase.from("admin_user_invitations")
    .update({ status: "expired" })
    .eq("status", "pending")
    .lte("expires_at", new Date().toISOString());
  if (email) query = query.eq("invited_email", normalizeEmail(email));
  const { error } = await query;
  if (error) throwInviteError(error);
}

function isExistingAccountError(error: { message?: string } | null): boolean {
  const message = (error?.message ?? "").toLowerCase();
  return message.includes("already") || message.includes("exists") || message.includes("registered");
}

async function logAdminInvitationEvent(
  supabase: SupabaseClient,
  input: {
    actorProfileId: string | null;
    invitationId: string;
    eventType: string;
    summary: string;
    payload: Record<string, unknown>;
  },
): Promise<void> {
  const { error } = await supabase.rpc("log_app_activity_event", {
    p_domain: "admin",
    p_event_type: input.eventType,
    p_entity_table: "admin_user_invitations",
    p_entity_id: input.invitationId,
    p_summary: input.summary,
    p_payload: input.payload,
    p_actor_profile_id: input.actorProfileId,
  });
  if (error) console.error("Error logging admin invitation event:", error);
}

function throwIdentityError(error: { code?: string; message?: string }): never {
  const message = error.code === "42883" || error.code === "PGRST202"
    ? "IDENTITY_MIGRATION_REQUIRED: Aplique as migrations de identidade de Core e Admin antes de gerir convites."
    : error.message ?? "Não foi possível confirmar a identidade da conta.";
  throw Object.assign(new Error(message), { code: error.code });
}

async function assertIdentityReadiness(supabase: SupabaseClient): Promise<void> {
  const { error } = await supabase.rpc("assert_admin_auth_identity_v1");
  if (error) throwIdentityError(error);
}

type AuthIdentity = {
  userId: string;
  profileId: string | null;
  email: string;
  confirmed: boolean;
};

async function resolveAuthIdentity(supabase: SupabaseClient, email: string): Promise<AuthIdentity | null> {
  const normalizedEmail = normalizeEmail(email);
  const { data, error } = await supabase.rpc("resolve_auth_identity", { p_email: normalizedEmail });
  if (error) throwIdentityError(error);
  if (data === null) return null;
  if (!data || Array.isArray(data) || typeof data !== "object"
      || typeof data.userId !== "string" || !data.userId.trim()
      || typeof data.email !== "string" || normalizeEmail(data.email) !== normalizedEmail
      || typeof data.confirmed !== "boolean"
      || !(data.profileId === null || (typeof data.profileId === "string" && data.profileId.trim().length > 0))) {
    throw new Error("AUTH_IDENTITY_INVALID_RESPONSE");
  }
  return data as AuthIdentity;
}

async function findAuthUserIdByEmail(supabase: SupabaseClient, email: string): Promise<string | null> {
  return (await resolveAuthIdentity(supabase, email))?.userId ?? null;
}

async function ensureInvitationProfile(
  supabase: SupabaseClient,
  params: { userId: string; email: string; firstName: string; lastName: string },
): Promise<{ id: string }> {
  const { error: syncError } = await supabase.rpc("sync_profile_from_auth_identity", {
    p_user_id: params.userId,
    p_email: params.email,
    p_metadata: { first_name: params.firstName || null, last_name: params.lastName || null },
  });
  if (syncError) throwIdentityError(syncError);
  const { data, error } = await supabase.from("profiles").select("id")
    .eq("user_id", params.userId).maybeSingle<{ id: string }>();
  if (error) throw new Error(error.message);
  if (!data?.id) throw new Error("Não foi possível criar o perfil.");
  return data;
}

export async function listAdminUserInvitations(supabase: SupabaseClient): Promise<AdminUserInvitation[]> {
  await expirePendingAdminUserInvitations(supabase);
  const { data, error } = await supabase.from("admin_user_invitations")
    .select("id, invited_email, role_code, status, invited_by_profile_id, accepted_by_profile_id, accepted_at, revoked_at, expires_at, created_at")
    .order("created_at", { ascending: false }).limit(50);
  if (error) throwInviteError(error);
  return ((data ?? []) as Array<Record<string, unknown>>).map(normalizeInvitation);
}

/** Above this many rows nothing is returned, so callers never see a silently shortened list. */
export const ADMIN_ORGANIZATION_INVITATIONS_MAX = 5_000;
const ORGANIZATION_INVITATIONS_PAGE_SIZE = 1_000;
// 5 pages at PostgREST's default 1,000 row cap; a project with a lower cap gives up instead of looping.
const ORGANIZATION_INVITATIONS_MAX_QUERIES = 5;

type OrganizationInvitationRow = {
  id: string;
  organization_id: string;
  invited_email: string;
  role: string;
  status: string;
  expires_at: string;
  created_at: string;
  organizations: { name: string; created_at: string } | null;
};

function compareNewestFirst(left: string, right: string): number {
  // Date only keeps milliseconds; the text settles rows created within the same one.
  return Date.parse(right) - Date.parse(left) || (left < right ? 1 : left > right ? -1 : 0);
}

/**
 * Reads the invitations of every organization with one query per 1,000 rows.
 * Uses the service role, so callers must have checked for a global admin first.
 *
 * Returns null when the complete list cannot be returned: the Organizations
 * tables are not installed, or there are more than ADMIN_ORGANIZATION_INVITATIONS_MAX.
 */
export async function listAdminOrganizationInvitations(
  supabase: SupabaseClient,
): Promise<AdminOrganizationInvitation[] | null> {
  const rows: OrganizationInvitationRow[] = [];
  let complete = false;
  for (let page = 0; page < ORGANIZATION_INVITATIONS_MAX_QUERIES && !complete; page += 1) {
    let query = supabase.from("organization_invitations")
      .select(
        "id, organization_id, invited_email, role, status, expires_at, created_at, organizations(name, created_at)",
        { count: "exact" },
      );
    // Continue after the last row read, so rows added meanwhile cannot shift a page.
    const last = rows.at(-1);
    if (last) {
      query = query.or(`created_at.lt."${last.created_at}",and(created_at.eq."${last.created_at}",id.lt.${last.id})`);
    }
    const { data, error, count } = await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(ORGANIZATION_INVITATIONS_PAGE_SIZE)
      .overrideTypes<OrganizationInvitationRow[], { merge: false }>();
    if (error) {
      if (isMissingTableError(error)) return null;
      throw new Error(error.message);
    }
    if (count === null || rows.length + count > ADMIN_ORGANIZATION_INVITATIONS_MAX) return null;
    rows.push(...data);
    complete = data.length >= count;
    if (data.length === 0) break;
  }
  if (!complete) return null;

  // Newest organization first, then its newest invitation: the order the page
  // relies on to settle invitations created at the same moment.
  return rows
    .sort((left, right) =>
      compareNewestFirst(left.organizations?.created_at ?? "", right.organizations?.created_at ?? "")
      || (left.organization_id < right.organization_id ? -1 : left.organization_id > right.organization_id ? 1 : 0)
      || compareNewestFirst(left.created_at, right.created_at))
    .map((row) => {
      const status = normalizeStatus(row.status);
      return {
        id: row.id,
        email: normalizeEmail(row.invited_email),
        role: row.role === "admin" ? "admin" : "member",
        status: status === "pending" && isInvitationExpired(row.expires_at) ? "expired" : status,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        organizationId: row.organization_id,
        organizationName: row.organizations?.name ?? "",
      };
    });
}

export async function getAdminUserInvitationDetails(
  supabase: SupabaseClient,
  invitationId: string,
): Promise<AdminUserInvitationDetails | null> {
  const { data, error } = await supabase.from("admin_user_invitations")
    .select("id, invited_email, role_code, status, expires_at, accepted_by_profile_id")
    .eq("id", invitationId).maybeSingle<Record<string, unknown>>();
  if (error) throwInviteError(error);
  if (!data) return null;
  return {
    id: String(data.id),
    invitedEmail: typeof data.invited_email === "string" ? normalizeEmail(data.invited_email) : "",
    role: normalizeRole(data.role_code),
    status: normalizeStatus(data.status),
    expiresAt: String(data.expires_at),
    acceptedByProfileId: typeof data.accepted_by_profile_id === "string" ? data.accepted_by_profile_id : null,
  };
}

export async function createAdminUserInvitation(
  supabase: SupabaseClient,
  params: { email: string; role: AdminInviteRole; invitedByProfileId: string },
  options: { sendInviteEmail?: typeof sendAdminUserInviteEmail } = {},
): Promise<AdminUserInvitation> {
  const email = normalizeEmail(params.email);
  if (!email) throw new Error("EMAIL_REQUIRED");
  await assertIdentityReadiness(supabase);
  if (await findAuthUserIdByEmail(supabase, email)) throw new Error("ACCOUNT_ALREADY_EXISTS");
  await expirePendingAdminUserInvitations(supabase, email);
  const { data, error } = await supabase.from("admin_user_invitations").insert({
    invited_email: email,
    role_code: params.role,
    invited_by_profile_id: params.invitedByProfileId,
    expires_at: new Date(Date.now() + ADMIN_USER_INVITE_EXPIRY_DAYS * 86_400_000).toISOString(),
  }).select("id, invited_email, role_code, status, invited_by_profile_id, accepted_by_profile_id, accepted_at, revoked_at, expires_at, created_at")
    .single<Record<string, unknown>>();
  if (error) {
    if (error.code === "23505") throw new Error("PENDING_INVITATION_EXISTS");
    throwInviteError(error);
  }
  const invitation = normalizeInvitation(data);
  const delivered = await (options.sendInviteEmail ?? sendAdminUserInviteEmail)({
    invitationId: invitation.id,
    invitedEmail: invitation.email,
    role: invitation.role,
    expiresAt: invitation.expiresAt,
  });
  if (!delivered) {
    const { data: removed, error: cleanupError } = await supabase.from("admin_user_invitations").delete()
      .eq("id", invitation.id).eq("status", "pending").select("id");
    if (cleanupError) throw new Error(ADMIN_USER_INVITE_CLEANUP_FAILED_ERROR);
    if (!(removed ?? []).some((row) => row.id === invitation.id)) throw new Error(ADMIN_USER_INVITE_STATE_CHANGED_ERROR);
    throw new Error(ADMIN_USER_INVITE_EMAIL_DELIVERY_ERROR);
  }
  await logAdminInvitationEvent(supabase, {
    actorProfileId: params.invitedByProfileId,
    invitationId: invitation.id,
    eventType: "admin_user_invitation_created",
    summary: `Convite enviado para ${invitation.email}.`,
    payload: { email: invitation.email, role: invitation.role, status: invitation.status },
  });
  return invitation;
}

export async function revokeAdminUserInvitation(
  supabase: SupabaseClient,
  invitationId: string,
  options: { revokedByProfileId?: string | null } = {},
): Promise<void> {
  const { data, error } = await supabase.from("admin_user_invitations")
    .update({ status: "revoked", revoked_at: new Date().toISOString() })
    .eq("id", invitationId).eq("status", "pending").select("id");
  if (error) throwInviteError(error);
  if (!(data ?? []).some((row) => row.id === invitationId)) throw new Error("INVITATION_NOT_PENDING");
  await logAdminInvitationEvent(supabase, {
    actorProfileId: options.revokedByProfileId ?? null,
    invitationId,
    eventType: "admin_user_invitation_revoked",
    summary: "Convite de utilizador revogado.",
    payload: { status: "revoked" },
  });
}

export async function acceptAdminUserInvitation(
  supabase: SupabaseClient,
  params: { invitationId: string; profileId: string; userEmail: string },
): Promise<{ role: AdminInviteRole }> {
  await assertIdentityReadiness(supabase);
  const { data, error } = await supabase.rpc("accept_admin_user_invitation", {
    p_invitation_id: params.invitationId,
    p_profile_id: params.profileId,
    p_user_email: normalizeEmail(params.userEmail),
  });
  if (error) throwIdentityError(error);
  if (data?.status === "expired") throw new Error("Este convite expirou.");
  if (data?.status !== "accepted" || !["client", "staff", "admin"].includes(data.role)) {
    throw new Error("Não foi possível confirmar a aceitação do convite.");
  }
  return { role: data.role as AdminInviteRole };
}

export async function registerUserFromAdminInvitation(
  supabase: SupabaseClient,
  params: { invitationId: string; firstName: string; lastName: string; password: string },
): Promise<{ email: string; role: AdminInviteRole }> {
  await assertIdentityReadiness(supabase);
  const invitation = await getAdminUserInvitationDetails(supabase, params.invitationId);
  if (!invitation) throw new Error("INVITATION_NOT_FOUND");
  if (invitation.status !== "pending" && invitation.status !== "accepted") throw new Error("INVITATION_NOT_AVAILABLE");
  if (invitation.status === "accepted") {
    if (!invitation.acceptedByProfileId) throw new Error("INVITATION_NOT_AVAILABLE");
    const accepted = await acceptAdminUserInvitation(supabase, {
      invitationId: invitation.id,
      profileId: invitation.acceptedByProfileId,
      userEmail: invitation.invitedEmail,
    });
    return { email: invitation.invitedEmail, ...accepted };
  }
  if (invitation.status === "pending" && isInvitationExpired(invitation.expiresAt)) {
    const { error } = await supabase.from("admin_user_invitations")
      .update({ status: "expired" }).eq("id", invitation.id).eq("status", "pending");
    if (error) throwInviteError(error);
    await logAdminInvitationEvent(supabase, {
      actorProfileId: null,
      invitationId: invitation.id,
      eventType: "admin_user_invitation_expired",
      summary: `Convite expirado para ${invitation.invitedEmail}.`,
      payload: { email: invitation.invitedEmail, role: invitation.role, status: "expired" },
    });
    throw new Error("INVITATION_EXPIRED");
  }
  const firstName = params.firstName.trim();
  const lastName = params.lastName.trim();
  const { data, error } = await supabase.auth.admin.createUser({
    email: invitation.invitedEmail,
    password: params.password,
    email_confirm: true,
    user_metadata: { first_name: firstName || null, last_name: lastName || null },
  });
  let userId = data.user?.id ?? null;
  if (error) {
    if (!isExistingAccountError(error)) throw new Error(error.message);
    userId = await findAuthUserIdByEmail(supabase, invitation.invitedEmail);
    if (!userId) throw new Error("ACCOUNT_ALREADY_EXISTS");
  }
  if (!userId) throw new Error("Não foi possível criar utilizador.");
  // Keep the identity on failure: an RPC transport error may follow a committed
  // acceptance. Retrying resolves this same account and the transaction is idempotent.
  const profile = await ensureInvitationProfile(supabase, {
    userId,
    email: invitation.invitedEmail,
    firstName,
    lastName,
  });
  const accepted = await acceptAdminUserInvitation(supabase, {
    invitationId: invitation.id,
    profileId: profile.id,
    userEmail: invitation.invitedEmail,
  });
  return { email: invitation.invitedEmail, ...accepted };
}
