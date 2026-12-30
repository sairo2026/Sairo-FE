import { http, HttpResponse } from "msw";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockAuthContext } from "./auth";
import { getMockOfficeState, setMockOfficeState } from "./office";

/** 계약 일정 알림 시점의 모의 응답. 기본은 꺼진 서버다. 만기 값은 기존 만기 알림 설정과 같은 값을 쓴다. */
const DEFAULTS: Record<string, number[]> = {
  LEASE_EXPIRY: [90, 30, 7],
  INTERIM: [7, 1],
  BALANCE: [7, 1],
  MOVE_IN: [7, 1],
};

let isEnabled = false;
let custom: Record<string, number[] | null> = {};

export function resetMockContractNotices(): void {
  isEnabled = false;
  custom = {};
}

export function enableMockContractNotices(): void {
  isEnabled = true;
}

function savedOf(kind: string): number[] | null {
  return kind === "LEASE_EXPIRY"
    ? getMockOfficeState().expiryNoticeLeadDays
    : (custom[kind] ?? null);
}

function body() {
  return {
    enabled: isEnabled,
    items: Object.entries(DEFAULTS).map(([kind, defaultLeadDays]) => {
      const leadDays = savedOf(kind) ?? defaultLeadDays;
      const isExpiry = kind === "LEASE_EXPIRY";
      return {
        kind,
        category: "CONVENIENCE",
        leadDays,
        defaultLeadDays,
        custom: savedOf(kind) !== null,
        active: leadDays.length > 0,
        minItems: isExpiry ? 1 : 0,
        maxItems: 6,
        maxLeadDays: isExpiry ? 365 : 90,
        changedAt: null,
      };
    }),
    statutoryDeadlines: [
      {
        kind: "LEASE_RENEWAL_NOTICE",
        category: "STATUTORY",
        configurable: false,
        basisDefined: false,
        leadDays: null,
      },
    ],
  };
}

export const contractNoticeHandlers = [
  http.get("/api/offices/current/contract-notice-timings", () =>
    getMockAuthContext()?.role === "DEPUTY" ? mockErrors.forbidden() : HttpResponse.json(body()),
  ),

  http.put("/api/offices/current/contract-notice-timings/:kind", async ({ params, request }) => {
    if (getMockAuthContext()?.role !== "OWNER") return mockErrors.forbidden();
    if (!isEnabled) {
      return errorResponse(403, "FEATURE_NOT_OPEN", "아직 열리지 않은 기능입니다.");
    }
    const item = body().items.find((entry) => entry.kind === params.kind);
    const { leadDays } = (await request.json()) as { leadDays: number[] | null };
    if (!item) {
      return mockErrors.validation([
        { field: "kind", code: "NOT_ALLOWED", message: "바꿀 수 없는 알림입니다." },
      ]);
    }
    if (
      leadDays !== null &&
      (leadDays.length < item.minItems ||
        leadDays.length > item.maxItems ||
        leadDays.some((day) => day < 1 || day > item.maxLeadDays))
    ) {
      return mockErrors.validation([
        { field: "leadDays", code: "OUT_OF_RANGE", message: "알림 시점을 확인해 주세요." },
      ]);
    }
    const sorted = leadDays && [...leadDays].sort((a, b) => b - a);
    if (item.kind === "LEASE_EXPIRY") setMockOfficeState({ expiryNoticeLeadDays: sorted });
    else custom = { ...custom, [item.kind]: sorted };
    return HttpResponse.json(body());
  }),
];
