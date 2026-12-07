import { http, HttpResponse } from "msw";
import type { RequestHandler } from "msw";
import { OPS_ROLES, REPRESENTATIVE_ROLE } from "@/features/ops/model/roles";
import { validateOperatorDisplayName } from "@/features/ops/operators/operator-model";
import { errorResponse, mockErrors } from "../error-responses";
import { isMockRepresentative } from "./ops-representative";
import {
  getMockOperator,
  requireMockOps,
  requireMockStepUp,
  updateMockOperatorName,
} from "./ops-session";

type MockOperatorRow = {
  operatorId: number;
  name: string;
  status: "ACTIVE" | "DISABLED";
  roles: string[];
  createdAt: string;
  sessions: number;
  approvals: number;
};

type MockInvitation = {
  invitationId: number;
  inviteeName: string;
  inviteeEmail: string;
  roles: string[];
  status: "PENDING" | "ACCEPTED" | "EXPIRED" | "CANCELLED";
  expiresAt: string;
  invitedByOperatorId: number;
  invitedByName: string;
  acceptedOperatorId: number | null;
  acceptedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  version: number;
};

type MockAudit = {
  auditId: number;
  operatorAccountId: number;
  operatorName: string;
  actionType: string;
  targetType: string | null;
  targetId: number | null;
  detail: string | null;
  createdAt: string;
};

export const MOCK_AUDIT_ACTIONS = [
  "RAW_ACCESS_REQUESTED",
  "RAW_ACCESS_APPROVED",
  "RAW_ACCESS_REJECTED",
  "RAW_ACCESS_EXECUTED",
  "RAW_ACCESS_DOWNLOADED",
  "RAW_ACCESS_REVOKED",
  "OPERATOR_ROLE_GRANTED",
  "OPERATOR_ROLE_REVOKED",
  "OPERATOR_DISABLED",
  "OPERATOR_DISPLAY_NAME_CHANGED",
  "OPERATOR_ENABLED",
  "OPERATOR_INVITATION_CREATED",
  "OPERATOR_INVITATION_CANCELLED",
];

const HOUR = 3_600_000;

function ago(hours: number): string {
  return new Date(Date.now() - hours * HOUR).toISOString();
}

function seedOperators(): MockOperatorRow[] {
  return [
    {
      operatorId: 1,
      name: "운영 김사이",
      status: "ACTIVE",
      roles: [...OPS_ROLES],
      createdAt: ago(900),
      sessions: 1,
      approvals: 0,
    },
    {
      operatorId: 2,
      name: "박지원",
      status: "ACTIVE",
      roles: ["PRIVACY"],
      createdAt: ago(800),
      sessions: 2,
      approvals: 3,
    },
    {
      operatorId: 3,
      name: "최보안",
      status: "ACTIVE",
      roles: ["SECURITY_ADMIN"],
      createdAt: ago(700),
      sessions: 0,
      approvals: 0,
    },
    {
      operatorId: 4,
      name: "이퇴사",
      status: "DISABLED",
      roles: ["OPS"],
      createdAt: ago(600),
      sessions: 0,
      approvals: 0,
    },
  ];
}

function invitation(id: number, patch: Partial<MockInvitation>): MockInvitation {
  return {
    invitationId: id,
    inviteeName: "이신규",
    inviteeEmail: `new${id}@sairo.example`,
    roles: ["REVIEW"],
    status: "PENDING",
    expiresAt: new Date(Date.now() + 60 * HOUR).toISOString(),
    invitedByOperatorId: 1,
    invitedByName: "운영 김사이",
    acceptedOperatorId: null,
    acceptedAt: null,
    cancelledAt: null,
    createdAt: ago(12),
    version: 1,
    ...patch,
  };
}

function seedInvitations(): MockInvitation[] {
  return [
    invitation(1, {}),
    invitation(2, {
      inviteeName: "정수락",
      status: "ACCEPTED",
      acceptedOperatorId: 9,
      acceptedAt: ago(5),
      version: 2,
    }),
    invitation(3, {
      inviteeName: "한만료",
      status: "PENDING",
      expiresAt: ago(3),
      createdAt: ago(80),
    }),
    invitation(4, { inviteeName: "오취소", status: "CANCELLED", cancelledAt: ago(4), version: 2 }),
  ];
}

