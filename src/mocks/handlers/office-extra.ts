import { http, HttpResponse } from "msw";
import type { CoOwner, SentInvitationItem } from "@/features/office/api/office-extra.api";
import type { NotificationListResponse } from "@/lib/api/contracts/work.schema";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockAuthContext } from "./auth";
import { getMockCustomerState } from "./customer";
import { getMockOfficeState, setMockOfficeState } from "./office";
import { getMockPropertyState } from "./property";
import { isMockWorkFeatureOn } from "./work-features";

type AccountNotification = NotificationListResponse["items"][number];

/** 아직 켜지 않은 사무소 기능의 모의 응답. 기본은 목록이 비어 있고 기능이 꺼진 서버다. */
export type OfficeExtraMockState = {
  notifications: AccountNotification[];
  /** 켜면 초대 응답에 접수 번호가 붙고 보낸 초대 목록에 쌓인다. 끄면 목록과 취소가 없는 서버처럼 404로 답한다. */
  invitationsEnabled: boolean;
  invitations: SentInvitationItem[];
  coOwners: { enabled: boolean; myPermissions: string[]; items: CoOwner[] };
  /** 해제한 공동 대표의 마지막 버전. 다시 지정하면 이어서 센다. */
  removedCoOwnerVersions: Record<number, number>;
  /** undefined면 업무 연락처를 따로 정할 수 없는 서버다. */
  businessContactPhone: string | null | undefined;
  /** 메일 링크 상태. 토큰이나 보낸 쪽 티켓별로 정한다. */
  emailLinkStates: Record<string, string>;
};

const REQUESTED_AT = "2026-11-10T09:00:00+09:00";
const EXPIRES_AT = "2026-11-17T09:00:00+09:00";

function initialState(): OfficeExtraMockState {
  return {
    notifications: [],
    invitationsEnabled: false,
    invitations: [],
    coOwners: { enabled: false, myPermissions: [], items: [] },
    removedCoOwnerVersions: {},
    businessContactPhone: undefined,
    emailLinkStates: {},
  };
}

let state = initialState();

export function resetMockOfficeExtraState(): void {
  state = initialState();
}

export function getMockOfficeExtraState(): OfficeExtraMockState {
  return state;
}

export function setMockOfficeExtra(partial: Partial<OfficeExtraMockState>): void {
  state = { ...state, ...partial };
}

export function buildMockAccountNotification(
  partial: Partial<AccountNotification> = {},
): AccountNotification {
  return {
    notificationId: 8101,
    type: "MEMBERSHIP_RESULT",
    message: "사무소 참여 요청이 거절되었습니다.",
    read: false,
    targetType: "NONE",
    targetId: null,
    createdAt: REQUESTED_AT,
    ...partial,
  };
}

export function buildMockInvitation(partial: Partial<SentInvitationItem> = {}): SentInvitationItem {
  return {
    invitationId: 31,
    email: "staff@example.com",
    role: "AGENT",
    status: "SENT",
    requestedAt: REQUESTED_AT,
    expiresAt: EXPIRES_AT,
    ...partial,
  };
}

function officeBody() {
  const { office } = getMockOfficeState();
  if (state.businessContactPhone === undefined) return office;
  const business = state.businessContactPhone;
  const isDeputy = getMockAuthContext()?.role === "DEPUTY";
  const representative = office.representativePhone;
  return {
    ...office,
    businessContactPhone: business,
    customerContactPhone: business ?? (isDeputy ? null : representative),
    customerContactSource: business ? "BUSINESS" : representative ? "REPRESENTATIVE" : "NONE",
  };
}

function canManageCoOwners(): boolean {
  return getMockAuthContext()?.role === "OWNER";
}

function coOwnerDenied() {
  if (!state.coOwners.enabled) {
    return errorResponse(403, "FEATURE_NOT_OPEN", "아직 열리지 않은 기능입니다.");
  }
  return canManageCoOwners() ? null : mockErrors.forbidden();
}

function replaceCoOwner(next: CoOwner) {
  const others = state.coOwners.items.filter((item) => item.membershipId !== next.membershipId);
  state.coOwners = { ...state.coOwners, items: [...others, next] };
  return HttpResponse.json(next);
}

function link(type: string, label: string, count: number) {
  return count > 0 ? [{ type, label, count: Math.min(count, 100), more: count > 100 }] : [];
}

function effectBody(
  effect: "DELETE" | "ARCHIVE" | "BLOCKED" | "ALREADY_ARCHIVED",
  version: number,
  blockedBy: ReturnType<typeof link>,
  links: ReturnType<typeof link>,
) {
  const message = {
    DELETE: "영구 삭제됩니다. 삭제한 뒤에는 되돌릴 수 없습니다.",
    ARCHIVE: "연결된 기록이 있어 보관됩니다. 보관함에서 되돌릴 수 있습니다.",
    BLOCKED: "먼저 정리해야 할 기록이 있어 지금은 보관할 수 없습니다.",
    ALREADY_ARCHIVED: "이미 보관된 자료입니다.",
  }[effect];
  return HttpResponse.json({
    effect,
    version,
    restorable: effect !== "DELETE",
    message,
    blockedBy,
    links,
  });
}

