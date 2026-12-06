import { http, HttpResponse } from "msw";
import type { RequestHandler } from "msw";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockOperator, requireMockOps, requireMockStepUp } from "./ops-session";
import { isMockRepresentative } from "./ops-representative";

const PAID_ROOT = "/api/ops/launch-paid-promotion-policies";
const SPECIAL_ROOT = "/api/ops/special-promotion-issuance";
const PAID_ACTIONS = ["SCHEDULE", "REVISE", "PAUSE", "RESUME", "EXTEND", "END"];
const PLAN_ORDER = ["PERSONAL", "PRO", "BUSINESS"];
const PROGRAM = "LAUNCH_PAID_DEC_2026";

type PaidTerms = {
  programCode: string;
  action: string;
  effectiveAt: string;
  applicationStartsAt: string;
  applicationEndsAt: string;
  firstPaymentDiscountPercent: number;
  freeMonthsAfterFirstPayment: number;
  eligiblePlanCodes: string[];
  capacity: number | null;
  firstPaymentDeadlineAt: string | null;
  excludeSpecialTargets: boolean;
  publicVisible: boolean;
  publicTitle: string | null;
  publicDescription: string | null;
  internalDescription: string | null;
  evidenceReference: string;
};

type MockPaidPolicy = PaidTerms & {
  id: number;
  status: "PROPOSED" | "APPROVED";
  proposedAt: string;
  approvedAt: string | null;
  proposedByOperatorId: number | null;
  approvedByOperatorId: number | null;
};

type MockIssuanceRevision = {
  id: number;
  programCode: string;
  action: "PAUSE" | "RESUME";
  effectiveAt: string;
  evidenceReference: string;
  internalDescription: string | null;
  proposedAt: string;
  approvedAt: string | null;
  proposedByOperatorId: number | null;
  approvedByOperatorId: number | null;
};

type MockContract = {
  contractId: string;
  officeId: number;
  state: "AWAITING" | "PAID" | "VERIFYING";
  withdrawnAt: string | null;
};

const SEED_TERMS: PaidTerms = {
  programCode: PROGRAM,
  action: "SCHEDULE",
  effectiveAt: "2026-12-06T15:00:00Z",
  applicationStartsAt: "2026-12-06T15:00:00Z",
  applicationEndsAt: "2026-12-31T15:00:00Z",
  firstPaymentDiscountPercent: 50,
  freeMonthsAfterFirstPayment: 3,
  eligiblePlanCodes: [...PLAN_ORDER],
  capacity: null,
  firstPaymentDeadlineAt: null,
  excludeSpecialTargets: true,
  publicVisible: true,
  publicTitle: null,
  publicDescription: null,
  internalDescription: null,
  evidenceReference: "seed-launch-paid-1",
};

function seedPolicies(): MockPaidPolicy[] {
  return [
    {
      ...SEED_TERMS,
      id: 1,
      status: "APPROVED",
      proposedAt: "2026-12-06T15:00:00Z",
      approvedAt: "2026-12-06T15:00:00Z",
      proposedByOperatorId: null,
      approvedByOperatorId: null,
    },
    // 다른 운영자가 낸 연장 제안. 결제담당이면 누구나 일반 승인할 수 있다.
    {
      ...SEED_TERMS,
      id: 2,
      action: "EXTEND",
      effectiveAt: "2026-12-20T15:00:00Z",
      applicationEndsAt: "2027-01-15T15:00:00Z",
      evidenceReference: "ops-extend-2026-12",
      status: "PROPOSED",
      proposedAt: "2026-12-07T01:00:00Z",
      approvedAt: null,
      proposedByOperatorId: 2,
      approvedByOperatorId: null,
    },
    // 지금 운영자(1번)가 낸 개정 제안. 대표면 대표 단독 확정, 아니면 다른 운영자의 승인이 필요하다.
    {
      ...SEED_TERMS,
      id: 3,
      action: "REVISE",
      effectiveAt: "2026-12-10T15:00:00Z",
      capacity: 300,
      publicTitle: "출시 기념 첫 달 반값",
      evidenceReference: "ops-revise-2026-12",
      status: "PROPOSED",
      proposedAt: "2026-12-07T02:00:00Z",
      approvedAt: null,
      proposedByOperatorId: 1,
      approvedByOperatorId: null,
    },
  ];
}