function seedAudit(): MockAudit[] {
  const row = (
    id: number,
    hours: number,
    actor: number,
    name: string,
    action: string,
    targetType: string | null,
    targetId: number | null,
    detail: string | null,
  ): MockAudit => ({
    auditId: id,
    operatorAccountId: actor,
    operatorName: name,
    actionType: action,
    targetType,
    targetId,
    detail,
    createdAt: ago(hours),
  });
  return [
    row(1, 1, 1, "운영 김사이", "RAW_ACCESS_REQUESTED", "OFFICE", 42, "요청 2"),
    row(2, 2, 2, "박지원", "RAW_ACCESS_APPROVED", "OFFICE", 42, "요청 3"),
    row(3, 3, 1, "운영 김사이", "RAW_ACCESS_EXECUTED", "OFFICE", 42, "요청 3"),
    row(4, 4, 2, "박지원", "RAW_ACCESS_REJECTED", "MEMBER", 7, "요청 11"),
    row(5, 5, 1, "운영 김사이", "RAW_ACCESS_DOWNLOADED", "OFFICE", 42, "요청 7"),
    row(6, 30, 3, "최보안", "RAW_ACCESS_REVOKED", "OFFICE", 42, "요청 9"),
    row(7, 40, 3, "최보안", "OPERATOR_ROLE_GRANTED", null, null, "운영자 2"),
    row(8, 50, 3, "최보안", "OPERATOR_INVITATION_CREATED", null, null, null),
  ];
}

const state = {
  operators: seedOperators(),
  invitations: seedInvitations(),
  audit: seedAudit(),
  nextInvitationId: 10,
};

export function resetMockOperators(): void {
  state.operators = seedOperators();
  state.invitations = seedInvitations();
  state.audit = seedAudit();
  state.nextInvitationId = 10;
}

/** 시험·시연에서 운영자 목록의 대표 권한을 켜거나 끈다. 최초 대표 지정은 실제로는 마이그레이터 DB 함수로만 한다. */
export function setMockOperatorRepresentative(operatorId: number, representative: boolean): void {
  const row = state.operators.find((item) => item.operatorId === operatorId);
  if (!row) return;
  const ordinary = row.roles.filter((role) => role !== REPRESENTATIVE_ROLE);
  row.roles = representative ? [...ordinary, REPRESENTATIVE_ROLE] : ordinary;
}

function pageOf<T>(items: T[], url: URL) {
  const page = Number(url.searchParams.get("page") ?? 0);
  const size = Number(url.searchParams.get("size") ?? 25);
  return {
    items: items.slice(page * size, page * size + size),
    page,
    size,
    totalElements: items.length,
  };
}

function publicOperator(row: MockOperatorRow) {
  return {
    operatorId: row.operatorId,
    name: row.name,
    status: row.status,
    roles: row.roles,
    createdAt: row.createdAt,
  };
}

function activeAdmins(excludeId?: number): MockOperatorRow[] {
  return state.operators.filter(
    (row) =>
      row.status === "ACTIVE" &&
      row.roles.includes("SECURITY_ADMIN") &&
      row.operatorId !== excludeId,
  );
}

function activeRepresentatives(excludeId?: number): MockOperatorRow[] {
  return state.operators.filter(
    (row) =>
      row.status === "ACTIVE" &&
      row.roles.includes(REPRESENTATIVE_ROLE) &&
      row.operatorId !== excludeId,
  );
}

/** 지정·회수 뒤 대상의 세션은 모두 끝난다. 모의 서버는 열려 있던 세션 수를 돌려주고 0으로 만든다. */
function representativeResult(row: MockOperatorRow) {
  const terminatedSessionCount = row.sessions;
  row.sessions = 0;
  return {
    operatorId: row.operatorId,
    representative: row.roles.includes(REPRESENTATIVE_ROLE),
    roles: row.roles,
    terminatedSessionCount,
    activeRepresentativeCount: activeRepresentatives().length,
  };
}

function findOperator(id: string): MockOperatorRow | undefined {
  return state.operators.find((row) => String(row.operatorId) === id);
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === "object" && body !== null ? Object.fromEntries(Object.entries(body)) : {};
}

function effectiveInvitationStatus(row: MockInvitation): MockInvitation["status"] {
  return row.status === "PENDING" && Date.parse(row.expiresAt) <= Date.now()
    ? "EXPIRED"
    : row.status;
}

const ADMIN = ["SECURITY_ADMIN"] as const;

