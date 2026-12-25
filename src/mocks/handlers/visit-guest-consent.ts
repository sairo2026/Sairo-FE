import { HttpResponse } from "msw";
import { guestLinkHttp as http } from "@/mocks/guest-link-http";
import type {
  GuestConsentPurposeCode,
  GuestConsentPurposeState,
  GuestConsentStatus,
} from "@/lib/api/contracts/visit.schema";
import { errorResponse } from "../error-responses";
import { MOCK_CUSTOMER_EXPIRED_TOKEN, MOCK_CUSTOMER_NOTICE_VERSION } from "./visit-follow";

/**
 * 비회원 고객 선택 동의 모의 서버. 서버 플래그가 꺼진 상태(enabled=false)가 기본이라
 * 시험이 켜기 전에는 동의 화면이 보이지 않고, 데모에서 가짜 동의 기록이 생기지 않는다.
 */
export const MOCK_GUEST_CONSENT_MISSING_TOKEN = "customer-missing-0000001";
const NOW = "2026-11-10T09:00:00+09:00";

type PurposeKey = GuestConsentPurposeCode;
type MockPurpose = { state: GuestConsentPurposeState["state"]; recordedAt: string | null };
type MockReceipt = {
  requestType: string;
  receivedAt: string;
  status: "RECEIVED" | "CONVERTED" | "CLOSED";
};

export type GuestConsentMockState = {
  enabled: boolean;
  gateEnforced: boolean;
  noticeVersion: string;
  purposes: Record<PurposeKey, MockPurpose>;
  /**
   * 필수 동의(고객 방문 조율). null이면 서버가 필수 동의를 받지 않는 지금의 운영과 같다.
   * 가정: 목적 코드와 문구는 BE 스키마 확정 전의 시험용 값이다.
   */
  required: MockPurpose | null;
  /** 접수 확인 코드별 요청. 모의 서버 메모리에만 있다. */
  receipts: Record<string, MockReceipt>;
  /** 비밀번호 같은 실제 값이 아니라 시험용 순번이다. */
  receiptSeq: number;
  /** 동의 철회로 비운 기본 방문 선호를 시험이 확인할 수 있게 센다. */
  preferenceClearedCount: number;
};

const COPY: Record<PurposeKey, { version: string; text: string }> = {
  CUSTOMER_EMAIL_VERIFICATION: {
    version: "GUEST-EMAIL-COPY-C1",
    text: "방문 조율 사무소가 등록한 내 이메일로 인증번호를 받는 데 동의합니다. (선택) 동의하지 않아도 방문 일정 응답은 할 수 있습니다.",
  },
  CUSTOMER_DEFAULT_VISIT_PREFERENCE: {
    version: "GUEST-PREF-COPY-C1",
    text: "자주 쓰는 방문 시간과 조건을 저장해 다음 방문 조율에 불러오는 데 동의합니다(선택).",
  },
};

function initialState(): GuestConsentMockState {
  return {
    enabled: false,
    gateEnforced: false,
    noticeVersion: MOCK_CUSTOMER_NOTICE_VERSION,
    purposes: {
      CUSTOMER_EMAIL_VERIFICATION: { state: "NOT_CONSENTED", recordedAt: null },
      CUSTOMER_DEFAULT_VISIT_PREFERENCE: { state: "NOT_CONSENTED", recordedAt: null },
    },
    required: null,
    receipts: {},
    receiptSeq: 0,
    preferenceClearedCount: 0,
  };
}

export const MOCK_REQUIRED_CUSTOMER_CONSENT = {
  purposeCode: "CUSTOMER_VISIT_COORDINATION",
  version: "GUEST-VISIT-COPY-TEST1",
  text: "방문 일정 조율을 위해 개인정보를 수집·이용하는 데 동의합니다. (필수)\n받는 항목: 방문 가능한 시간\n동의하지 않으면 이 링크로 시간을 입력할 수 없습니다.",
} as const;

function requiredPurpose(): GuestConsentPurposeState[] {
  if (!state.required) return [];
  return [
    {
      purposeCode: MOCK_REQUIRED_CUSTOMER_CONSENT.purposeCode,
      requirement: "REQUIRED",
      state: state.required.state,
      effective: state.required.state === "CONSENTED",
      copy: {
        version: MOCK_REQUIRED_CUSTOMER_CONSENT.version,
        status: "INTERNAL_CONFIRMED",
        text: MOCK_REQUIRED_CUSTOMER_CONSENT.text,
        sha256: "1".repeat(64),
      },
      providerListVersion: null,
      providerScope: "NONE",
      recordedAt: state.required.recordedAt,
    },
  ];
}

let state = initialState();

export function resetMockGuestConsent(): void {
  state = initialState();
}

export function getMockGuestConsent(): GuestConsentMockState {
  return state;
}

export function setMockGuestConsent(partial: Partial<GuestConsentMockState>): void {
  state = { ...state, ...partial };
}

export function setMockGuestPurpose(code: PurposeKey, purpose: MockPurpose): void {
  state = { ...state, purposes: { ...state.purposes, [code]: purpose } };
}

/** 접수 확인 코드를 만든다. 기능이 꺼져 있으면 만들지 않는다(응답에 키 자체가 없다). */
export function issueMockReceiptCode(requestType: string): string | undefined {
  if (!state.enabled) return undefined;
  state.receiptSeq += 1;
  const code = `mock-receipt-${String(state.receiptSeq).padStart(4, "0")}-abcdef0123456789`;
  state.receipts[code] = { requestType, receivedAt: NOW, status: "RECEIVED" };
  return code;
}