function seedRevisions(): MockIssuanceRevision[] {
  return [
    {
      id: 1,
      programCode: "SPECIAL_FREE",
      action: "PAUSE",
      effectiveAt: "2026-12-06T15:00:00Z",
      evidenceReference: "seed-special-pause",
      internalDescription: null,
      proposedAt: "2026-12-06T15:00:00Z",
      approvedAt: "2026-12-06T15:00:00Z",
      proposedByOperatorId: null,
      approvedByOperatorId: null,
    },
    {
      id: 2,
      programCode: "SPECIAL_FREE",
      action: "RESUME",
      effectiveAt: "2027-01-02T00:00:00Z",
      evidenceReference: "ops-special-resume-2027",
      internalDescription: "인터뷰 사무소 추가 모집",
      proposedAt: "2026-12-07T03:00:00Z",
      approvedAt: null,
      proposedByOperatorId: 1,
      approvedByOperatorId: null,
    },
  ];
}

function seedContracts(): MockContract[] {
  return [
    {
      contractId: "11111111-1111-4111-8111-111111111111",
      officeId: 101,
      state: "AWAITING",
      withdrawnAt: null,
    },
    {
      contractId: "22222222-2222-4222-8222-222222222222",
      officeId: 102,
      state: "PAID",
      withdrawnAt: null,
    },
    {
      contractId: "33333333-3333-4333-8333-333333333333",
      officeId: 103,
      state: "VERIFYING",
      withdrawnAt: null,
    },
  ];
}

const state = {
  policies: seedPolicies(),
  revisions: seedRevisions(),
  contracts: seedContracts(),
};

export function resetMockPaidPromotions(): void {
  state.policies = seedPolicies();
  state.revisions = seedRevisions();
  state.contracts = seedContracts();
}

/** 시험에서 정책 기록을 바꿀 때 쓴다. */
export function setMockPaidPolicies(policies: MockPaidPolicy[]): void {
  state.policies = policies;
}

const PROGRAM_PATTERN = /^[A-Z][A-Z0-9_]{2,39}$/;
const EVIDENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

function instant(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString().replace(".000Z", "Z");
}

function text(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return trimmed.length > max ? undefined : trimmed;
}

function readPaidTerms(body: unknown): PaidTerms | null {
  if (typeof body !== "object" || body === null) return null;
  const value = body as Record<string, unknown>;
  const effectiveAt = instant(value.effectiveAt);
  const startsAt = instant(value.applicationStartsAt);
  const endsAt = instant(value.applicationEndsAt);
  const deadline =
    value.firstPaymentDeadlineAt === null ? null : instant(value.firstPaymentDeadlineAt);
  const publicTitle = text(value.publicTitle, 80);
  const publicDescription = text(value.publicDescription, 500);
  const internalDescription = text(value.internalDescription, 1000);
  const capacity = value.capacity ?? null;
  const plans = Array.isArray(value.eligiblePlanCodes) ? value.eligiblePlanCodes.map(String) : [];
  const discount = value.firstPaymentDiscountPercent;
  const months = value.freeMonthsAfterFirstPayment;
  if (
    typeof value.programCode !== "string" ||
    !PROGRAM_PATTERN.test(value.programCode) ||
    typeof value.action !== "string" ||
    !PAID_ACTIONS.includes(value.action) ||
    effectiveAt === null ||
    startsAt === null ||
    endsAt === null ||
    Date.parse(endsAt) <= Date.parse(startsAt) ||
    typeof discount !== "number" ||
    !Number.isInteger(discount) ||
    discount < 1 ||
    discount > 90 ||
    typeof months !== "number" ||
    !Number.isInteger(months) ||
    months < 0 ||
    months > 12 ||
    plans.length === 0 ||
    plans.some((plan) => !PLAN_ORDER.includes(plan)) ||
    (capacity !== null &&
      (typeof capacity !== "number" ||
        !Number.isInteger(capacity) ||
        capacity < 1 ||
        capacity > 100000)) ||
    (value.firstPaymentDeadlineAt !== null &&
      value.firstPaymentDeadlineAt !== undefined &&
      (deadline === null || Date.parse(deadline) < Date.parse(endsAt))) ||
    typeof value.evidenceReference !== "string" ||
    !EVIDENCE_PATTERN.test(value.evidenceReference) ||
    publicTitle === undefined ||
    publicDescription === undefined ||
    internalDescription === undefined
  ) {
    return null;
  }
  return {
    programCode: value.programCode,
    action: value.action,
    effectiveAt,
    applicationStartsAt: startsAt,
    applicationEndsAt: endsAt,
    firstPaymentDiscountPercent: discount,
    freeMonthsAfterFirstPayment: months,
    eligiblePlanCodes: PLAN_ORDER.filter((plan) => plans.includes(plan)),
    capacity: capacity as number | null,
    firstPaymentDeadlineAt: value.firstPaymentDeadlineAt ? deadline : null,
    excludeSpecialTargets: value.excludeSpecialTargets === true,
    publicVisible: value.publicVisible === true,
    publicTitle,
    publicDescription,
    internalDescription,
    evidenceReference: value.evidenceReference,
  };
}