export const opsOperatorHandlers: RequestHandler[] = [
  http.get("/api/ops/operators", ({ request }) => {
    const rejected = requireMockOps(ADMIN);
    if (rejected) return rejected;
    return HttpResponse.json(pageOf(state.operators.map(publicOperator), new URL(request.url)));
  }),

  http.get("/api/ops/operators/options", () => {
    const rejected = requireMockOps();
    if (rejected) return rejected;
    const items = state.operators
      .filter((row) => row.status === "ACTIVE")
      .map((row) => ({ operatorId: row.operatorId, name: row.name, roles: row.roles }));
    return HttpResponse.json({
      items: [...items, { operatorId: 9, name: "이상담", roles: ["SUPPORT"] }],
    });
  }),

  http.post("/api/ops/operators/me/display-name", async ({ request }) => {
    const rejected = requireMockOps(ADMIN);
    if (rejected) return rejected;
    const body = await readBody(request);
    const result = validateOperatorDisplayName(typeof body.name === "string" ? body.name : "");
    if (result.name === undefined) {
      return mockErrors.validation([{ field: "name", message: result.error }]);
    }
    // 서버(BE #609)는 표시 이름 변경에 재인증을 요구하지 않는다.
    const actor = getMockOperator();
    const row = actor && findOperator(String(actor.operatorId));
    if (!row || row.status !== "ACTIVE") return mockErrors.unauthenticated();
    if (!row.roles.includes("SECURITY_ADMIN")) return mockErrors.forbidden();

    if (row.name !== result.name) {
      const oldName = row.name;
      row.name = result.name;
      updateMockOperatorName(row.name);
      state.audit.push({
        auditId: state.audit.length + 1,
        operatorAccountId: row.operatorId,
        operatorName: row.name,
        actionType: "OPERATOR_DISPLAY_NAME_CHANGED",
        targetType: "OPERATOR",
        targetId: row.operatorId,
        detail: `표시 이름 ${oldName} → ${row.name}`,
        createdAt: new Date().toISOString(),
      });
    }
    return HttpResponse.json(publicOperator(row));
  }),

  http.post("/api/ops/operators/:id/roles", async ({ params, request }) => {
    const rejected = requireMockOps(ADMIN);
    if (rejected) return rejected;
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const row = findOperator(String(params.id));
    if (!row) return mockErrors.notFound();
    const body = await readBody(request);
    const sent = Array.isArray(body.roles) ? body.roles.map(String) : [];
    // 서버와 같이 다시 보낸 대표 권한은 대상이 이미 대표일 때만 무시하고, 이 처리로는 대표 권한을 주거나 회수하지 않는다.
    const wasRepresentative = row.roles.includes(REPRESENTATIVE_ROLE);
    if (sent.includes(REPRESENTATIVE_ROLE) && !wasRepresentative) {
      return errorResponse(
        409,
        "REPRESENTATIVE_ROLE_NOT_ASSIGNABLE",
        "대표 권한은 역할 지정으로 줄 수 없습니다.",
      );
    }
    const roles = sent.filter((role) => role !== REPRESENTATIVE_ROLE);
    if (roles.length === 0 || roles.some((role) => !OPS_ROLES.some((known) => known === role))) {
      return mockErrors.validation([{ field: "roles", message: "역할을 확인해 주세요." }]);
    }
    if (
      row.status === "ACTIVE" &&
      row.roles.includes("SECURITY_ADMIN") &&
      !roles.includes("SECURITY_ADMIN") &&
      activeAdmins(row.operatorId).length === 0
    ) {
      return errorResponse(409, "LAST_SECURITY_ADMIN", "마지막 활성 보안관리자입니다.");
    }
    if (row.operatorId === getMockOperator()?.operatorId) return mockErrors.forbidden();
    row.roles = wasRepresentative ? [...roles, REPRESENTATIVE_ROLE] : roles;
    return HttpResponse.json(publicOperator(row));
  }),

  // 대표 지정·회수: 지금 대표인 운영자만, 5분 이내 재인증 뒤. 보안관리자 역할은 따로 요구하지 않는다.
  http.post("/api/ops/operators/:id/representative", async ({ params, request }) => {
    const rejected = requireMockOps();
    if (rejected) return rejected;
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    if (!isMockRepresentative()) return mockErrors.forbidden();
    const body = await readBody(request);
    if (typeof body.reason !== "string" || body.reason.trim() === "") {
      return mockErrors.validation([{ field: "reason", message: "사유를 입력해 주세요." }]);
    }
    const row = findOperator(String(params.id));
    if (!row) return mockErrors.notFound();
    if (row.status !== "ACTIVE" || row.roles.includes(REPRESENTATIVE_ROLE)) {
      return errorResponse(409, "INVALID_TRANSITION", "대표로 지정할 수 없는 계정입니다.");
    }
    row.roles = [...row.roles, REPRESENTATIVE_ROLE];
    return HttpResponse.json(representativeResult(row));
  }),

  http.post("/api/ops/operators/:id/representative/revoke", async ({ params, request }) => {
    const rejected = requireMockOps();
    if (rejected) return rejected;
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    if (!isMockRepresentative()) return mockErrors.forbidden();
    const body = await readBody(request);
    if (typeof body.reason !== "string" || body.reason.trim() === "") {
      return mockErrors.validation([{ field: "reason", message: "사유를 입력해 주세요." }]);
    }
    const row = findOperator(String(params.id));
    if (!row) return mockErrors.notFound();
    if (!row.roles.includes(REPRESENTATIVE_ROLE)) {
      return errorResponse(409, "INVALID_TRANSITION", "대표가 아닌 계정입니다.");
    }
    if (activeRepresentatives(row.operatorId).length === 0) {
      return errorResponse(409, "LAST_REPRESENTATIVE", "마지막 활성 대표입니다.");
    }
    row.roles = row.roles.filter((role) => role !== REPRESENTATIVE_ROLE);
    return HttpResponse.json(representativeResult(row));
  }),

  http.post("/api/ops/operators/:id/disable", async ({ params, request }) => {
    const rejected = requireMockOps(ADMIN);
    if (rejected) return rejected;
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const row = findOperator(String(params.id));
    if (!row) return mockErrors.notFound();
    const body = await readBody(request);
    if (typeof body.reason !== "string" || body.reason.trim() === "") {
      return mockErrors.validation([{ field: "reason", message: "사유를 입력해 주세요." }]);
    }
    if (row.operatorId === getMockOperator()?.operatorId) return mockErrors.forbidden();
    if (row.status === "DISABLED") {
      return errorResponse(409, "INVALID_TRANSITION", "이미 비활성인 계정입니다.");
    }
    if (row.roles.includes("SECURITY_ADMIN") && activeAdmins(row.operatorId).length === 0) {
      return errorResponse(409, "LAST_SECURITY_ADMIN", "마지막 활성 보안관리자입니다.");
    }
    // 대표 계정은 다른 대표만 비활성화할 수 있고 마지막 활성 대표는 비활성화할 수 없다.
    if (row.roles.includes(REPRESENTATIVE_ROLE)) {
      if (!isMockRepresentative()) return mockErrors.forbidden();
      if (activeRepresentatives(row.operatorId).length === 0) {
        return errorResponse(409, "LAST_REPRESENTATIVE", "마지막 활성 대표입니다.");
      }
    }
    row.status = "DISABLED";
    const result = {
      operatorId: row.operatorId,
      status: "DISABLED",
      terminatedSessionCount: row.sessions,
      invalidatedApprovalCount: row.approvals,
    };
    row.sessions = 0;
    row.approvals = 0;
    return HttpResponse.json(result);
  }),

  http.post("/api/ops/operators/:id/enable", ({ params }) => {
    const rejected = requireMockOps(ADMIN);
    if (rejected) return rejected;
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const row = findOperator(String(params.id));
    if (!row) return mockErrors.notFound();
    if (row.status === "ACTIVE") {
      return errorResponse(409, "INVALID_TRANSITION", "이미 활성인 계정입니다.");
    }
    row.status = "ACTIVE";
    return HttpResponse.json({ operatorId: row.operatorId, status: "ACTIVE" });
  }),

  http.get("/api/ops/operator-invitations", ({ request }) => {
    const rejected = requireMockOps(ADMIN);
    if (rejected) return rejected;
    const url = new URL(request.url);
    const status = url.searchParams.get("status");
    const rows = state.invitations
      .map((row) => ({ ...row, status: effectiveInvitationStatus(row) }))
      .filter((row) => (status ? row.status === status : true))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return HttpResponse.json(pageOf(rows, url));
  }),

  http.post("/api/ops/operator-invitations", async ({ request }) => {
    const rejected = requireMockOps(ADMIN);
    if (rejected) return rejected;
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const body = await readBody(request);
    const name = typeof body.inviteeName === "string" ? body.inviteeName.trim() : "";
    const email = typeof body.inviteeEmail === "string" ? body.inviteeEmail.trim() : "";
    const roles = Array.isArray(body.roles) ? body.roles.map(String) : [];
    const errors: { field: string; message: string }[] = [];
    if (name === "") errors.push({ field: "inviteeName", message: "이름을 입력해 주세요." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      errors.push({ field: "inviteeEmail", message: "이메일 형식을 확인해 주세요." });
    if (roles.length === 0 || roles.some((role) => !OPS_ROLES.some((known) => known === role))) {
      errors.push({ field: "roles", message: "역할을 확인해 주세요." });
    }
    if (errors.length > 0) return mockErrors.validation(errors);
    const pending = state.invitations.some(
      (row) =>
        row.inviteeEmail.toLowerCase() === email.toLowerCase() &&
        effectiveInvitationStatus(row) === "PENDING",
    );
    if (pending) {
      return errorResponse(409, "INVITATION_ALREADY_PENDING", "대기 중인 초대가 있습니다.");
    }
    const operator = getMockOperator();
    const row = invitation(state.nextInvitationId++, {
      inviteeName: name,
      inviteeEmail: email,
      roles,
      expiresAt: new Date(Date.now() + 72 * HOUR).toISOString(),
      invitedByOperatorId: operator?.operatorId ?? 0,
      invitedByName: operator?.name ?? "",
      createdAt: new Date().toISOString(),
    });
    state.invitations.push(row);
    const stamp = row.createdAt;
    return HttpResponse.json(
      {
        invitationId: row.invitationId,
        inviteeName: row.inviteeName,
        inviteeEmail: row.inviteeEmail,
        roles: row.roles,
        status: "PENDING",
        expiresAt: row.expiresAt,
        createdAt: stamp,
        updatedAt: stamp,
        version: row.version,
      },
      { status: 201 },
    );
  }),

  http.post("/api/ops/operator-invitations/:id/cancel", ({ params, request }) => {
    const rejected = requireMockOps(ADMIN);
    if (rejected) return rejected;
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const row = state.invitations.find((entry) => String(entry.invitationId) === String(params.id));
    if (!row) return mockErrors.notFound();
    const version = Number(request.headers.get("If-Match"));
    if (version !== row.version) return mockErrors.versionConflict(row.version);
    if (effectiveInvitationStatus(row) !== "PENDING") {
      return errorResponse(409, "INVALID_TRANSITION", "대기 중인 초대만 취소할 수 있습니다.");
    }
    row.status = "CANCELLED";
    row.cancelledAt = new Date().toISOString();
    row.version += 1;
    return HttpResponse.json({
      invitationId: row.invitationId,
      status: "CANCELLED",
      cancelledAt: row.cancelledAt,
      updatedAt: row.cancelledAt,
      version: row.version,
    });
  }),

  http.get("/api/ops/audit-log", ({ request }) => {
    const rejected = requireMockOps(ADMIN);
    if (rejected) return rejected;
    const url = new URL(request.url);
    const query = url.searchParams;
    const action = query.get("actionType");
    if (action && !MOCK_AUDIT_ACTIONS.includes(action)) {
      return mockErrors.validation([
        { field: "actionType", message: "허용되지 않는 행위 종류입니다." },
      ]);
    }
    const from = query.get("from") ? Date.parse(query.get("from") ?? "") : null;
    const to = query.get("to") ? Date.parse(query.get("to") ?? "") : null;
    const rows = state.audit
      .filter((row) => (action ? row.actionType === action : true))
      .filter((row) =>
        query.get("operatorId") ? String(row.operatorAccountId) === query.get("operatorId") : true,
      )
      .filter((row) =>
        query.get("targetType") ? row.targetType === query.get("targetType") : true,
      )
      .filter((row) =>
        query.get("targetId") ? String(row.targetId) === query.get("targetId") : true,
      )
      .filter((row) => (from !== null ? Date.parse(row.createdAt) >= from : true))
      .filter((row) => (to !== null ? Date.parse(row.createdAt) < to : true))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return HttpResponse.json(pageOf(rows, url));
  }),
];