function buildStatus(): GuestConsentStatus {
  if (!state.enabled) {
    return {
      enabled: false,
      customerEmailGateEnforced: state.gateEnforced,
      noticeVersion: state.noticeVersion,
      purposes: requiredPurpose(),
    };
  }
  const codes = Object.keys(COPY) as PurposeKey[];
  return {
    enabled: true,
    customerEmailGateEnforced: state.gateEnforced,
    noticeVersion: state.noticeVersion,
    purposes: [
      ...requiredPurpose(),
      ...codes.map((code) => ({
        purposeCode: code,
        requirement: "OPTIONAL",
        state: state.purposes[code].state,
        effective: state.purposes[code].state === "CONSENTED",
        copy: {
          version: COPY[code].version,
          status: "INTERNAL_CONFIRMED",
          text: COPY[code].text,
          sha256: "0".repeat(64),
        },
        providerListVersion: null,
        providerScope:
          code === "CUSTOMER_EMAIL_VERIFICATION" ? "OFFICE_CUSTOMER_EMAIL_ONLY" : "NONE",
        recordedAt: state.purposes[code].recordedAt,
      })),
    ],
  };
}

function linkProblem(token: string | readonly string[] | undefined, requireUnexpired: boolean) {
  if (token === MOCK_GUEST_CONSENT_MISSING_TOKEN) {
    return errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "링크를 찾을 수 없습니다.");
  }
  if (requireUnexpired && token === MOCK_CUSTOMER_EXPIRED_TOKEN) {
    return errorResponse(404, "PUBLIC_LINK_EXPIRED", "링크가 만료되었습니다.");
  }
  return null;
}

function invalid() {
  return errorResponse(400, "INVALID_REQUEST", "요청이 올바르지 않습니다.");
}

const NO_STORE = { "Cache-Control": "no-store" };

export const visitGuestConsentHandlers = [
  http.get("/api/public/customer-visit-links/:token/consents", ({ params }) => {
    const problem = linkProblem(params.token, false);
    if (problem) return problem;
    return HttpResponse.json(buildStatus(), { headers: NO_STORE });
  }),

  http.post("/api/public/customer-visit-links/:token/consents", async ({ params, request }) => {
    if (!state.enabled)
      return errorResponse(403, "FEATURE_NOT_OPEN", "현재 이용할 수 없는 기능입니다.");
    const body = (await request.json()) as {
      noticeVersion?: string;
      copyVersion?: string;
      purposeCodes?: string[];
    };
    if (
      !Array.isArray(body.purposeCodes) ||
      body.purposeCodes.length === 0 ||
      body.purposeCodes.some((code) => code !== "CUSTOMER_EMAIL_VERIFICATION")
    ) {
      return invalid();
    }
    const problem = linkProblem(params.token, true);
    if (problem) return problem;
    if (
      body.noticeVersion !== state.noticeVersion ||
      body.copyVersion !== COPY.CUSTOMER_EMAIL_VERIFICATION.version
    ) {
      return errorResponse(409, "NOTICE_VERSION_CHANGED", "안내 버전이 바뀌었습니다.");
    }
    const changed = state.purposes.CUSTOMER_EMAIL_VERIFICATION.state !== "CONSENTED";
    if (changed)
      setMockGuestPurpose("CUSTOMER_EMAIL_VERIFICATION", { state: "CONSENTED", recordedAt: NOW });
    return HttpResponse.json({ changed, status: buildStatus() }, { headers: NO_STORE });
  }),

  http.post(
    "/api/public/customer-visit-links/:token/consents/withdrawals",
    async ({ params, request }) => {
      const body = (await request.json()) as { purposeCodes?: string[] };
      const known = [...Object.keys(COPY), MOCK_REQUIRED_CUSTOMER_CONSENT.purposeCode];
      if (
        !Array.isArray(body.purposeCodes) ||
        body.purposeCodes.length === 0 ||
        body.purposeCodes.some((code) => !known.includes(code))
      ) {
        return invalid();
      }
      const problem = linkProblem(params.token, false);
      if (problem) return problem;
      let changed = false;
      if (
        state.required &&
        body.purposeCodes.includes(MOCK_REQUIRED_CUSTOMER_CONSENT.purposeCode) &&
        (state.required.state === "CONSENTED" || state.required.state === "RECONSENT_REQUIRED")
      ) {
        state.required = { state: "WITHDRAWN", recordedAt: NOW };
        changed = true;
      }
      for (const code of body.purposeCodes.filter((item) => item in COPY) as PurposeKey[]) {
        const current = state.purposes[code].state;
        if (current === "CONSENTED" || current === "RECONSENT_REQUIRED") {
          setMockGuestPurpose(code, { state: "WITHDRAWN", recordedAt: NOW });
          if (code === "CUSTOMER_DEFAULT_VISIT_PREFERENCE") state.preferenceClearedCount += 1;
          changed = true;
        }
      }
      return HttpResponse.json({ changed, status: buildStatus() }, { headers: NO_STORE });
    },
  ),

  http.post("/api/public/privacy-intakes/status", async ({ request }) => {
    if (!state.enabled)
      return errorResponse(403, "FEATURE_NOT_OPEN", "현재 이용할 수 없는 기능입니다.");
    const body = (await request.json()) as { receiptCode?: string };
    const receipt =
      typeof body.receiptCode === "string" ? state.receipts[body.receiptCode] : undefined;
    if (!receipt) return errorResponse(404, "RESOURCE_NOT_FOUND", "접수를 찾을 수 없습니다.");
    return HttpResponse.json(
      {
        requestType: receipt.requestType,
        status: receipt.status,
        verificationStatus: "PENDING",
        officeName: "사이로 공인중개사사무소",
        receivedAt: receipt.receivedAt,
        resultDueAt: "2026-11-20T09:00:00+09:00",
        closedAt: null,
      },
      { headers: NO_STORE },
    );
  }),
];
