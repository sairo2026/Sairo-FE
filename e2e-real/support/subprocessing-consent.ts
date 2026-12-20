import type { APIRequestContext, Browser, Page } from "@playwright/test";
import { expect } from "./test";
import { publishConsentDocuments, type EvidenceLog } from "./consent-docs";
import { pageApi } from "./flows";

const CONSENT_PATH = "/api/offices/current/subprocessing-consent";

type ConsentState = {
  enabled: boolean;
  open: boolean;
  restricted: boolean;
  canManage: boolean;
  current?: { noticeVersion: string; providerListVersion: string };
  copy: { version: string };
  purposes: { requirement: string; purposeCode: string }[];
};

/**
 * 고객 자료를 올리기 전에 로그인한 사무소의 필수 재위탁 동의를 받는다(업무 여정 29와 같은 절차).
 * 격리 BE에서 동의 기능이 켜져 있으면 FE는 동의 전 업로드를 막으므로, 측정 전에 실제 동의 화면이 쓰는 API로 동의한다.
 */
export async function ensureSubprocessingConsent(
  page: Page,
  browser: Browser,
  request: APIRequestContext,
  version: string,
  evidence: EvidenceLog,
) {
  const read = () => pageApi<ConsentState>(page, "GET", CONSENT_PATH);
  let consent = await read();
  expect(consent.status).toBe(200);
  if (!consent.body.enabled) return;
  // 이 사무소가 이미 필수 동의를 마쳤으면(앞선 여정) 다시 동의하지 않는다.
  if (consent.body.open && !consent.body.restricted) return;
  // open은 동의 기준 문서가 게시되어 동의를 받을 수 있는 상태다. 아니면 격리 운영자가 문서를 게시한다.
  if (!consent.body.open) {
    await publishConsentDocuments(
      browser,
      request,
      {
        version,
        noticeFirstLine: "대규모 측정용 처리위탁 안내",
        providerFirstLine: "대규모 측정용 수탁사 목록",
      },
      evidence,
    );
    consent = await read();
    expect(consent.status).toBe(200);
  }
  expect(consent.body.open).toBe(true);
  expect(consent.body.canManage).toBe(true);
  const { current, copy, purposes } = consent.body;
  if (!current) throw new Error("The isolated consent documents are not active");
  const purposeCodes = purposes
    .filter((purpose) => purpose.requirement === "REQUIRED")
    .map((purpose) => purpose.purposeCode);
  expect(purposeCodes.length).toBeGreaterThan(0);
  const saved = await pageApi(page, "POST", CONSENT_PATH, {
    noticeVersion: current.noticeVersion,
    providerListVersion: current.providerListVersion,
    copyVersion: copy.version,
    purposeCodes,
  });
  expect(saved.status).toBe(200);
  const after = await read();
  expect(after.body.restricted).toBe(false);
}