function samePaidTerms(a: PaidTerms, b: PaidTerms): boolean {
  const time = (value: string | null) => (value === null ? null : Date.parse(value));
  return (
    a.programCode === b.programCode &&
    a.action === b.action &&
    time(a.effectiveAt) === time(b.effectiveAt) &&
    time(a.applicationStartsAt) === time(b.applicationStartsAt) &&
    time(a.applicationEndsAt) === time(b.applicationEndsAt) &&
    a.firstPaymentDiscountPercent === b.firstPaymentDiscountPercent &&
    a.freeMonthsAfterFirstPayment === b.freeMonthsAfterFirstPayment &&
    a.eligiblePlanCodes.join(",") === b.eligiblePlanCodes.join(",") &&
    a.capacity === b.capacity &&
    time(a.firstPaymentDeadlineAt) === time(b.firstPaymentDeadlineAt) &&
    a.excludeSpecialTargets === b.excludeSpecialTargets &&
    a.publicVisible === b.publicVisible &&
    a.publicTitle === b.publicTitle &&
    a.publicDescription === b.publicDescription &&
    a.internalDescription === b.internalDescription &&
    a.evidenceReference === b.evidenceReference
  );
}

function currentPolicy(now: number): MockPaidPolicy | null {
  return (
    state.policies
      .filter((row) => row.approvedAt !== null && Date.parse(row.effectiveAt) <= now)
      .sort((a, b) => b.id - a.id)[0] ?? null
  );
}

function programStatus(current: MockPaidPolicy | null, now: number): string {
  if (!current) {
    return state.policies.some((row) => row.approvedAt !== null) ? "SCHEDULED" : "NOT_SCHEDULED";
  }
  if (current.action === "PAUSE") return "PAUSED";
  if (current.action === "END") return "ENDED";
  if (now < Date.parse(current.applicationStartsAt)) return "SCHEDULED";
  if (now >= Date.parse(current.applicationEndsAt)) return "CLOSED";
  return "OPEN";
}

/** 결정자가 제안자와 같으면 대표만 단독 승인할 수 있다. 제안자 기록이 없으면 누구도 승인하지 못한다. */
function approvalAllowed(proposer: number | null): boolean {
  if (proposer === null) return false;
  return proposer !== getMockOperator()?.operatorId || isMockRepresentative();
}

function issuancePaused(at: number): boolean {
  const latest = state.revisions
    .filter((row) => row.approvedAt !== null && Date.parse(row.effectiveAt) <= at)
    .sort((a, b) => b.id - a.id)[0];
  return latest?.action === "PAUSE";
}

function readRevision(body: unknown) {
  if (typeof body !== "object" || body === null) return null;
  const value = body as Record<string, unknown>;
  const effectiveAt = instant(value.effectiveAt);
  const description = text(value.internalDescription, 1000);
  if (
    (value.action !== "PAUSE" && value.action !== "RESUME") ||
    effectiveAt === null ||
    typeof value.evidenceReference !== "string" ||
    !EVIDENCE_PATTERN.test(value.evidenceReference) ||
    description === undefined
  ) {
    return null;
  }
  return {
    action: value.action as "PAUSE" | "RESUME",
    effectiveAt,
    evidenceReference: value.evidenceReference,
    internalDescription: description,
  };
}

