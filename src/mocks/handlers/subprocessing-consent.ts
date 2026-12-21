import { http, HttpResponse } from "msw";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockAuthContext } from "./auth";

/**
 * 사무소 대표 재위탁 동의 모의 서버.
 * 서버 기능이 기본으로 꺼져 있으므로 기본값은 enabled=false다. 시연·일반 모의 화면에는 어떤 동의 화면도 나오지 않고,
 * 시험에서만 setMockSubprocessing으로 켠다. 아래 문서 본문과 문구는 시험용 값이며 실제 서비스 문구가 아니다.
 */

const REQUIRED_CODE = "SERVICE_INFRA";
const OPTIONAL_CODE = "CUSTOMER_EMAIL_VERIFICATION";
const LABELS: Record<string, string> = {
  [REQUIRED_CODE]: "시험용 필수 체크 문구",
  [OPTIONAL_CODE]: "시험용 선택 체크 문구",
};
const REQUIREMENT: Record<string, string> = {
  [REQUIRED_CODE]: "REQUIRED",
  [OPTIONAL_CODE]: "OPTIONAL",
};

type MockEvent = {
  id: number;
  purposeCode: string;
  requirementType: string;
  eventType: "CONSENT" | "WITHDRAWAL";
  noticeVersion: string;
  providerListVersion: string;
  copyVersion: string;
  recordedByMembershipId: number;
  recordedByName: string;
  recordedAt: string;
};

export type MockSubprocessingState = {
  enabled: boolean;
  open: boolean;
  customerEmailGateEnforced: boolean;
  graceEndsOn: string | null;
  graceActive: boolean;
  postGracePolicy: string;
  /** true면 필수 동의가 없는 동안 서버가 새 개인정보 저장 제한 중(restricted=true)이라고 내려 준다. */
  restrictionActive: boolean;
  effectiveOn: string | null;
  copyStatus: string;
  copyVersion: string;
  noticeVersion: string;
  providerListVersion: string;
  events: MockEvent[];
  nextId: number;
};

function initialState(): MockSubprocessingState {
  return {
    enabled: false,
    open: true,
    customerEmailGateEnforced: false,
    graceEndsOn: null,
    graceActive: false,
    postGracePolicy: "UNDECIDED",
    restrictionActive: false,
    effectiveOn: null,
    copyStatus: "CANDIDATE_UNAPPROVED",
    copyVersion: "TEST-COPY-1",
    noticeVersion: "N1",
    providerListVersion: "P1",
    events: [],
    nextId: 1,
  };
}

const state: MockSubprocessingState = initialState();

export function setMockSubprocessing(patch: Partial<MockSubprocessingState>) {
  Object.assign(state, patch);
}

export function resetMockSubprocessing() {
  Object.assign(state, initialState());
}

export function getMockSubprocessing(): Readonly<MockSubprocessingState> {
  return state;
}

function isOwner() {
  return getMockAuthContext()?.role === "OWNER";
}

function latest(code: string) {
  return state.events.find((event) => event.purposeCode === code);
}

function isEffectiveConsent(event: MockEvent | undefined) {
  return (
    event !== undefined &&
    event.eventType === "CONSENT" &&
    event.copyVersion === state.copyVersion &&
    event.noticeVersion === state.noticeVersion &&
    event.providerListVersion === state.providerListVersion
  );
}

function buildStatus() {
  const usable = state.enabled && state.open;
  const requiredEffective = usable && isEffectiveConsent(latest(REQUIRED_CODE));
  const owner = isOwner();
  const purposes = [REQUIRED_CODE, OPTIONAL_CODE].map((code) => {
    const event = latest(code);
    const stateName = !event
      ? "NOT_CONSENTED"
      : event.eventType === "WITHDRAWAL"
        ? "WITHDRAWN"
        : isEffectiveConsent(event)
          ? "CONSENTED"
          : "RECONSENT_REQUIRED";
    return {
      purposeCode: code,
      requirement: REQUIREMENT[code],
      label: LABELS[code],
      state: stateName,
      effective:
        usable && stateName === "CONSENTED" && (code === REQUIRED_CODE || requiredEffective),
      consentedNoticeVersion: event?.noticeVersion ?? null,
      consentedProviderListVersion: event?.providerListVersion ?? null,
      recordedAt: event?.recordedAt ?? null,
      recordedByName: owner ? (event?.recordedByName ?? null) : null,
    };
  });
  return {
    enabled: state.enabled,
    open: state.enabled && state.open,
    customerEmailGateEnforced: state.customerEmailGateEnforced,
    graceEndsOn: state.graceEndsOn,
    graceActive: state.graceActive,
    postGracePolicy: state.postGracePolicy,
    // 기능이 꺼졌거나 아직 열리지 않은 상태에서도 서버는 제한 중(restricted=true)이라고 알린다.
    restricted: state.restrictionActive && !requiredEffective,
    effectiveOn: state.effectiveOn,
    canManage: owner,
    current: state.open
      ? {
          noticeVersion: state.noticeVersion,
          noticeBody: "시험용 처리위탁 안내 본문\n두 번째 줄",
          noticeSha256: "0".repeat(64),
          noticeEffectiveAt: "2026-12-01T00:00:00+09:00",
          providerListVersion: state.providerListVersion,
          providerListBody: "시험용 수탁사 목록 본문",
          providerListSha256: "1".repeat(64),
          providerListEffectiveAt: "2026-12-01T00:00:00+09:00",
        }
      : null,
    copy: { version: state.copyVersion, status: state.copyStatus },
    purposes,
  };
}

