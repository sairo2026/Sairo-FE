import { http, HttpResponse } from "msw";
import type { RequestHandler } from "msw";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockOperator, requireMockOps, requireMockStepUp } from "./ops-session";

const ROOT = "/api/ops/launch-promotion-policies";
const ACTIONS = ["SCHEDULE", "PAUSE", "RESUME", "END", "EXTEND"];

type MockPolicy = {
  id: number;
  action: string;
  status: "PROPOSED" | "APPROVED";
  effectiveAt: string;
  joinedFrom: string;
  joinedThrough: string;
  freeCalendarMonths: number;
  evidenceReference: string;
  proposedAt: string;
  approvedAt: string | null;
  proposedByOperatorId: number | null;
  approvedByOperatorId: number | null;
};

const SEED: MockPolicy = {
  id: 1,
  action: "SCHEDULE",
  status: "APPROVED",
  effectiveAt: "2026-12-01T00:00:00Z",
  joinedFrom: "2026-12-14",
  joinedThrough: "2027-03-13",
  freeCalendarMonths: 3,
  evidenceReference: "seed-policy-1",
  proposedAt: "2026-12-01T00:00:00Z",
  approvedAt: "2026-12-01T00:00:00Z",
  proposedByOperatorId: null,
  approvedByOperatorId: null,
};

let revisions: MockPolicy[] = [SEED];

export function resetMockLaunchPolicies(): void {
  revisions = [SEED];
}

type Terms = Pick<
  MockPolicy,
  | "action"
  | "effectiveAt"
  | "joinedFrom"
  | "joinedThrough"
  | "freeCalendarMonths"
  | "evidenceReference"
>;

function readTerms(body: unknown): Terms | null {
  if (typeof body !== "object" || body === null) return null;
  const value = body as Record<string, unknown>;
  const months = value.freeCalendarMonths;
  if (
    typeof value.action !== "string" ||
    !ACTIONS.includes(value.action) ||
    typeof value.effectiveAt !== "string" ||
    Number.isNaN(new Date(value.effectiveAt).getTime()) ||
    typeof value.joinedFrom !== "string" ||
    typeof value.joinedThrough !== "string" ||
    value.joinedThrough < value.joinedFrom ||
    typeof months !== "number" ||
    !Number.isInteger(months) ||
    months < 1 ||
    months > 120 ||
    typeof value.evidenceReference !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(value.evidenceReference)
  ) {
    return null;
  }
  return {
    action: value.action,
    effectiveAt: new Date(value.effectiveAt).toISOString(),
    joinedFrom: value.joinedFrom,
    joinedThrough: value.joinedThrough,
    freeCalendarMonths: months,
    evidenceReference: value.evidenceReference,
  };
}

function sameTerms(a: Terms, b: Terms): boolean {
  return (
    a.action === b.action &&
    new Date(a.effectiveAt).getTime() === new Date(b.effectiveAt).getTime() &&
    a.joinedFrom === b.joinedFrom &&
    a.joinedThrough === b.joinedThrough &&
    a.freeCalendarMonths === b.freeCalendarMonths &&
    a.evidenceReference === b.evidenceReference
  );
}

function listFor(actor: number, billing: boolean) {
  const visible = revisions
    .filter((row) => row.approvedAt !== null || billing || row.proposedByOperatorId === actor)
    .sort((a, b) => b.id - a.id);
  const now = Date.now();
  const current =
    revisions
      .filter((row) => row.approvedAt !== null && new Date(row.effectiveAt).getTime() <= now)
      .sort((a, b) => b.id - a.id)[0] ?? null;
  return { current, revisions: visible };
}

export const opsLaunchPolicyHandlers: RequestHandler[] = [
  http.get(ROOT, () => {
    const rejected = requireMockOps(["OPS", "BILLING"]);
    if (rejected) return rejected;
    const actor = getMockOperator();
    return HttpResponse.json(
      listFor(actor?.operatorId ?? 0, actor?.roles.includes("BILLING") ?? false),
    );
  }),

  http.post(ROOT, async ({ request }) => {
    const rejected = requireMockOps(["OPS"]);
    if (rejected) return rejected;
    const terms = readTerms(await request.json().catch(() => null));
    if (!terms) return mockErrors.validation([{ field: "action", message: "값을 확인해 주세요." }]);
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const actor = getMockOperator();
    const created: MockPolicy = {
      id: Math.max(0, ...revisions.map((row) => row.id)) + 1,
      ...terms,
      status: "PROPOSED",
      proposedAt: new Date().toISOString(),
      approvedAt: null,
      proposedByOperatorId: actor?.operatorId ?? null,
      approvedByOperatorId: null,
    };
    revisions = [...revisions, created];
    return HttpResponse.json(created, { status: 201 });
  }),

  http.post(`${ROOT}/:id/approve`, async ({ request, params }) => {
    const rejected = requireMockOps(["BILLING"]);
    if (rejected) return rejected;
    const terms = readTerms(await request.json().catch(() => null));
    if (!terms) return mockErrors.validation([{ field: "action", message: "값을 확인해 주세요." }]);
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const draft = revisions.find((row) => row.id === Number(params.id));
    if (!draft) return mockErrors.notFound();
    const actor = getMockOperator();
    if (draft.proposedByOperatorId === null || draft.proposedByOperatorId === actor?.operatorId) {
      return errorResponse(
        403,
        "SELF_APPROVAL_FORBIDDEN",
        "본인이 제안한 건은 승인할 수 없습니다.",
      );
    }
    if (draft.status !== "PROPOSED") {
      return errorResponse(409, "INVALID_TRANSITION", "이미 처리된 제안입니다.");
    }
    if (!sameTerms(draft, terms)) {
      return errorResponse(409, "APPROVAL_INVALIDATED", "제안 내용과 일치하지 않습니다.");
    }
    const approved: MockPolicy = {
      ...draft,
      status: "APPROVED",
      approvedAt: new Date().toISOString(),
      approvedByOperatorId: actor?.operatorId ?? null,
    };
    revisions = revisions.map((row) => (row.id === approved.id ? approved : row));
    return HttpResponse.json(approved);
  }),
];
