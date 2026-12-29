import { http, HttpResponse } from "msw";
import type { RequestHandler } from "msw";
import { errorResponse, mockErrors } from "../error-responses";
import { requireMockOps, requireMockStepUp } from "./ops-session";

const PRIVACY = ["PRIVACY"] as const;
const BASE = "/api/ops/file-retention";
const DAY = 86_400_000;
const HOLD_DAYS_MAX = 90;
/** 서버가 기한을 무한대로 둔 대상의 실제 응답 모양이다. 자바스크립트 날짜로 읽을 수 없다. */
const INFINITE_DUE_AT = "+292278994-08-17T16:12:55.192+09:00";

type Row = {
  id: number;
  targetType: string;
  targetId: number;
  officeId: number | null;
  ruleCode: string;
  anchorAt: string;
  dueAt: string;
  status: string;
  objectCount: number;
  attemptCount: number;
  lastAttemptAt: string | null;
  lastErrorCode: string | null;
  deletedAt: string | null;
  holdUntil: string | null;
  holdReason: string | null;
  /** 새 서버만 준다. 있으면 요청의 값과 비교하고 바뀔 때마다 새 값을 준다. */
  holdVersion?: number;
};

const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();

function row(id: number, patch: Partial<Row>): Row {
  const targetType = patch.targetType ?? "REGISTRATION_EVIDENCE";
  return {
    id,
    targetType,
    targetId: 100 + id,
    officeId: 12,
    ruleCode:
      targetType === "IMPORT_SOURCE_FILE" ? "IMPORT_SOURCE_FILE" : "OFFICE_REGISTRATION_EVIDENCE",
    anchorAt: at(-20 * DAY),
    dueAt: at(10 * DAY),
    status: "PENDING",
    objectCount: 0,
    attemptCount: 0,
    lastAttemptAt: null,
    lastErrorCode: null,
    deletedAt: null,
    holdUntil: null,
    holdReason: null,
    ...patch,
  };
}

function seed(): Row[] {
  return [
    row(1, {
      status: "DELETED",
      officeId: null,
      dueAt: at(-5 * DAY),
      objectCount: 3,
      attemptCount: 1,
      lastAttemptAt: at(-4 * DAY),
      deletedAt: at(-4 * DAY),
    }),
    row(2, {}),
    row(3, {
      dueAt: at(-2 * DAY),
      holdUntil: at(20 * DAY),
      holdReason: "인증 결과 이의 확인 중",
    }),
    row(4, {
      targetType: "IMPORT_SOURCE_FILE",
      dueAt: at(-1 * DAY),
      attemptCount: 2,
      lastAttemptAt: at(-0.1 * DAY),
      lastErrorCode: "OBJECT_STILL_EXISTS",
    }),
    row(5, { targetType: "IMPORT_SOURCE_FILE", dueAt: INFINITE_DUE_AT }),
  ];
}

let rows = seed();

/** 다른 운영자가 바꾼 상황처럼 모의 자료 하나를 고친다. */
export function patchMockFileRetention(id: number, patch: Partial<Row>): void {
  rows = rows.map((item) => (item.id === id ? { ...item, ...patch } : item));
}

export function resetMockFileRetention(): void {
  rows = seed();
}

const isStale = (item: Row, seen: unknown) =>
  item.holdVersion !== undefined && seen !== undefined && seen !== item.holdVersion;
const nextVersion = (item: Row) =>
  item.holdVersion === undefined ? {} : { holdVersion: item.holdVersion + 1 };

const isDue = (item: Row) => Date.parse(item.dueAt) <= Date.now();
const isHeld = (item: Row) => item.holdUntil !== null && Date.parse(item.holdUntil) > Date.now();

function matchesState(item: Row, state: string | null): boolean {
  if (!state) return true;
  if (state === "DELETED") return item.status === "DELETED";
  if (item.status !== "PENDING") return false;
  // 서버 목록의 OVERDUE는 보류 중인 대상도 포함한다. 요약의 overdue만 보류를 뺀다.
  if (state === "OVERDUE") return isDue(item);
  if (state === "HELD") return isHeld(item);
  if (state === "FAILED") return item.lastErrorCode !== null;
  return state === "PENDING";
}

const find = (id: unknown) => rows.find((item) => String(item.id) === id);

export const opsFileRetentionHandlers: RequestHandler[] = [
  http.get(`${BASE}/summary`, () => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const pending = rows.filter((item) => item.status === "PENDING");
    const overdue = pending.filter((item) => isDue(item) && !isHeld(item));
    return HttpResponse.json({
      deleteEnabled: false,
      pending: pending.length,
      overdue: overdue.length,
      held: pending.filter(isHeld).length,
      deleted: rows.length - pending.length,
      oldestOverdueDueAt: overdue.map((item) => item.dueAt).sort()[0] ?? null,
    });
  }),

  http.get(BASE, ({ request }) => {
    const rejected = requireMockOps(PRIVACY);
    if (rejected) return rejected;
    const { searchParams } = new URL(request.url);
    const page = Number(searchParams.get("page") ?? 0);
    const size = Number(searchParams.get("size") ?? 25);
    const type = searchParams.get("targetType");
    const found = rows
      .filter((item) => !type || item.targetType === type)
      .filter((item) => matchesState(item, searchParams.get("state")))
      .sort((a, b) => b.id - a.id);
    return HttpResponse.json({
      items: found.slice(page * size, page * size + size),
      page,
      size,
      totalElements: found.length,
    });
  }),

  http.post(`${BASE}/:id/hold`, async ({ params, request }) => {
    const rejected = requireMockOps(PRIVACY) ?? requireMockStepUp();
    if (rejected) return rejected;
    const body = (await request.json().catch(() => ({}))) as {
      reason?: unknown;
      days?: unknown;
      holdVersion?: unknown;
    };
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const days = typeof body.days === "number" ? body.days : 0;
    if (reason === "" || reason.length > 500 || days < 1 || days > HOLD_DAYS_MAX) {
      return mockErrors.validation([{ field: "reason", message: "입력한 내용을 확인해 주세요." }]);
    }
    const item = find(params.id);
    if (!item) return mockErrors.notFound();
    if (item.status !== "PENDING") {
      return errorResponse(409, "INVALID_TRANSITION", "지금 상태에서는 할 수 없는 처리입니다.");
    }
    if (isStale(item, body.holdVersion)) return mockErrors.versionConflict(item.holdVersion ?? 0);
    Object.assign(item, {
      holdUntil: at(days * DAY),
      holdReason: reason,
      ...nextVersion(item),
    });
    return HttpResponse.json(item);
  }),

  http.post(`${BASE}/:id/release`, async ({ params, request }) => {
    const rejected = requireMockOps(PRIVACY) ?? requireMockStepUp();
    if (rejected) return rejected;
    // 서버는 해제 사유를 선택으로 받아 길이만 검사하고 저장하지 않는다.
    const body = (await request.json().catch(() => null)) as {
      reason?: string;
      holdVersion?: number;
    } | null;
    if ((body?.reason ?? "").trim().length > 500) {
      return mockErrors.validation([
        { field: "reason", code: "TOO_LONG", message: "500자까지 입력할 수 있습니다." },
      ]);
    }
    const item = find(params.id);
    if (item && isStale(item, body?.holdVersion)) {
      return mockErrors.versionConflict(item.holdVersion ?? 0);
    }
    if (!item || item.status !== "PENDING" || item.holdUntil === null) return mockErrors.notFound();
    Object.assign(item, { holdUntil: null, holdReason: null, ...nextVersion(item) });
    return HttpResponse.json(item);
  }),
];