/** 기존 사무소 처리기보다 먼저 등록한다. 기능이 꺼져 있으면 아무것도 돌려주지 않아 기존 처리기가 답한다. */
export const officeExtraHandlers = [
  http.get("/api/me/notifications", ({ request }) => {
    const params = new URL(request.url).searchParams;
    const page = Number(params.get("page") ?? 0);
    const size = Number(params.get("size") ?? 25);
    if (![25, 50, 100].includes(size)) {
      return mockErrors.validation([
        { field: "size", message: "size는 25, 50, 100 중 하나입니다." },
      ]);
    }
    const rows = state.notifications.filter(
      (item) => params.get("unreadOnly") !== "true" || !item.read,
    );
    return HttpResponse.json({
      items: rows.slice(page * size, (page + 1) * size),
      page,
      size,
      totalElements: rows.length,
      totalPages: Math.ceil(rows.length / size),
    });
  }),

  http.post("/api/me/notifications/:notificationId/read", ({ params }) => {
    const id = Number(params.notificationId);
    if (!state.notifications.some((item) => item.notificationId === id)) {
      return mockErrors.notFound();
    }
    state.notifications = state.notifications.map((item) =>
      item.notificationId === id ? { ...item, read: true } : item,
    );
    return new HttpResponse(null, { status: 204 });
  }),

  http.get("/api/offices/current", () =>
    state.businessContactPhone === undefined ? undefined : HttpResponse.json(officeBody()),
  ),

  http.patch("/api/offices/current", async ({ request }) => {
    if (state.businessContactPhone === undefined) return undefined;
    const body = (await request.clone().json()) as { businessContactPhone?: string | null };
    if (!("businessContactPhone" in body)) return undefined;
    if (getMockAuthContext()?.role !== "OWNER") return mockErrors.forbidden();
    const { office } = getMockOfficeState();
    if (request.headers.get("If-Match") !== String(office.version)) {
      return mockErrors.versionConflict(office.version);
    }
    state.businessContactPhone = body.businessContactPhone ?? null;
    setMockOfficeState({ office: { ...office, version: office.version + 1 } });
    return HttpResponse.json(officeBody());
  }),

  http.get("/api/offices/current/invitations", ({ request }) => {
    if (!state.invitationsEnabled) return mockErrors.notFound();
    const params = new URL(request.url).searchParams;
    const size = Number(params.get("size") ?? 20);
    const before = Number(params.get("before") ?? Number.MAX_SAFE_INTEGER);
    const rows = state.invitations
      .filter((item) => item.invitationId < before)
      .sort((a, b) => b.invitationId - a.invitationId);
    const items = rows.slice(0, size);
    return HttpResponse.json({
      items,
      nextBefore: rows.length > size ? String(items.at(-1)?.invitationId) : null,
    });
  }),

  http.post("/api/offices/current/invitations/:invitationId/cancel", ({ params }) => {
    if (!state.invitationsEnabled) return mockErrors.notFound();
    const found = state.invitations.find(
      (item) => String(item.invitationId) === params.invitationId,
    );
    if (!found) return mockErrors.notFound();
    if (found.status !== "SENT" && found.status !== "CANCELLED") {
      return errorResponse(409, "INVALID_TRANSITION", "취소할 수 없는 초대입니다.");
    }
    const next = { ...found, status: "CANCELLED" };
    state.invitations = state.invitations.map((item) => (item === found ? next : item));
    return HttpResponse.json(next);
  }),

  http.post("/api/offices/current/memberships/invite", async ({ request }) => {
    if (!state.invitationsEnabled) return undefined;
    const body = (await request.clone().json()) as { email: string; role?: string };
    const found = state.invitations.find((item) => item.email === body.email);
    const next = buildMockInvitation({
      invitationId:
        found?.invitationId ?? Math.max(30, ...state.invitations.map((i) => i.invitationId)) + 1,
      email: body.email,
      role: body.role ?? "AGENT",
    });
    state.invitations = [...state.invitations.filter((item) => item !== found), next];
    return HttpResponse.json(
      {
        membershipId: 0,
        status: "PENDING",
        role: next.role,
        officeId: 12,
        createdAt: REQUESTED_AT,
        updatedAt: REQUESTED_AT,
        version: 1,
        expiresAt: next.expiresAt,
        invitationId: next.invitationId,
      },
      { status: 201 },
    );
  }),

  http.get("/api/offices/current/co-owners", () =>
    HttpResponse.json({
      enabled: state.coOwners.enabled,
      canManage: state.coOwners.enabled && canManageCoOwners(),
      myPermissions: state.coOwners.enabled ? state.coOwners.myPermissions : [],
      items: state.coOwners.enabled ? state.coOwners.items : [],
    }),
  ),

  http.put("/api/offices/current/co-owners/:membershipId", async ({ request, params }) => {
    const denied = coOwnerDenied();
    if (denied) return denied;
    const membershipId = Number(params.membershipId);
    const { permissions } = (await request.json()) as { permissions?: string[] };
    const member = getMockOfficeState().members.find((item) => item.membershipId === membershipId);
    if (!member) return mockErrors.notFound();
    if (!permissions?.length || member.role !== "AGENT") {
      return mockErrors.validation([{ field: "permissions", message: "권한을 선택해 주세요." }]);
    }
    const found = state.coOwners.items.find((item) => item.membershipId === membershipId);
    const sentVersion = request.headers.get("If-Match");
    if (found && sentVersion === null) {
      return mockErrors.validation([{ field: "If-Match", message: "REQUIRED" }]);
    }
    if (sentVersion !== null && sentVersion !== String(found?.version)) {
      return mockErrors.versionConflict(found?.version);
    }
    return replaceCoOwner({
      membershipId,
      displayName: member.displayName,
      status: found?.status ?? "ACTIVE",
      permissions,
      suspendedAt: found?.suspendedAt ?? null,
      version: (found?.version ?? state.removedCoOwnerVersions[membershipId] ?? 0) + 1,
    });
  }),

  http.post("/api/offices/current/co-owners/:membershipId/:action", ({ request, params }) => {
    const denied = coOwnerDenied();
    if (denied) return denied;
    const found = state.coOwners.items.find(
      (item) => String(item.membershipId) === params.membershipId,
    );
    if (!found) return mockErrors.notFound();
    const isSuspend = params.action === "suspend";
    const sentVersion = request.headers.get("If-Match");
    if (!isSuspend && sentVersion === null) {
      return mockErrors.validation([{ field: "If-Match", message: "REQUIRED" }]);
    }
    if (!isSuspend && sentVersion !== String(found.version)) {
      return mockErrors.versionConflict(found.version);
    }
    return replaceCoOwner({
      ...found,
      status: isSuspend ? "SUSPENDED" : "ACTIVE",
      suspendedAt: isSuspend ? REQUESTED_AT : null,
      version: found.version + 1,
    });
  }),

  http.delete("/api/offices/current/co-owners/:membershipId", ({ params }) => {
    const denied = coOwnerDenied();
    if (denied) return denied;
    const removed = state.coOwners.items.find(
      (item) => String(item.membershipId) === params.membershipId,
    );
    if (removed) {
      state.removedCoOwnerVersions = {
        ...state.removedCoOwnerVersions,
        [removed.membershipId]: removed.version,
      };
    }
    state.coOwners = {
      ...state.coOwners,
      items: state.coOwners.items.filter(
        (item) => String(item.membershipId) !== params.membershipId,
      ),
    };
    return new HttpResponse(null, { status: 204 });
  }),

  http.get("/api/deletion-effects/properties/:propertyId", ({ params }) => {
    const property = getMockPropertyState().properties.find(
      (item) => String(item.propertyId) === params.propertyId,
    );
    if (!isMockWorkFeatureOn("deletionEffects") || !property) return mockErrors.notFound();
    const signed = property.contracts.filter((item) => item.contractStatus === "SIGNED").length;
    const blockedBy = [
      ...link("COORDINATION", "진행 중인 방문 조율", property.activeCoordinations.length),
      ...link("CONTRACT", "진행 중인 계약", signed),
    ];
    const links = [
      ...link("VISIT", "방문 기록", property.visits.length),
      ...link("CONTRACT", "계약", property.contracts.length - signed),
    ];
    if (property.deletedAt) return effectBody("ALREADY_ARCHIVED", property.version, [], links);
    if (blockedBy.length > 0) return effectBody("BLOCKED", property.version, blockedBy, links);
    const isDeletion = property.registrationStage === "DRAFT" && links.length === 0;
    return effectBody(isDeletion ? "DELETE" : "ARCHIVE", property.version, [], links);
  }),

  http.get("/api/deletion-effects/customers/:customerId", ({ params }) => {
    const customer = getMockCustomerState().customers.find(
      (item) => String(item.customerId) === params.customerId,
    );
    if (!isMockWorkFeatureOn("deletionEffects") || !customer) return mockErrors.notFound();
    if (customer.deletedAt) return effectBody("ALREADY_ARCHIVED", customer.version, [], []);
    return customer.deletable
      ? effectBody("DELETE", customer.version, [], [])
      : effectBody("ARCHIVE", customer.version, [], link("CONSULTATION", "상담 기록", 101));
  }),

  http.post("/api/auth/email-verification/status", async ({ request }) => {
    const body = (await request.json()) as { statusTicket?: string; token?: string };
    const found = state.emailLinkStates[body.statusTicket ?? body.token ?? ""];
    return found
      ? HttpResponse.json({ state: found, expiresAt: EXPIRES_AT })
      : errorResponse(422, "TOKEN_INVALID", "인증 정보가 올바르지 않습니다.");
  }),
];