function readCodes(body: unknown): string[] | null {
  if (typeof body !== "object" || body === null) return null;
  const codes = (body as { purposeCodes?: unknown }).purposeCodes;
  if (!Array.isArray(codes) || codes.length < 1 || codes.length > 2) return null;
  if (!codes.every((code) => typeof code === "string" && code in LABELS)) return null;
  return codes as string[];
}

function addEvent(code: string, eventType: MockEvent["eventType"], source?: MockEvent) {
  state.events.unshift({
    id: state.nextId,
    purposeCode: code,
    requirementType: REQUIREMENT[code] ?? "OPTIONAL",
    eventType,
    noticeVersion: source?.noticeVersion ?? state.noticeVersion,
    providerListVersion: source?.providerListVersion ?? state.providerListVersion,
    copyVersion: source?.copyVersion ?? state.copyVersion,
    recordedByMembershipId: 1,
    recordedByName: "시험 대표",
    recordedAt: "2026-12-12T10:00:00+09:00",
  });
  state.nextId += 1;
}

export const subprocessingConsentHandlers = [
  http.get("/api/offices/current/subprocessing-consent", () => {
    if (getMockAuthContext() === null) return mockErrors.unauthenticated();
    return HttpResponse.json(buildStatus(), { headers: { "Cache-Control": "no-store" } });
  }),

  http.post("/api/offices/current/subprocessing-consent", async ({ request }) => {
    if (!isOwner()) return mockErrors.forbidden();
    const body = (await request.json()) as {
      noticeVersion?: string;
      providerListVersion?: string;
      copyVersion?: string;
    };
    const codes = readCodes(body);
    if (codes === null) {
      return mockErrors.validation([
        { field: "purposeCodes", message: "목적 코드를 확인해 주세요." },
      ]);
    }
    if (!state.enabled || !state.open) {
      return errorResponse(403, "FEATURE_NOT_OPEN", "지금은 동의를 받지 않습니다.");
    }
    if (
      body.noticeVersion !== state.noticeVersion ||
      body.providerListVersion !== state.providerListVersion ||
      body.copyVersion !== state.copyVersion
    ) {
      return errorResponse(409, "VERSION_CONFLICT", "동의 문서 버전이 바뀌었습니다.");
    }
    const withRequired = codes.includes(REQUIRED_CODE) || isEffectiveConsent(latest(REQUIRED_CODE));
    if (codes.includes(OPTIONAL_CODE) && !withRequired) {
      return mockErrors.validation([
        { field: "purposeCodes", code: "INVALID_VALUE", message: "필수 동의가 먼저 필요합니다." },
      ]);
    }
    let changed = false;
    for (const code of [REQUIRED_CODE, OPTIONAL_CODE]) {
      if (!codes.includes(code) || isEffectiveConsent(latest(code))) continue;
      addEvent(code, "CONSENT");
      changed = true;
    }
    return HttpResponse.json({ changed, status: buildStatus() });
  }),

  http.post("/api/offices/current/subprocessing-consent/withdrawals", async ({ request }) => {
    if (!isOwner()) return mockErrors.forbidden();
    const codes = readCodes(await request.json());
    if (codes === null) {
      return mockErrors.validation([
        { field: "purposeCodes", message: "목적 코드를 확인해 주세요." },
      ]);
    }
    const targets = codes.includes(REQUIRED_CODE) ? [REQUIRED_CODE, OPTIONAL_CODE] : codes;
    let changed = false;
    for (const code of targets) {
      const event = latest(code);
      if (event?.eventType !== "CONSENT") continue;
      addEvent(code, "WITHDRAWAL", event);
      changed = true;
    }
    return HttpResponse.json({ changed, status: buildStatus() });
  }),

  http.get("/api/offices/current/subprocessing-consent/events", () => {
    if (!isOwner()) return mockErrors.forbidden();
    return HttpResponse.json({ items: state.events }, { headers: { "Cache-Control": "no-store" } });
  }),
];
