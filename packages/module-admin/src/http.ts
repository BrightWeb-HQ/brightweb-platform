import {
  ADMIN_USERS_DEFAULT_PAGE_SIZE,
  ADMIN_USERS_MAX_PAGE_SIZE,
  type AdminManagedRole,
} from "./users-data";
import { ADMIN_USER_INVITE_CLEANUP_FAILED_ERROR, ADMIN_USER_INVITE_STATE_CHANGED_ERROR } from "./invitations";
import type { applyAdminRoleChanges } from "./roles";
import type { listAdminUsers } from "./users-data";
import type {
  AdminInviteRole,
  createAdminUserInvitation,
  listAdminOrganizationInvitations,
  listAdminUserInvitations,
  revokeAdminUserInvitation,
} from "./invitations";
import { ADMIN_INVITATIONS_INCLUDE_HEADER, ADMIN_INVITATIONS_INCLUDE_ORGANIZATIONS } from "./invitations-include";
import {
  MAX_BULK_OPERATION_IDS,
  publicError,
  sanitizePublicError,
  validateBoundedUuidBatch,
} from "@brightweblabs/infra/robustness";
import { appendServerTiming, elapsedMs, requestStartedAt } from "@brightweblabs/infra/request-observability";

export function json(body: unknown, init?: ResponseInit) {
  const payload = JSON.stringify(body);
  const headers = new Headers(init?.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("content-length", String(new TextEncoder().encode(payload).byteLength));
  return new Response(payload, {
    ...init,
    headers,
  });
}

function parsePositiveInteger(value: string | null, fallback: number) {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function normalizeRoleFilter(value: string | null): AdminManagedRole | null {
  if (value === "client" || value === "staff" || value === "admin") {
    return value;
  }

  return null;
}

export function parseAdminUsersListRequest(request: Request | URL | string) {
  const url = request instanceof URL ? request : new URL(typeof request === "string" ? request : request.url);

  return {
    page: parsePositiveInteger(url.searchParams.get("page"), 1),
    pageSize: Math.min(
      parsePositiveInteger(url.searchParams.get("pageSize"), ADMIN_USERS_DEFAULT_PAGE_SIZE),
      ADMIN_USERS_MAX_PAGE_SIZE,
    ),
    search: url.searchParams.get("search")?.trim() ?? "",
    roleFilter: normalizeRoleFilter(url.searchParams.get("role")),
  };
}

export function parseAdminRoleChangePayload(payload: unknown) {
  const profileIds = Array.isArray((payload as { profileIds?: unknown })?.profileIds)
    ? (payload as { profileIds: unknown[] }).profileIds.filter(
        (value): value is string => typeof value === "string" && value.trim().length > 0,
      )
    : [];
  const newRole = normalizeRoleFilter((payload as { newRole?: string | null })?.newRole ?? null);
  const reason = typeof (payload as { reason?: unknown })?.reason === "string"
    ? (payload as { reason: string }).reason.trim()
    : "";

  return {
    profileIds,
    newRole,
    reason,
  };
}

type ServerRoleAccess =
  | {
    ok: true;
    profileId?: string;
    supabase: unknown;
  }
  | {
    ok: false;
    status: number;
    error: string;
  };

type AdminHttpDependencies = {
  getAccess: () => Promise<ServerRoleAccess>;
  listUsers: typeof listAdminUsers;
  applyRoleChanges: typeof applyAdminRoleChanges;
};

export function createAdminUsersGetHandler(dependencies: AdminHttpDependencies) {
  return async function handleAdminUsersGetRequest(request: Request): Promise<Response> {
    const startedAt = requestStartedAt();
    const access = await dependencies.getAccess();
    if (!access.ok) {
      return appendServerTiming(json(publicError("ACCESS_DENIED", access.error), { status: access.status }), [
        { name: "app", durationMs: elapsedMs(startedAt) },
      ]);
    }

    const { page, pageSize, search, roleFilter } = parseAdminUsersListRequest(request);

    try {
      const queryStartedAt = requestStartedAt();
      const result = await dependencies.listUsers({
        supabase: access.supabase as never,
        search,
        roleFilter,
        page,
        pageSize,
      });

      return appendServerTiming(json(result), [
        { name: "db", durationMs: elapsedMs(queryStartedAt) },
        { name: "app", durationMs: elapsedMs(startedAt) },
      ]);
    } catch (error) {
      return appendServerTiming(json(
        sanitizePublicError(error, {}, "Não foi possível carregar utilizadores admin.", "admin.users.list"),
        { status: 500 },
      ), [{ name: "app", durationMs: elapsedMs(startedAt) }]);
    }
  };
}

export function createAdminUsersRoleChangeHandler(dependencies: AdminHttpDependencies) {
  return async function handleAdminUsersRoleChangeRequest(request: Request): Promise<Response> {
    const access = await dependencies.getAccess();
    if (!access.ok) {
      return json(publicError("ACCESS_DENIED", access.error), { status: access.status });
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return json(publicError("INVALID_PAYLOAD", "Pedido inválido."), { status: 400 });
    }

    const { newRole, reason } = parseAdminRoleChangePayload(payload);

    const batch = validateBoundedUuidBatch(
      typeof payload === "object" && payload !== null && !Array.isArray(payload)
        ? (payload as { profileIds?: unknown }).profileIds
        : undefined,
    );
    if (!batch.ok) {
      const message = batch.code === "BATCH_TOO_LARGE"
        ? `É permitido um máximo de ${MAX_BULK_OPERATION_IDS} utilizadores por pedido.`
        : batch.code === "INVALID_UUID"
          ? "Todos os identificadores de utilizador têm de ser UUID válidos."
          : "É necessário indicar pelo menos um utilizador.";
      return json(publicError(batch.code, message), { status: 400 });
    }

    if (!newRole) {
      return json(publicError("INVALID_ROLE", "Função inválida."), { status: 400 });
    }

    if (!reason) {
      return json(publicError("REASON_REQUIRED", "O motivo é obrigatório."), { status: 400 });
    }

    try {
      const result = await dependencies.applyRoleChanges({
        supabase: access.supabase as never,
        profileIds: batch.ids,
        newRole,
        reason,
        ...(access.profileId ? { actorProfileId: access.profileId } : {}),
      });

      return json(result);
    } catch (error) {
      return json(
        sanitizePublicError(error, {}, "Não foi possível atualizar funções.", "admin.roles.change"),
        { status: 500 },
      );
    }
  };
}

type AdminInvitationAccess =
  | { ok: true; profileId: string }
  | { ok: false; status: number; error: string };

type AdminInvitationHttpDependencies = {
  getAccess(): Promise<AdminInvitationAccess>;
  getServiceClient(): unknown;
  listInvitations: typeof listAdminUserInvitations;
  createInvitation: typeof createAdminUserInvitation;
  revokeInvitation: typeof revokeAdminUserInvitation;
  /** Optional: without it, or when it returns null, `organizationInvitations` is left out of the response. */
  listOrganizationInvitations?: typeof listAdminOrganizationInvitations;
  /** Optional: request headers for app routes that call `GET()` without passing the request. */
  getRequestHeaders?(): Promise<Pick<Headers, "get">>;
};

function adminInvitationError(error: unknown): Response {
  const message = error instanceof Error ? error.message : "";
  const statuses: Record<string, number> = {
    [ADMIN_USER_INVITE_CLEANUP_FAILED_ERROR]: 502,
    [ADMIN_USER_INVITE_STATE_CHANGED_ERROR]: 409,
    INVITATION_NOT_PENDING: 409,
    EMAIL_REQUIRED: 400,
    ACCOUNT_ALREADY_EXISTS: 409,
    PENDING_INVITATION_EXISTS: 409,
    "Não foi possível enviar o email de convite. O convite não foi guardado. Verifique a configuração do Resend.": 502,
    "A tabela de convites de utilizadores ainda não existe na base de dados. Aplique a migration admin_user_invitations.": 503,
  };
  const errors: Record<string, { code: string; message: string }> = {
    [ADMIN_USER_INVITE_STATE_CHANGED_ERROR]: { code: "INVITATION_STATE_CHANGED", message: ADMIN_USER_INVITE_STATE_CHANGED_ERROR },
    INVITATION_NOT_PENDING: { code: "INVITATION_NOT_PENDING", message: "Convite pendente não encontrado. Atualize a lista." },
    [ADMIN_USER_INVITE_CLEANUP_FAILED_ERROR]: { code: "INVITATION_CLEANUP_FAILED", message: ADMIN_USER_INVITE_CLEANUP_FAILED_ERROR },
    EMAIL_REQUIRED: { code: "EMAIL_REQUIRED", message: "E-mail obrigatório." },
    ACCOUNT_ALREADY_EXISTS: {
      code: "ACCOUNT_ALREADY_EXISTS",
      message: "Já existe uma conta com este e-mail. Atualize a função na lista de utilizadores.",
    },
    PENDING_INVITATION_EXISTS: {
      code: "PENDING_INVITATION_EXISTS",
      message: "Já existe um convite pendente para este e-mail.",
    },
    "Não foi possível enviar o email de convite. O convite não foi guardado. Verifique a configuração do Resend.": {
      code: "INVITATION_DELIVERY_FAILED",
      message: "Não foi possível enviar o convite.",
    },
    "A tabela de convites de utilizadores ainda não existe na base de dados. Aplique a migration admin_user_invitations.": {
      code: "INVITATION_SERVICE_UNAVAILABLE",
      message: "O serviço de convites está temporariamente indisponível.",
    },
  };
  const envelope = errors[message]
    ? { error: errors[message] }
    : sanitizePublicError(error, {}, "Não foi possível gerir o convite.", "admin.invitations");
  return json(envelope, {
    status: statuses[message] ?? 500,
  });
}

export function createAdminUserInvitationsHandler(dependencies: AdminInvitationHttpDependencies) {
  const readOrganizationInvitations = async (request?: Request) => {
    if (!dependencies.listOrganizationInvitations) return null;
    try {
      const headers = request?.headers ?? await dependencies.getRequestHeaders?.();
      if (headers?.get(ADMIN_INVITATIONS_INCLUDE_HEADER) !== ADMIN_INVITATIONS_INCLUDE_ORGANIZATIONS) return null;
      return await dependencies.listOrganizationInvitations(dependencies.getServiceClient() as never);
    } catch (error) {
      // The client reads each organization separately when the field is missing.
      console.error("[admin.invitations.organizations]", error instanceof Error ? error.message : error);
      return null;
    }
  };

  return {
    GET: async (request?: Request): Promise<Response> => {
      const access = await dependencies.getAccess();
      if (!access.ok) return json(publicError("ACCESS_DENIED", access.error), { status: access.status });
      try {
        const [invitations, organizationInvitations] = await Promise.all([
          dependencies.listInvitations(dependencies.getServiceClient() as never),
          readOrganizationInvitations(request),
        ]);
        return json(organizationInvitations ? { data: invitations, organizationInvitations } : { data: invitations });
      } catch (error) {
        return adminInvitationError(error);
      }
    },
    POST: async (request: Request): Promise<Response> => {
      const access = await dependencies.getAccess();
      if (!access.ok) return json(publicError("ACCESS_DENIED", access.error), { status: access.status });
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return json(publicError("INVALID_PAYLOAD", "Payload inválido."), { status: 400 });
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json(publicError("INVALID_PAYLOAD", "Payload inválido."), { status: 400 });
      }
      const record = body as Record<string, unknown>;
      const email = typeof record.email === "string" ? record.email.trim() : "";
      const role: AdminInviteRole | null =
        record.role === "client" || record.role === "staff" || record.role === "admin" ? record.role : null;
      if (!email || !role) {
        return json(publicError("INVITATION_FIELDS_REQUIRED", "E-mail e função são obrigatórios."), { status: 400 });
      }
      try {
        const invitation = await dependencies.createInvitation(dependencies.getServiceClient() as never, {
          email,
          role,
          invitedByProfileId: access.profileId,
        });
        return json({ data: invitation }, { status: 201 });
      } catch (error) {
        return adminInvitationError(error);
      }
    },
  };
}

export function createAdminUserInvitationDeleteHandler(dependencies: AdminInvitationHttpDependencies) {
  return async function handleAdminUserInvitationDeleteRequest(
    _request: Request,
    context: { params: Promise<{ invitationId: string }> },
  ): Promise<Response> {
    const access = await dependencies.getAccess();
    if (!access.ok) return json(publicError("ACCESS_DENIED", access.error), { status: access.status });
    const { invitationId } = await context.params;
    try {
      await dependencies.revokeInvitation(dependencies.getServiceClient() as never, invitationId, {
        revokedByProfileId: access.profileId,
      });
      return json({ data: { id: invitationId } });
    } catch (error) {
      return adminInvitationError(error);
    }
  };
}
