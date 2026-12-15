import { http, HttpResponse } from "msw";
import type { RequestHandler } from "msw";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockOperator, requireMockOps, requireMockStepUp } from "./ops-session";

const SELF = 1;
const PRIVACY = ["PRIVACY"] as const;
const DAY = 86_400_000;

function at(offsetMs: number): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

function selfId(): number {
  return getMockOperator()?.operatorId ?? SELF;
}

function selfName(): string {
  return getMockOperator()?.name ?? "운영 김사이";
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === "object" && body !== null ? Object.fromEntries(Object.entries(body)) : {};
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

function invalid(message = "지금 상태에서는 할 수 없는 처리입니다.") {
  return errorResponse(409, "INVALID_TRANSITION", message);
}

type PrivacyEvent = {
  eventId: number;
  eventType: string;
  previousStatus: string | null;
  newStatus: string;
  actionDetail: string;
  actorOperatorName: string | null;
  occurredAt: string;
};

type MockPrivacy = {
  requestId: number;
  officeId: number | null;
  requestType: string;
  identityStatus: "PENDING" | "VERIFIED" | "FAILED";
  status: string;
  receivedAt: string;
  legalBasis: string;
  requestScope: string;
  legalDueAt: string;
  internalDueAt: string;
  decisionReason: string | null;
  completionEvidence: string | null;
  assignedOperatorId: number | null;
  assignedOperatorName: string | null;
  completedAt: string | null;
  events: PrivacyEvent[];
  version: number;
  handlerType: "SAIRO" | "OFFICE";
};

const MEMBER_PRIVACY_BASIS =
  "개인정보처리방침 제9조(정보주체의 권리와 행사 방법), 접수일부터 10일 안에 결과 통지";

function privacy(
  requestId: number,
  requestType: string,
  status: string,
  patch: Partial<MockPrivacy> = {},
): MockPrivacy {
  return {
    requestId,
    officeId: null,
    requestType,
    identityStatus: "VERIFIED",
    status,
    receivedAt: at(-3 * DAY),
    legalBasis: MEMBER_PRIVACY_BASIS,
    requestScope: "본인 계정 정보",
    legalDueAt: at(7 * DAY),
    internalDueAt: at(4 * DAY),
    decisionReason: null,
    completionEvidence: null,
    assignedOperatorId: null,
    assignedOperatorName: null,
    completedAt: null,
    events: [
      {
        eventId: requestId * 10,
        eventType: "RECEIVE",
        previousStatus: null,
        newStatus: "RECEIVED",
        actionDetail: "요청 접수",
        actorOperatorName: null,
        occurredAt: at(-3 * DAY),
      },
    ],
    version: 2,
    handlerType: "SAIRO",
    ...patch,
  };
}

function seedPrivacy(): MockPrivacy[] {
  const owner = { assignedOperatorId: 7, assignedOperatorName: "박개인" };
  return [
    privacy(501, "ACCESS", "RECEIVED", { identityStatus: "PENDING" }),
    privacy(502, "DELETION", "REVIEWING", {
      ...owner,
      internalDueAt: at(-1 * DAY),
      legalDueAt: at(3 * DAY),
      officeId: 42,
      handlerType: "OFFICE",
      legalBasis: "요청자가 제출한 삭제 요청 근거를 확인했습니다.",
    }),
    privacy(503, "CORRECTION", "RECEIVED", {
      internalDueAt: at(-5 * DAY),
      legalDueAt: at(-1 * DAY),
    }),
    privacy(504, "ACCESS", "WAITING_FOR_INFO", { ...owner, identityStatus: "PENDING" }),
    privacy(505, "DELETION", "APPROVED", { ...owner, decisionReason: "삭제 요청을 승인합니다." }),
    privacy(506, "SUSPENSION", "EXECUTING", { ...owner, decisionReason: "처리를 정지합니다." }),
    privacy(507, "PORTABILITY", "COMPLETED", {
      ...owner,
      decisionReason: "이전 요청을 승인합니다.",
      completionEvidence: "PRV-2026-0911-03",
      completedAt: at(-1 * DAY),
    }),
    privacy(508, "WITHDRAWAL", "REJECTED", {
      ...owner,
      decisionReason: "요청 내용을 확인할 수 없어 거절합니다.",
    }),
  ];
}

function dueStateOf(row: MockPrivacy): string | null {
  if (row.status === "COMPLETED" || row.status === "REJECTED") return null;
  const now = Date.now();
  if (now >= Date.parse(row.legalDueAt)) return "OVERDUE";
  if (now >= Date.parse(row.internalDueAt)) return "APPROACHING";
  return "ON_TRACK";
}

function listItem(row: MockPrivacy) {
  return {
    requestId: row.requestId,
    officeId: row.officeId,
    requestType: row.requestType,
    identityStatus: row.identityStatus,
    status: row.status,
    receivedAt: row.receivedAt,
    legalBasis: row.legalBasis,
    requestScope: row.requestScope,
    legalDueAt: row.legalDueAt,
    internalDueAt: row.internalDueAt,
    dueState: dueStateOf(row),
    decisionReason: row.decisionReason,
    assignedOperatorId: row.assignedOperatorId,
    assignedOperatorName: row.assignedOperatorName,
    completedAt: row.completedAt,
  };
}

const DECISION_FROM = ["RECEIVED", "REVIEWING"];
const ACTION_RULES: Record<string, { from: string[] | null; to: string; identity: boolean }> = {
  FORWARD: { from: null, to: "FORWARDED", identity: false },
  REQUEST_COOPERATION: { from: null, to: "REVIEWING", identity: false },
  REQUEST_SUPPLEMENT: { from: null, to: "WAITING_FOR_INFO", identity: false },
  APPROVE: { from: DECISION_FROM, to: "APPROVED", identity: true },
  RESTRICT: { from: DECISION_FROM, to: "PARTIALLY_RESTRICTED", identity: true },
  REJECT: { from: DECISION_FROM, to: "REJECTED", identity: false },
  EXECUTE: { from: ["APPROVED", "PARTIALLY_RESTRICTED"], to: "EXECUTING", identity: false },
  COMPLETE: { from: ["RECEIVED", "REVIEWING", "EXECUTING"], to: "COMPLETED", identity: false },
};

const ACTION_DETAILS: Record<string, string> = {
  FORWARD: "처리 책임자에게 전달했다.",
  REQUEST_COOPERATION: "협조를 요청했다.",
  REQUEST_SUPPLEMENT: "보완을 요청했다.",
  APPROVE: "요청을 승인했다.",
  RESTRICT: "일부 제한을 결정했다.",
  EXECUTE: "실행을 시작했다.",
  REJECT: "요청을 거절했다.",
  COMPLETE: "처리를 완료했다.",
};

type MockReturnGrant = {
  grantId: number;
  officeId: number;
  grantedToUserId: number;
  grantedAt: string;
  expiresAt: string;
  revokedAt: string | null;
};

type MockArchiveGrant = {
  grantId: number;
  officeId: number;
  grantedToUserId: number;
  contractReference: string | null;
  grantedAt: string;
  expiresAt: string | null;
  terminatedAt: string | null;
};

function seedReturnGrants(): MockReturnGrant[] {
  return [
    {
      grantId: 12,
      officeId: 42,
      grantedToUserId: 31,
      grantedAt: at(-5 * DAY),
      expiresAt: at(25 * DAY),
      revokedAt: null,
    },
    {
      grantId: 11,
      officeId: 43,
      grantedToUserId: 32,
      grantedAt: at(-40 * DAY),
      expiresAt: at(-10 * DAY),
      revokedAt: at(-20 * DAY),
    },
    {
      grantId: 10,
      officeId: 44,
      grantedToUserId: 33,
      grantedAt: at(-60 * DAY),
      expiresAt: at(-30 * DAY),
      revokedAt: null,
    },
  ];
}

function seedArchiveGrants(): MockArchiveGrant[] {
  return [
    {
      grantId: 4,
      officeId: 42,
      grantedToUserId: 31,
      contractReference: "ARC-2026-001",
      grantedAt: at(-30 * DAY),
      expiresAt: at(300 * DAY),
      terminatedAt: null,
    },
    {
      grantId: 3,
      officeId: 43,
      grantedToUserId: 32,
      contractReference: "ARC-2025-014",
      grantedAt: at(-300 * DAY),
      expiresAt: null,
      terminatedAt: at(-100 * DAY),
    },
    {
      grantId: 2,
      officeId: 44,
      grantedToUserId: 33,
      contractReference: null,
      grantedAt: at(-100 * DAY),
      expiresAt: null,
      terminatedAt: null,
    },
  ];
}

type StoreResult = "PENDING" | "SUCCESS" | "FAILED" | "EXCLUDED";

type MockDeletion = {
  queueId: number;
  targetType: string;
  targetId: number;
  officeId: number | null;
  reason: string;
  scheduledAt: string;
  executedAt: string | null;
  executedByOperatorId: number | null;
  targetCount: number;
  excludedCount: number;
  result: "SUCCESS" | "FAILED" | "EXCLUDED" | null;
  storageResult: StoreResult | null;
  searchIndexResult: StoreResult | null;
  fileResult: StoreResult | null;
  temporaryExportResult: StoreResult | null;
  backupExpiresAt: string | null;
  retryCount: number;
  exclusionReason: string | null;
  holdApprovedByOperatorId: number | null;
  holdRequestedByOperatorId?: number;
  holdRequestedApproverId?: number;
  holdRequestVersion?: number;
  holdApprovalStatus?: "LEGACY_UNVERIFIED" | "PENDING_APPROVAL" | "APPROVED";
  holdExpiresAt: string | null;
  exclusionReviewedAt: string | null;
  verifiedByOperatorId: number | null;
  verifiedAt: string | null;
  verificationEvidence: string | null;
  cancelledAt: string | null;
  cancelledByOperatorId: number | null;
  cancelReason: string | null;
  createdAt: string;
};

function deletion(queueId: number, patch: Partial<MockDeletion> = {}): MockDeletion {
  return {
    queueId,
    targetType: "CUSTOMER",
    targetId: queueId + 100,
    officeId: 42,
    reason: "보관 기한 만료",
    scheduledAt: at(2 * DAY),
    executedAt: null,
    executedByOperatorId: null,
    targetCount: 24,
    excludedCount: 3,
    result: null,
    storageResult: "PENDING",
    searchIndexResult: "PENDING",
    fileResult: "PENDING",
    temporaryExportResult: "PENDING",
    backupExpiresAt: null,
    retryCount: 0,
    exclusionReason: null,
    holdApprovedByOperatorId: null,
    holdExpiresAt: null,
    exclusionReviewedAt: null,
    verifiedByOperatorId: null,
    verifiedAt: null,
    verificationEvidence: null,
    cancelledAt: null,
    cancelledByOperatorId: null,
    cancelReason: null,
    createdAt: at(-10 * DAY),
    ...patch,
  };
}

const executedResults = {
  executedAt: at(-1 * DAY),
  storageResult: "SUCCESS" as const,
  searchIndexResult: "SUCCESS" as const,
  fileResult: "SUCCESS" as const,
  temporaryExportResult: "SUCCESS" as const,
};

function seedDeletion(): MockDeletion[] {
  return [
    deletion(701),
    deletion(702, { targetType: "PROPERTY", reason: "계약 종료 후 보관 기한 만료" }),
    deletion(710, {
      targetType: "OFFICE_DATA",
      targetId: 42,
      reason: "사무소 종료 후 보관 기한 만료",
    }),
    deletion(711, {
      targetType: "BILLING_RECORD",
      targetId: 0,
      officeId: null,
      reason: "구독 종료 후 보관 기한 만료",
    }),
    deletion(703, { ...executedResults, executedByOperatorId: SELF }),
    deletion(704, { ...executedResults, executedByOperatorId: 9 }),
    deletion(705, {
      ...executedResults,
      executedByOperatorId: 9,
      result: "SUCCESS",
      verifiedAt: at(-12 * 3_600_000),
      verifiedByOperatorId: 9,
      verificationEvidence: "저장소 점검 기록",
      backupExpiresAt: at(30 * DAY),
    }),
    deletion(706, { cancelledAt: at(-2 * DAY) }),
    // 다른 운영자가 실행하고 검증에서 파일 실패가 기록된 건. 서버는 검증 실패면 검증 일시를 비운다.
    deletion(707, {
      ...executedResults,
      executedByOperatorId: 9,
      fileResult: "FAILED",
      retryCount: 2,
      result: "FAILED",
      verifiedByOperatorId: SELF,
      verificationEvidence: "파일 저장소 삭제 실패 확인",
    }),
  ];
}

const state = {
  privacy: seedPrivacy(),
  returnGrants: seedReturnGrants(),
  archiveGrants: seedArchiveGrants(),
  deletion: seedDeletion(),
  nextEventId: 9000,
  nextGrantId: 100,
  excluded: new Set<number>(),
  /** 다음 실행에서 실패할 저장소. 한 번 실패하면 복구된 것으로 본다. */
  storeFailures: new Map<number, Set<StoreKey>>(),
};

type StoreKey = "storageResult" | "searchIndexResult" | "fileResult" | "temporaryExportResult";
const STORE_KEYS: readonly StoreKey[] = [
  "storageResult",
  "searchIndexResult",
  "fileResult",
  "temporaryExportResult",
];

/** 사무소가 접수하거나 비회원 접수에서 전환된 권리 요청을 운영 권리 요청 목록에 올린다. */
export function addMockPrivacyRequest(input: {
  requestId: number;
  officeId: number | null;
  requestType: string;
  receivedAt: string;
  legalDueAt: string;
  internalDueAt: string;
  identityStatus: "PENDING" | "VERIFIED" | "FAILED";
  legalBasis?: string;
  requestScope?: string;
  handlerType?: "SAIRO" | "OFFICE";
}): void {
  if (state.privacy.some((row) => row.requestId === input.requestId)) return;
  state.privacy = [
    ...state.privacy,
    privacy(input.requestId, input.requestType, "RECEIVED", {
      officeId: input.officeId,
      receivedAt: input.receivedAt,
      legalDueAt: input.legalDueAt,
      internalDueAt: input.internalDueAt,
      identityStatus: input.identityStatus,
      legalBasis: input.legalBasis ?? MEMBER_PRIVACY_BASIS,
      requestScope: input.requestScope ?? "본인 계정 정보",
      handlerType: input.handlerType ?? "SAIRO",
      version: 1,
    }),
  ];
}

/** 운영자가 처리한 결과를 요청자 쪽 화면에 돌려주려고 읽는다. 운영 목록에 없으면 undefined다. */
export function getMockOpsPrivacy(requestId: number) {
  const row = state.privacy.find((item) => item.requestId === requestId);
  return row
    ? {
        status: row.status,
        identityStatus: row.identityStatus,
        decisionReason: row.decisionReason,
        completedAt: row.completedAt,
      }
    : undefined;
}

export function resetMockPrivacy(): void {
  state.privacy = seedPrivacy();
  state.returnGrants = seedReturnGrants();
  state.archiveGrants = seedArchiveGrants();
  state.deletion = seedDeletion();
  state.nextEventId = 9000;
  state.nextGrantId = 100;
  state.excluded = new Set();
  state.storeFailures = new Map();
}

function findPrivacy(id: unknown): MockPrivacy | undefined {
  return state.privacy.find((row) => String(row.requestId) === String(id));
}

function findDeletion(id: unknown): MockDeletion | undefined {
  return state.deletion.find((row) => String(row.queueId) === String(id));
}

function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

const RESULTS: readonly string[] = ["SUCCESS", "FAILED", "EXCLUDED"];

function transferValidation(body: Record<string, unknown>, archive: boolean) {
  const errors: { field: string; message: string }[] = [];
  const userId = body.newGranteeUserId;
  if (typeof userId !== "number" || !Number.isInteger(userId) || userId <= 0) {
    errors.push({ field: "newGranteeUserId", message: "새 권한자를 확인해 주세요." });
  }
  const required = ["identityEvidenceReference", "registrationRelationReference", "reason"];
  if (archive) required.push("contractReference");
  for (const field of required) {
    if (nonEmpty(body[field]) === null) errors.push({ field, message: "필수 입력입니다." });
  }
  return errors;
}

export const opsPrivacyHandlers: RequestHandler[] = [
  http.get("/api/ops/privacy-requests/:id/requester-notices", () => mockErrors.notFound()),
  http.get("/api/ops/privacy-requests/requester-notice-queue", ({ request }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    return HttpResponse.json(pageOf([], new URL(request.url)));
  }),
  http.get("/api/ops/privacy-requests", ({ request }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const url = new URL(request.url);
    const status = url.searchParams.get("status");
    const type = url.searchParams.get("requestType");
    const rows = state.privacy
      .filter((row) => !status || row.status === status)
      .filter((row) => !type || row.requestType === type)
      .sort((a, b) => Date.parse(a.legalDueAt) - Date.parse(b.legalDueAt));
    return HttpResponse.json(pageOf(rows.map(listItem), url));
  }),

  http.get("/api/ops/privacy-requests/:id", ({ params }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const row = findPrivacy(params.id);
    if (!row) return mockErrors.notFound();
    return HttpResponse.json({
      ...listItem(row),
      completionEvidence: row.completionEvidence,
      events: row.events,
      version: row.version,
      handlerType: row.handlerType,
    });
  }),

  http.post("/api/ops/privacy-requests/:id/process", async ({ params, request }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const row = findPrivacy(params.id);
    if (!row) return mockErrors.notFound();
    const header = request.headers.get("If-Match");
    if (header !== null && Number(header) !== row.version) {
      return mockErrors.versionConflict(row.version);
    }
    const body = await readBody(request);
    const action = typeof body.action === "string" ? body.action : "";
    const rule = ACTION_RULES[action];
    const note = nonEmpty(body.note);
    const evidence = nonEmpty(body.evidenceReference);
    if (!rule)
      return mockErrors.validation([{ field: "action", message: "처리 단계를 확인해 주세요." }]);
    if ((action === "RESTRICT" || action === "REJECT") && note === null) {
      return mockErrors.validation([{ field: "note", message: "결정 사유를 입력해 주세요." }]);
    }
    if (action === "COMPLETE" && evidence === null) {
      return mockErrors.validation([
        { field: "evidenceReference", message: "완료 증빙 위치를 입력해 주세요." },
      ]);
    }
    const identity =
      body.identityStatus === "VERIFIED" || body.identityStatus === "FAILED"
        ? body.identityStatus
        : null;
    if (identity) row.identityStatus = identity;
    const terminal = row.status === "COMPLETED" || row.status === "REJECTED";
    if (terminal || (rule.from !== null && !rule.from.includes(row.status))) return invalid();
    if (rule.identity && row.identityStatus !== "VERIFIED") {
      return errorResponse(
        409,
        "IDENTITY_NOT_VERIFIED",
        "요청자의 본인확인이 완료되지 않았습니다.",
      );
    }
    const previous = row.status;
    row.status = rule.to;
    if (row.assignedOperatorId === null) {
      row.assignedOperatorId = selfId();
      row.assignedOperatorName = selfName();
    }
    if (action === "APPROVE" || action === "RESTRICT" || action === "REJECT") {
      row.decisionReason = note;
    }
    if (action === "COMPLETE") {
      row.completionEvidence = evidence;
      row.completedAt = new Date().toISOString();
    }
    const eventId = state.nextEventId++;
    const occurredAt = new Date().toISOString();
    row.events.push({
      eventId,
      eventType: action,
      previousStatus: previous,
      newStatus: row.status,
      actionDetail:
        (note ?? ACTION_DETAILS[action]) +
        (evidence ? ` (증빙: ${evidence})` : "") +
        (identity ? ` (본인확인: ${identity})` : ""),
      actorOperatorName: selfName(),
      occurredAt,
    });
    row.version += 1;
    return HttpResponse.json({ requestId: row.requestId, eventId, status: row.status, occurredAt });
  }),

  http.get("/api/ops/return-grants", ({ request }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    return HttpResponse.json(pageOf(state.returnGrants, new URL(request.url)));
  }),

  http.get("/api/ops/archive-grants", ({ request }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    return HttpResponse.json(pageOf(state.archiveGrants, new URL(request.url)));
  }),

  http.post("/api/ops/return-grants/:id/transfer", async ({ params, request }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const grant = state.returnGrants.find((row) => String(row.grantId) === String(params.id));
    if (!grant) return mockErrors.notFound();
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const body = await readBody(request);
    const errors = transferValidation(body, false);
    if (errors.length > 0) return mockErrors.validation(errors);
    if (grant.revokedAt !== null || Date.parse(grant.expiresAt) <= Date.now()) return invalid();
    const now = new Date();
    grant.revokedAt = now.toISOString();
    const created: MockReturnGrant = {
      grantId: state.nextGrantId++,
      officeId: grant.officeId,
      grantedToUserId: Number(body.newGranteeUserId),
      grantedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 30 * DAY).toISOString(),
      revokedAt: null,
    };
    state.returnGrants.unshift(created);
    return HttpResponse.json({
      previousGrantId: grant.grantId,
      revokedAt: grant.revokedAt,
      newGrantId: created.grantId,
      newGranteeUserId: created.grantedToUserId,
      grantedAt: created.grantedAt,
      expiresAt: created.expiresAt,
    });
  }),

  http.post("/api/ops/archive-grants/:id/transfer", async ({ params, request }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const grant = state.archiveGrants.find((row) => String(row.grantId) === String(params.id));
    if (!grant) return mockErrors.notFound();
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const body = await readBody(request);
    const errors = transferValidation(body, true);
    if (errors.length > 0) return mockErrors.validation(errors);
    if (
      grant.terminatedAt !== null ||
      (grant.expiresAt && Date.parse(grant.expiresAt) <= Date.now())
    ) {
      return invalid();
    }
    const now = new Date();
    grant.terminatedAt = now.toISOString();
    const created: MockArchiveGrant = {
      grantId: state.nextGrantId++,
      officeId: grant.officeId,
      grantedToUserId: Number(body.newGranteeUserId),
      contractReference: nonEmpty(body.contractReference),
      grantedAt: now.toISOString(),
      expiresAt: null,
      terminatedAt: null,
    };
    state.archiveGrants.unshift(created);
    return HttpResponse.json({
      previousGrantId: grant.grantId,
      terminatedAt: grant.terminatedAt,
      newGrantId: created.grantId,
      newGranteeUserId: created.grantedToUserId,
      grantedAt: created.grantedAt,
      expiresAt: null,
    });
  }),

  http.get("/api/ops/deletion-queue", ({ request }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const queueId = new URL(request.url).searchParams.get("queueId");
    const targetType = new URL(request.url).searchParams.get("targetType");
    const rows = [...state.deletion]
      .filter((row) => !queueId || String(row.queueId) === queueId)
      .filter((row) => !targetType || row.targetType === targetType)
      .sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt));
    return HttpResponse.json(pageOf(rows, new URL(request.url)));
  }),

  http.get("/api/ops/deletion-queue/:id", ({ params }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const row = findDeletion(params.id);
    return row ? HttpResponse.json(row) : mockErrors.notFound();
  }),

  http.get("/api/ops/deletion-queue/:id/preview", ({ params }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const row = findDeletion(params.id);
    if (!row) return mockErrors.notFound();
    const excluded = state.excluded.has(row.queueId);
    return HttpResponse.json({
      targetCount: row.targetCount,
      excludedCount: excluded ? row.excludedCount + 1 : row.excludedCount,
      storageTargets: [{ targetType: row.targetType, targetId: row.targetId }],
      searchIndexTargets: [{ targetType: row.targetType, targetId: row.targetId }],
      fileTargets: [{ objectKey: "private/object-key" }],
      temporaryExportTargets: [{ objectKey: "exports/object-key" }],
      holdReasons: row.excludedCount > 0 ? ["법정 보존 기간이 남은 계약 서류"] : [],
    });
  }),

  http.post("/api/ops/deletion-queue/:id/exclude", async ({ params, request }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const row = findDeletion(params.id);
    if (!row) return mockErrors.notFound();
    const body = await readBody(request);
    const reason = nonEmpty(body.exclusionReason);
    const hold = typeof body.holdExpiresAt === "string" ? Date.parse(body.holdExpiresAt) : NaN;
    const review =
      typeof body.exclusionReviewedAt === "string" ? Date.parse(body.exclusionReviewedAt) : NaN;
    const approver = body.approvedByOperatorId;
    const isLegacyHold = row.holdApprovalStatus === "LEGACY_UNVERIFIED";
    const errors: { field: string; message: string }[] = [];
    if (reason === null)
      errors.push({ field: "exclusionReason", message: "근거를 입력해 주세요." });
    if (!Number.isFinite(hold))
      errors.push({ field: "holdExpiresAt", message: "만료 시각을 확인해 주세요." });
    else if (isLegacyHold && row.holdExpiresAt && hold < Date.parse(row.holdExpiresAt))
      errors.push({ field: "holdExpiresAt", message: "기존 보류 만료 시각보다 앞설 수 없습니다." });
    if (!Number.isFinite(review)) {
      errors.push({ field: "exclusionReviewedAt", message: "재검토 예정일을 확인해 주세요." });
    }
    if (typeof approver !== "number" || !Number.isInteger(approver) || approver <= 0) {
      errors.push({ field: "approvedByOperatorId", message: "승인자를 확인해 주세요." });
    }
    if (errors.length > 0) return mockErrors.validation(errors);
    if (approver === selfId()) {
      return errorResponse(403, "SELF_APPROVAL_FORBIDDEN", "승인자는 실행자와 달라야 합니다.");
    }
    if (
      row.executedAt !== null ||
      row.cancelledAt !== null ||
      (row.result !== null && !isLegacyHold) ||
      (row.holdRequestVersion && row.holdExpiresAt && Date.parse(row.holdExpiresAt) > Date.now())
    )
      return invalid();
    row.result = null;
    row.holdApprovedByOperatorId = null;
    row.holdApprovalStatus = "PENDING_APPROVAL";
    row.exclusionReason = reason;
    row.holdExpiresAt = String(body.holdExpiresAt);
    row.exclusionReviewedAt = String(body.exclusionReviewedAt);
    row.holdRequestedByOperatorId = selfId();
    row.holdRequestedApproverId = Number(approver);
    row.holdRequestVersion = (row.holdRequestVersion ?? 0) + 1;
    return HttpResponse.json({
      queueId: row.queueId,
      result: "PENDING_APPROVAL",
      exclusionReason: reason,
      holdExpiresAt: body.holdExpiresAt,
      exclusionReviewedAt: body.exclusionReviewedAt,
      holdRequestVersion: row.holdRequestVersion,
    });
  }),

  http.post("/api/ops/deletion-queue/:id/exclude/approve", async ({ params, request }) => {
    const rejected = requireMockOps(PRIVACY) ?? requireMockStepUp();
    if (rejected) return rejected;
    const row = findDeletion(params.id);
    if (!row) return mockErrors.notFound();
    const { requestVersion } = await readBody(request);
    if (
      row.executedAt !== null ||
      row.cancelledAt !== null ||
      row.result !== null ||
      !row.holdRequestVersion ||
      row.holdRequestVersion !== requestVersion ||
      !row.holdExpiresAt ||
      Date.parse(row.holdExpiresAt) <= Date.now()
    )
      return invalid();
    if (row.holdRequestedByOperatorId === selfId()) {
      return errorResponse(403, "SELF_APPROVAL_FORBIDDEN", "작성자는 직접 승인할 수 없습니다.");
    }
    if (row.holdRequestedApproverId !== selfId()) return mockErrors.forbidden();
    state.excluded.add(row.queueId);
    row.result = "EXCLUDED";
    row.holdApprovalStatus = "APPROVED";
    row.holdApprovedByOperatorId = selfId();
    return HttpResponse.json({
      queueId: row.queueId,
      result: row.result,
      exclusionReason: row.exclusionReason,
      holdExpiresAt: row.holdExpiresAt,
      exclusionReviewedAt: row.exclusionReviewedAt,
      holdRequestVersion: row.holdRequestVersion,
    });
  }),

  http.post("/api/ops/deletion-queue/:id/cancel", async ({ params, request }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const row = findDeletion(params.id);
    if (!row) return mockErrors.notFound();
    const body = await readBody(request);
    if (nonEmpty(body.reason) === null) {
      return mockErrors.validation([{ field: "reason", message: "취소 사유를 입력해 주세요." }]);
    }
    if (row.executedAt !== null || row.cancelledAt !== null) return invalid();
    row.cancelledAt = new Date().toISOString();
    row.cancelledByOperatorId = selfId();
    row.cancelReason = nonEmpty(body.reason);
    return HttpResponse.json({
      queueId: row.queueId,
      cancelledAt: row.cancelledAt,
      cancelledByOperatorId: selfId(),
    });
  }),

  // 외부 저장소의 장애를 시험으로 만드는 모의 전용 처리다. 지정한 저장소가 다음 실행 한 번 실패한다.
  http.post("/api/mock-control/deletion-store-failure", async ({ request }) => {
    const body = await readBody(request);
    const queueId = Number(body.queueId);
    const store = STORE_KEYS.find((key) => key === body.store);
    if (!Number.isInteger(queueId) || !store) {
      return mockErrors.validation([{ field: "store", message: "저장소를 확인해 주세요." }]);
    }
    const next = new Set(state.storeFailures.get(queueId) ?? []);
    next.add(store);
    state.storeFailures.set(queueId, next);
    return new HttpResponse(null, { status: 204 });
  }),

  http.post("/api/ops/deletion-queue/:id/execute", ({ params }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const row = findDeletion(params.id);
    if (!row) return mockErrors.notFound();
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    // 백엔드 OpsDeletionQueueService.execute처럼 처음 실행하는 건과 검증에서 실패로 기록된 건만 실행한다.
    // 실행 직후 검증 전인 건은 저장소 결과에 실패가 있어도 다시 실행할 수 없다.
    const retry = row.executedAt !== null && row.result === "FAILED";
    if (
      row.cancelledAt !== null ||
      (row.result !== null && !retry) ||
      (row.executedAt !== null && !retry)
    ) {
      return invalid();
    }
    const failures = state.storeFailures.get(row.queueId) ?? new Set<StoreKey>();
    // 저장소마다 따로 결과를 남긴다. 다시 실행할 때도 성공한 저장소를 포함해 계획 전체를 다시 실행한다.
    for (const key of STORE_KEYS) {
      row[key] = failures.has(key) ? "FAILED" : "SUCCESS";
      failures.delete(key);
    }
    state.storeFailures.set(row.queueId, failures);
    row.executedAt = new Date().toISOString();
    row.executedByOperatorId = selfId();
    row.result = null;
    row.verifiedAt = null;
    row.verifiedByOperatorId = null;
    row.verificationEvidence = null;
    if (retry) row.retryCount += 1;
    return HttpResponse.json(
      {
        queueId: row.queueId,
        result: null,
        executedAt: row.executedAt,
        storageResult: row.storageResult,
        searchIndexResult: row.searchIndexResult,
        fileResult: row.fileResult,
        temporaryExportResult: row.temporaryExportResult,
        retryCount: row.retryCount,
        verifiedAt: null,
      },
      { status: 202 },
    );
  }),

  http.post("/api/ops/deletion-queue/:id/verify", async ({ params, request }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const row = findDeletion(params.id);
    if (!row) return mockErrors.notFound();
    const body = await readBody(request);
    if (row.executedAt === null || row.cancelledAt !== null || row.result !== null) {
      return invalid();
    }
    if (row.executedByOperatorId === selfId()) {
      return errorResponse(
        403,
        "SELF_APPROVAL_FORBIDDEN",
        "실행자는 같은 건을 검증할 수 없습니다.",
      );
    }
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    if (nonEmpty(body.evidence) === null) {
      return mockErrors.validation([{ field: "evidence", message: "증빙을 입력해 주세요." }]);
    }
    const keys = [
      "storageResult",
      "searchIndexResult",
      "fileResult",
      "temporaryExportResult",
    ] as const;
    const values = keys.map((key) => body[key]);
    if (!values.every((value) => typeof value === "string" && RESULTS.includes(value))) {
      return errorResponse(
        409,
        "VERIFICATION_INCOMPLETE",
        "저장소별 검증 결과가 모두 입력되어야 합니다.",
      );
    }
    const [storage, search, file, temp] = values as StoreResult[];
    row.storageResult = storage ?? null;
    row.searchIndexResult = search ?? null;
    row.fileResult = file ?? null;
    row.temporaryExportResult = temp ?? null;
    row.backupExpiresAt = typeof body.backupExpiresAt === "string" ? body.backupExpiresAt : null;
    // 백엔드처럼 모든 저장소가 성공이거나 근거 있는 제외일 때만 성공이고, 실패면 검증 일시를 비운다.
    const success = values.every((value) => value === "SUCCESS" || value === "EXCLUDED");
    row.verifiedAt = success ? new Date().toISOString() : null;
    row.verifiedByOperatorId = selfId();
    row.verificationEvidence = nonEmpty(body.evidence);
    row.result = success ? "SUCCESS" : "FAILED";
    return HttpResponse.json({
      queueId: row.queueId,
      result: row.result,
      storageResult: row.storageResult,
      searchIndexResult: row.searchIndexResult,
      fileResult: row.fileResult,
      temporaryExportResult: row.temporaryExportResult,
      backupExpiresAt: row.backupExpiresAt,
      verifiedByOperatorId: row.verifiedByOperatorId,
      verifiedAt: row.verifiedAt,
    });
  }),
];
