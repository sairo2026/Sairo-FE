import type { APIRequestContext, Browser } from "@playwright/test";
import { expect } from "./test";
import { clockOffsetMs } from "./env";
import { forceCheck } from "./flows";
import { capturedMessage } from "./messages";
import {
  adminSession,
  enrollOperator,
  hasStoredOperator,
  operatorStepUp,
  storedOperatorLogin,
  xsrfHeaders,
} from "./ops";

/** 증거 줄을 남기는 함수. 단계 이름과 HTTP 상태만 받는다. */
export type EvidenceLog = (step: string, status: number | string) => void;

/** 격리 BE에 심사·운영 권한을 가진 합성 운영자를 한 번만 만들어 저장한다. */
export async function prepareOperator(
  browser: Browser,
  request: APIRequestContext,
  name: string,
  roles: string[],
) {
  if (hasStoredOperator(name)) return;
  const recipient = `privacy-${name}@example.com`;
  const admin = await adminSession(browser);
  try {
    await operatorStepUp(admin);
    await admin.page.goto("/ops/operators/invitations");
    await admin.page.getByLabel("이름", { exact: true }).fill(`동의 시험 ${roles.join(" ")}`);
    await admin.page.getByLabel("이메일", { exact: true }).fill(recipient);
    for (const role of roles) await forceCheck(admin.page.getByLabel(role, { exact: true }));
    await admin.page.getByRole("button", { name: "초대 보내기" }).click();
    const mail = await capturedMessage(request, "mail", recipient, {
      match: /ops\/invitations\/accept\?token=/,
    });
    const link = mail.body.match(/https?:\/\/\S+\/ops\/invitations\/accept\?token=\S+/)?.[0];
    if (!link) throw new Error("Operator invitation is missing from the local mail capture");
    const invitation = new URL(link);
    const operator = await enrollOperator(browser, name, invitation.pathname + invitation.search);
    await operator.context.close();
  } finally {
    await admin.context.close();
  }
}

/** 격리 운영자가 재위탁 동의 기준 문서(처리위탁 안내·수탁사 목록)를 만들고 검토를 거쳐 게시한다. */
export async function publishConsentDocuments(
  browser: Browser,
  request: APIRequestContext,
  options: { version: string; noticeFirstLine: string; providerFirstLine: string },
  evidence: EvidenceLog,
) {
  await prepareOperator(browser, request, "reviewer", ["심사담당", "운영담당"]);
  const operator = await storedOperatorLogin(browser, "reviewer");
  try {
    await operatorStepUp(operator);
    // BE 사업 시각은 고정 시계라 실제 시각이 아니라 BE 기준으로 이미 시행된 문서여야 동의를 받을 수 있다.
    const effectiveAt = new Date(Date.now() + clockOffsetMs() - 120_000).toISOString();
    const documents = [
      {
        docType: "PROCESSING_OUTSOURCING",
        firstLine: options.noticeFirstLine,
        label: "처리위탁 안내",
      },
      { docType: "SUBPROCESSORS", firstLine: options.providerFirstLine, label: "수탁사 목록" },
    ];
    for (const document of documents) {
      const created = await operator.context.request.post("/api/ops/policy-documents", {
        data: {
          docType: document.docType,
          version: options.version,
          body: `${document.firstLine}\n합성 시험 본문입니다. 실제 계약 내용이 아닙니다.`,
          changeSummary: "격리 시험용 동의 기준 문서",
          noticeAt: effectiveAt,
          requiresConsent: true,
          effectiveAt,
        },
        headers: await xsrfHeaders(operator.context),
        maxRedirects: 0,
      });
      evidence(`${document.label} 문서 등록`, created.status());
      expect(created.status()).toBe(201);
      const id = ((await created.json()) as { documentId: number }).documentId;
      expect(id).toBeGreaterThan(0);
      const reviewed = await operator.context.request.post(
        `/api/ops/policy-documents/${id}/submit-review`,
        { headers: await xsrfHeaders(operator.context), maxRedirects: 0 },
      );
      evidence(`${document.label} 검토 단계 전환`, reviewed.status());
      expect(reviewed.status()).toBeLessThan(300);
      const published = await operator.context.request.post(
        `/api/ops/policy-documents/${id}/publish`,
        { headers: await xsrfHeaders(operator.context), maxRedirects: 0 },
      );
      evidence(`${document.label} 문서 게시`, published.status());
      expect(published.status()).toBeLessThan(300);
    }
  } finally {
    await operator.context.close();
  }
}