export const opsPaidPromotionHandlers: RequestHandler[] = [
  http.get(PAID_ROOT, () => {
    const rejected = requireMockOps(["OPS", "BILLING"]);
    if (rejected) return rejected;
    const actor = getMockOperator();
    const billing = actor?.roles.includes("BILLING") ?? false;
    const now = Date.now();
    const current = currentPolicy(now);
    const remaining = current?.capacity ?? null;
    return HttpResponse.json(
      {
        programCode: PROGRAM,
        currentStatus: programStatus(current, now),
        remainingCapacity: remaining === null ? null : Math.max(0, remaining - 12),
        current,
        revisions: state.policies
          .filter(
            (row) =>
              row.approvedAt !== null || billing || row.proposedByOperatorId === actor?.operatorId,
          )
          .sort((a, b) => b.id - a.id),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }),

  http.get(`${PAID_ROOT}/:id/issuance`, ({ params }) => {
    const rejected = requireMockOps(["OPS", "BILLING"]);
    if (rejected) return rejected;
    const policy = state.policies.find((row) => String(row.id) === String(params.id));
    if (!policy) return mockErrors.notFound();
    if (policy.approvedAt === null) {
      return errorResponse(409, "INVALID_TRANSITION", "승인된 개정만 조회할 수 있습니다.");
    }
    const withdrawn = state.contracts.filter((row) => row.withdrawnAt !== null).length;
    return HttpResponse.json({
      policyId: policy.id,
      programCode: policy.programCode,
      capacity: policy.capacity,
      remainingCapacity: policy.capacity === null ? null : Math.max(0, policy.capacity - 12),
      claimed: 12,
      firstPaid: 7,
      awaitingFirstPayment: 4 - withdrawn,
      firstPaymentRevenueWon: 196500,
      discountTotalWon: 196500,
      freeBenefitTotalWon: 1179000,
      normalRenewalRevenueWon: 0,
      withdrawn: 1 + withdrawn,
      unresolvedBenefitFailures: 0,
      plans: [
        { planCode: "PERSONAL", claimed: 5, firstPaid: 3 },
        { planCode: "PRO", claimed: 4, firstPaid: 3 },
        { planCode: "BUSINESS", claimed: 3, firstPaid: 1 },
      ],
    });
  }),

  http.post(PAID_ROOT, async ({ request }) => {
    const rejected = requireMockOps(["OPS"]);
    if (rejected) return rejected;
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const terms = readPaidTerms(await request.json().catch(() => null));
    if (!terms) return mockErrors.validation([{ field: "action", message: "값을 확인해 주세요." }]);
    const created: MockPaidPolicy = {
      ...terms,
      id: Math.max(0, ...state.policies.map((row) => row.id)) + 1,
      status: "PROPOSED",
      proposedAt: new Date().toISOString(),
      approvedAt: null,
      proposedByOperatorId: getMockOperator()?.operatorId ?? null,
      approvedByOperatorId: null,
    };
    state.policies = [...state.policies, created];
    return HttpResponse.json(created, { status: 201 });
  }),

  http.post(`${PAID_ROOT}/:id/approve`, async ({ request, params }) => {
    const rejected = requireMockOps(["BILLING"]);
    if (rejected) return rejected;
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const terms = readPaidTerms(await request.json().catch(() => null));
    if (!terms) return mockErrors.validation([{ field: "action", message: "값을 확인해 주세요." }]);
    const draft = state.policies.find((row) => String(row.id) === String(params.id));
    if (!draft) return mockErrors.notFound();
    if (!approvalAllowed(draft.proposedByOperatorId)) {
      return errorResponse(
        403,
        "SELF_APPROVAL_FORBIDDEN",
        "본인이 제안한 건은 승인할 수 없습니다.",
      );
    }
    if (draft.status !== "PROPOSED") {
      return errorResponse(409, "INVALID_TRANSITION", "이미 처리된 제안입니다.");
    }
    if (!samePaidTerms(draft, terms)) {
      return errorResponse(409, "APPROVAL_INVALIDATED", "제안 내용과 일치하지 않습니다.");
    }
    const approved: MockPaidPolicy = {
      ...draft,
      status: "APPROVED",
      approvedAt: new Date().toISOString(),
      approvedByOperatorId: getMockOperator()?.operatorId ?? null,
    };
    state.policies = state.policies.map((row) => (row.id === approved.id ? approved : row));
    return HttpResponse.json(approved);
  }),

  http.post(`${PAID_ROOT}/contracts/:contractId/withdraw`, async ({ request, params }) => {
    const rejected = requireMockOps(["BILLING"]);
    if (rejected) return rejected;
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const body: unknown = await request.json().catch(() => null);
    const note =
      typeof body === "object" && body !== null && "note" in body && typeof body.note === "string"
        ? body.note.trim()
        : "";
    if (note === "" || note.length > 500) {
      return mockErrors.validation([{ field: "note", message: "사유를 입력해 주세요." }]);
    }
    const contract = state.contracts.find(
      (row) => row.contractId === String(params.contractId).toLowerCase(),
    );
    if (!contract) return mockErrors.notFound();
    if (contract.withdrawnAt) {
      return HttpResponse.json({
        contractId: contract.contractId,
        officeId: contract.officeId,
        withdrawnAt: contract.withdrawnAt,
        newlyWithdrawn: false,
      });
    }
    if (contract.state === "PAID") {
      return errorResponse(409, "INVALID_TRANSITION", "이미 첫 결제가 승인된 계약입니다.");
    }
    if (contract.state === "VERIFYING") {
      return errorResponse(409, "PAYMENT_VERIFYING", "결제를 확인하는 중입니다.");
    }
    contract.withdrawnAt = new Date().toISOString();
    return HttpResponse.json({
      contractId: contract.contractId,
      officeId: contract.officeId,
      withdrawnAt: contract.withdrawnAt,
      newlyWithdrawn: true,
    });
  }),

  http.get(SPECIAL_ROOT, () => {
    const rejected = requireMockOps(["OPS", "BILLING"]);
    if (rejected) return rejected;
    return HttpResponse.json({
      programCode: "SPECIAL_FREE",
      paused: issuancePaused(Date.now()),
      revisions: [...state.revisions].sort((a, b) => b.id - a.id),
    });
  }),

  http.post(SPECIAL_ROOT, async ({ request }) => {
    const rejected = requireMockOps(["OPS"]);
    if (rejected) return rejected;
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const input = readRevision(await request.json().catch(() => null));
    if (!input) return mockErrors.validation([{ field: "action", message: "값을 확인해 주세요." }]);
    const created: MockIssuanceRevision = {
      id: Math.max(0, ...state.revisions.map((row) => row.id)) + 1,
      programCode: "SPECIAL_FREE",
      ...input,
      proposedAt: new Date().toISOString(),
      approvedAt: null,
      proposedByOperatorId: getMockOperator()?.operatorId ?? null,
      approvedByOperatorId: null,
    };
    state.revisions = [...state.revisions, created];
    return HttpResponse.json(created, { status: 201 });
  }),

  http.post(`${SPECIAL_ROOT}/:id/approve`, async ({ request, params }) => {
    const rejected = requireMockOps(["BILLING"]);
    if (rejected) return rejected;
    const stepUp = requireMockStepUp();
    if (stepUp) return stepUp;
    const input = readRevision(await request.json().catch(() => null));
    if (!input) return mockErrors.validation([{ field: "action", message: "값을 확인해 주세요." }]);
    const draft = state.revisions.find((row) => String(row.id) === String(params.id));
    if (!draft) return mockErrors.notFound();
    if (!approvalAllowed(draft.proposedByOperatorId)) {
      return errorResponse(
        403,
        "SELF_APPROVAL_FORBIDDEN",
        "본인이 제안한 건은 승인할 수 없습니다.",
      );
    }
    if (draft.approvedAt !== null) {
      return errorResponse(409, "INVALID_TRANSITION", "이미 처리된 제안입니다.");
    }
    if (
      draft.action !== input.action ||
      Date.parse(draft.effectiveAt) !== Date.parse(input.effectiveAt) ||
      draft.evidenceReference !== input.evidenceReference ||
      draft.internalDescription !== input.internalDescription
    ) {
      return errorResponse(409, "APPROVAL_INVALIDATED", "제안 내용과 일치하지 않습니다.");
    }
    const effective = Math.max(Date.parse(draft.effectiveAt), Date.now());
    if ((draft.action === "PAUSE") === issuancePaused(effective)) {
      return errorResponse(409, "INVALID_TRANSITION", "이미 같은 상태입니다.");
    }
    const approved: MockIssuanceRevision = {
      ...draft,
      approvedAt: new Date().toISOString(),
      approvedByOperatorId: getMockOperator()?.operatorId ?? null,
    };
    state.revisions = state.revisions.map((row) => (row.id === approved.id ? approved : row));
    return HttpResponse.json(approved);
  }),
];
