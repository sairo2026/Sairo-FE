import { http, HttpResponse } from "msw";
import type { ApiErrorBody } from "@/lib/api/contracts/errors";
import {
  CONTACT_MEMO_MAX_LENGTH,
  ContactMethodSchema,
  ContactPartySchema,
  ContactRecordKindSchema,
} from "@/lib/api/contracts/visit-contact.schema";
import type { VisitContactRecord } from "@/lib/api/contracts/visit-contact.schema";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockVisitState } from "./visit";
import { getMockVisitFollowState } from "./visit-follow";

type FieldErrors = NonNullable<ApiErrorBody["fieldErrors"]>;

const MS_DAY = 86_400_000;
/** 전화번호로 보이는 문자열. 서버는 메모에 전화번호가 있으면 거절한다. */
const PHONE_PATTERN = /(\+?82[-\s.]?)?0?\d{1,2}[-\s.]?\d{3,4}[-\s.]?\d{4}/;

function findCoordination(id: string | readonly string[] | undefined) {
  const visit = getMockVisitState();
  const found = visit.coordinations.find((entry) => String(entry.coordinationId) === String(id));
  if (!found) return undefined;
  if (visit.callerRole === "DEPUTY" && !visit.deputyAssignedIds.includes(found.coordinationId)) {
    return undefined;
  }
  return found;
}

function isIso(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

/** 계약의 필드 검증 중 화면과 맞닿는 규칙만 옮긴다. 시각 범위는 고정 시각이 아니라 지금 기준이다. */
function validate(
  body: Record<string, unknown>,
  candidatePropertyIds: number[],
  now: number,
): FieldErrors {
  const errors: FieldErrors = [];
  const add = (field: string, code: string) => errors.push({ field, code, message: code });

  if (body.recordKind === undefined) add("recordKind", "REQUIRED");
  else if (!ContactRecordKindSchema.safeParse(body.recordKind).success) {
    add("recordKind", "INVALID_VALUE");
  }
  if (body.contactParty === undefined) add("contactParty", "REQUIRED");
  else if (!ContactPartySchema.safeParse(body.contactParty).success) {
    add("contactParty", "INVALID_VALUE");
  }
  if (body.contactMethod === undefined) add("contactMethod", "REQUIRED");
  else if (!ContactMethodSchema.safeParse(body.contactMethod).success) {
    add("contactMethod", "INVALID_VALUE");
  }

  if (body.visitStartsAt === undefined) add("visitStartsAt", "REQUIRED");
  else if (!isIso(body.visitStartsAt)) add("visitStartsAt", "TYPE_MISMATCH");
  else {
    const startsAt = Date.parse(body.visitStartsAt);
    if (startsAt < now - 7 * MS_DAY || startsAt > now + 30 * MS_DAY) {
      add("visitStartsAt", "OUT_OF_RANGE");
    }
  }

  if (body.outsideApprovedTime === undefined) add("outsideApprovedTime", "REQUIRED");
  else if (typeof body.outsideApprovedTime !== "boolean") {
    add("outsideApprovedTime", "TYPE_MISMATCH");
  } else if (body.outsideApprovedTime) {
    // 서버는 시간 밖 여부를 다시 계산하지 않고 사용자가 정한 값을 믿는다. true이면 동의 정보가 둘 다 있어야 한다.
    if (body.approverConsentMethod === undefined) add("approverConsentMethod", "REQUIRED");
    if (body.approverConsentedAt === undefined) add("approverConsentedAt", "REQUIRED");
  }
  if (
    body.approverConsentMethod !== undefined &&
    !ContactMethodSchema.safeParse(body.approverConsentMethod).success
  ) {
    add("approverConsentMethod", "INVALID_VALUE");
  }
  if (body.approverConsentedAt !== undefined) {
    if (!isIso(body.approverConsentedAt)) add("approverConsentedAt", "TYPE_MISMATCH");
    else if (Date.parse(body.approverConsentedAt) > now) add("approverConsentedAt", "OUT_OF_RANGE");
  }

  if (body.propertyId !== undefined && !candidatePropertyIds.includes(Number(body.propertyId))) {
    add("propertyId", "INVALID_VALUE");
  }
  if (body.memo !== undefined) {
    if (typeof body.memo !== "string") add("memo", "TYPE_MISMATCH");
    else if (body.memo.length > CONTACT_MEMO_MAX_LENGTH) add("memo", "TOO_LONG");
    else if (PHONE_PATTERN.test(body.memo)) add("memo", "INVALID_VALUE");
  }
  return errors;
}

/** 최신 기록 먼저, 기록 시각이 같으면 id가 큰 쪽이 먼저다. */
function newestFirst(items: VisitContactRecord[]): VisitContactRecord[] {
  return [...items].sort(
    (left, right) =>
      Date.parse(right.recordedAt) - Date.parse(left.recordedAt) || right.id - left.id,
  );
}

export const visitContactHandlers = [
  http.get("/api/visit-coordinations/:id/contact-records", ({ params }) => {
    const coordination = findCoordination(params.id);
    if (!coordination) return mockErrors.notFound();
    const state = getMockVisitFollowState();
    if (state.contactForbiddenIds.includes(coordination.coordinationId)) {
      return mockErrors.forbidden();
    }
    return HttpResponse.json({
      items: newestFirst(state.contactRecords[coordination.coordinationId] ?? []),
    });
  }),

  http.post("/api/visit-coordinations/:id/contact-records", async ({ params, request }) => {
    const coordination = findCoordination(params.id);
    if (!coordination) return mockErrors.notFound();
    const state = getMockVisitFollowState();
    if (state.contactForbiddenIds.includes(coordination.coordinationId)) {
      return mockErrors.forbidden();
    }
    const body = (await request.json()) as Record<string, unknown>;
    const errors = validate(
      body,
      coordination.candidateProperties.map((entry) => entry.propertyId),
      Date.now(),
    );
    if (errors.length > 0) return mockErrors.validation(errors);
    if (coordination.status === "CANCELLED") {
      return errorResponse(409, "INVALID_TRANSITION", "취소된 조율에는 기록을 남길 수 없습니다.");
    }
    const record: VisitContactRecord = {
      id: state.nextId++,
      coordinationId: coordination.coordinationId,
      propertyId: body.propertyId === undefined ? null : Number(body.propertyId),
      recordKind: String(body.recordKind),
      contactParty: String(body.contactParty),
      contactMethod: String(body.contactMethod),
      visitStartsAt: String(body.visitStartsAt),
      outsideApprovedTime: body.outsideApprovedTime === true,
      approverConsentMethod:
        body.approverConsentMethod === undefined ? null : String(body.approverConsentMethod),
      approverConsentedAt:
        body.approverConsentedAt === undefined ? null : String(body.approverConsentedAt),
      memo: typeof body.memo === "string" ? body.memo : null,
      recordedByMembershipId: getMockVisitState().callerMembershipId,
      recordedByName:
        getMockVisitState().members.find(
          (member) => member.membershipId === getMockVisitState().callerMembershipId,
        )?.name ?? null,
      recordedAt: new Date().toISOString(),
    };
    state.contactRecords = {
      ...state.contactRecords,
      [coordination.coordinationId]: [
        ...(state.contactRecords[coordination.coordinationId] ?? []),
        record,
      ],
    };
    return HttpResponse.json(record, { status: 201 });
  }),
];
