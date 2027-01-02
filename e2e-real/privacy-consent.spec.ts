import { createHash } from "node:crypto";
import type { APIRequestContext, Browser, Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { createCustomer, createProperty, phoneOf } from "./support/followup";
import {
  forceCheck,
  openPublicPage,
  pageApi,
  pickVisitCandidate,
  pickVisitCustomer,
} from "./support/flows";
import { ensureWorld, loginAs, type JourneyWorld } from "./support/journey-world";
import { capturedMessage } from "./support/messages";
import { publishConsentDocuments } from "./support/consent-docs";
import { prepareOperator } from "./support/operator-setup";
import { adminSession, operatorStepUp, storedOperatorLogin } from "./support/ops";
import { clockOffsetMs } from "./support/env";
import { DB_CONTAINER, DB_NAME, sqlExec, sqlRows } from "./support/tenancy-db";

// 개인정보 동의 플래그를 켠 격리 BE(E2E_PRIVACY_CONSENT=1)에서만 도는 시험이다.
// 사무소 재위탁 동의(/privacy/subprocessing)와 비회원 고객 선택 동의·내 정보 요청하기를 실제 브라우저로 확인한다.
// 확인 코드·인증번호·링크 토큰은 어디에도 출력하지 않는다. 증거 줄에는 단계 이름과 HTTP 상태만 남긴다.
test.skip(
  process.env.E2E_PRIVACY_CONSENT !== "1",
  "E2E_PRIVACY_CONSENT=1 인 격리 BE에서만 실행한다",
);
test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

const RUN = Date.now().toString(36).slice(-5);
const DOC_VERSION = `E${RUN}`;
const NOTICE_FIRST_LINE = `재위탁 시험용 처리위탁 안내 ${RUN}`;
const PROVIDER_FIRST_LINE = `재위탁 시험용 수탁사 목록 ${RUN}`;
const OFFICE_CONSENT_PATH = "/api/offices/current/subprocessing-consent";
const CUSTOMER_LINK_ACCESS = "/api/public/customer-visit-links/access";

async function verifyConvertedDeadline(
  browser: Browser,
  request: APIRequestContext,
  publicPage: Page,
  receiptCode: string,
) {
  expect(DB_CONTAINER).toBe("sairo-launch-postgres");
  expect(DB_NAME).toBe("sairo_launch_e2e");
  const hash = createHash("sha256").update(receiptCode).digest("hex");
  const [intake] = sqlRows<{ id: number }>(
    `select id from legal_guest_privacy_intake where receipt_hash = '${hash}'
     and office_id = ${world.a.officeId} and status = 'RECEIVED'`,
  );
  if (!intake) throw new Error("Missing isolated public intake");
  expect(Number.isSafeInteger(intake.id) && intake.id > 0).toBe(true);
  const day = 86_400_000;
  const receivedAtSeconds = Math.floor((Date.now() + clockOffsetMs() - 11 * day) / 1_000);
  sqlExec(`
    UPDATE legal_guest_privacy_intake
    SET received_at = to_timestamp(${receivedAtSeconds})
    WHERE id = ${intake.id} AND office_id = ${world.a.officeId} AND status = 'RECEIVED'
  `);
  await prepareOperator(browser, request, "privacy-deadline", ["개인정보담당"]);
  const operator = await storedOperatorLogin(browser, "privacy-deadline");
  try {
    const page = operator.page;
    await operatorStepUp(operator);
    await page.goto(`/ops/guest-privacy-intakes/${intake.id}`);
    await page.getByRole("radio", { name: "본인 확인됨" }).click();
    await page.getByRole("radio", { name: "권리 요청으로 전환" }).click();
    await page.getByLabel("적용 법적 근거").fill("격리 시험 검토 중");
    await page.getByLabel("요청 범위").fill("방문 조건 열람");
    await expect(page.getByText(/최초 접수 후 10일과 정식 전환 후 7일 중 이른 시각/)).toBeVisible();
    const resolve = () =>
      page.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          new URL(response.url()).pathname ===
            `/api/ops/guest-privacy-intakes/${intake.id}/resolve`,
      );
    async function submit() {
      await page.getByRole("button", { name: "권리 요청으로 전환" }).click();
      const response = resolve();
      await page.getByRole("dialog").getByRole("button", { name: "전환", exact: true }).click();
      return response;
    }
    await page.getByLabel("내부 목표 날짜").fill("2099-12-20");
    expect((await submit()).status()).toBe(400);
    await expect(page.getByText(/내부 목표는 접수 시각부터 결과 기한 사이로/)).toBeVisible();
    await page.getByLabel("내부 목표 날짜").fill("");
    const earliest = Date.now() + clockOffsetMs();
    const converted = await submit();
    expect(converted.status()).toBe(200);
    expect(converted.request().postDataJSON()).not.toHaveProperty("legalDueAt");
    const { privacyRequestId } = (await converted.json()) as { privacyRequestId: number };
    const formal = await pageApi<{ legalDueAt: string; internalDueAt: string }>(
      page,
      "GET",
      `/api/ops/privacy-requests/${privacyRequestId}`,
    );
    expect(formal.status).toBe(200);
    const status = await pageApi<{ resultDueAt: string }>(
      publicPage,
      "POST",
      "/api/public/privacy-intakes/status",
      { receiptCode },
    );
    expect(status.status).toBe(200);
    const due = Date.parse(status.body.resultDueAt);
    expect(due).toBe(Date.parse(formal.body.legalDueAt));
    expect(due).toBe(Date.parse(formal.body.internalDueAt));
    expect(due).toBe(receivedAtSeconds * 1_000 + 10 * day);
    expect(due).toBeLessThan(earliest + 7 * day);
    expect(due).toBeLessThan(earliest);
    console.log(
      "SAIRO-EVIDENCE earlier received plus ten day deadline matches operator and guest views",
    );

    // Exercise the operator UI against a due scheduler row in this disposable database.
    // The fixture does not send a message or mark a communication as completed.
    expect(Number.isSafeInteger(privacyRequestId) && privacyRequestId > 0).toBe(true);
    const scheduled = Math.floor((due - 60_000) / 1000);
    const resultDueAt = Math.floor(due / 1000);
    sqlExec(`
        INSERT INTO guest_privacy_followup
          (intake_id, privacy_request_id, office_id, action, scheduled_at, result_due_at, recorded_at, notified_owner_count)
        SELECT id, privacy_request_id, office_id, 'RESULT_DUE_REQUESTER',
          to_timestamp(${scheduled}), to_timestamp(${resultDueAt}), now(), 0
        FROM legal_guest_privacy_intake
        WHERE id = ${intake.id} AND privacy_request_id = ${privacyRequestId}
          AND office_id = ${world.a.officeId} AND status = 'CONVERTED'
        ON CONFLICT DO NOTHING
      `);
    const queuePath = "/api/ops/privacy-requests/requester-notice-queue";
    const response = page.waitForResponse(
      (result) =>
        result.request().method() === "GET" && new URL(result.url()).pathname === queuePath,
    );
    await page.goto("/ops/privacy-requests/requester-notices");
    const pending = await response;
    console.log(`SAIRO-EVIDENCE requester notice queue HTTP ${pending.status()}`);
    expect(pending.status()).toBe(200);
    expect(pending.headers()["cache-control"]).toContain("no-store");
    const body = (await pending.json()) as {
      items: { requestId: number; action: string; verifiedChannel: string; resultDueAt: string }[];
    };
    const queued = body.items.find(
      (item) => item.requestId === privacyRequestId && item.action === "RESULT_DUE_REQUESTER",
    );
    expect(queued).toBeDefined();
    expect(Object.keys(queued ?? {}).sort()).toEqual([
      "action",
      "requestId",
      "resultDueAt",
      "scheduledAt",
      "verifiedChannel",
    ]);
    expect(Date.parse(queued?.resultDueAt ?? "")).toBe(due);
    const link = page.getByRole("link", { name: `개인정보 요청 ${privacyRequestId} 상세` });
    await expect(link).toBeVisible();
    await expect(link.locator("xpath=ancestor::tr")).toContainText("결과 제공 기한 진행 안내");
    await link.click();
    await expect(page.getByText("안내 기록 대기")).toBeVisible();
    await page.getByRole("button", { name: "결과 제공 기한 진행 안내 기록" }).click();
    const noticeDialog = page.getByRole("dialog", { name: "결과 제공 기한 진행 안내 기록" });
    await expect(noticeDialog.getByText(/결과 제공 기한은 그대로 유지/)).toBeVisible();
    await expect(noticeDialog.getByLabel(/연장 기한/)).toHaveCount(0);
    const recordPath = `/api/ops/privacy-requests/${privacyRequestId}/requester-notices/RESULT_DUE_REQUESTER`;
    const noticeTime = new Date(Math.floor((earliest - 50_000) / 1000) * 1000);
    const channel = queued?.verifiedChannel;
    expect(channel).toBe("EMAIL");
    const rejected = await pageApi(page, "POST", recordPath, {
      channel,
      verifiedChannel: true,
      notifiedAt: noticeTime.toISOString(),
      noticeOutcome: "EXTENSION",
      delayReason: "RECORD_COLLECTION",
      extendedDueAt: new Date(earliest + day).toISOString(),
    });
    expect(rejected.status).toBe(400);
    await noticeDialog.getByLabel("실제 안내 방법").selectOption("EMAIL");
    await noticeDialog.getByLabel("처리 지연 사유").selectOption("RECORD_COLLECTION");
    const seoulTime = new Date(noticeTime.getTime() + 9 * 3_600_000).toISOString().slice(0, 19);
    await noticeDialog.getByLabel(/실제 안내 시각/).fill(seoulTime);
    await noticeDialog.getByRole("checkbox", { name: /승인된 방법으로 안내를 완료/ }).check();
    const recorded = page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === recordPath,
      { timeout: 25_000 },
    );
    await noticeDialog.getByRole("button", { name: "안내 이력 저장" }).click();
    const saved = await recorded;
    expect(saved.status()).toBe(200);
    expect(saved.request().postDataJSON()).not.toHaveProperty("extendedDueAt");
    expect(await saved.json()).toMatchObject({
      noticeOutcome: "PROGRESS",
      noticeKind: "PROGRESS_LATE",
      extensionEligible: false,
      extendedDueAt: null,
    });
    await expect(page.getByText("기존 기한이 지난 뒤 안내")).toBeVisible();
    await expect(page.getByText("진행 안내 기록됨 · 결과 제공 별도 확인")).toBeVisible();
    const current = await pageApi<{ resultDueAt: string }>(
      publicPage,
      "POST",
      "/api/public/privacy-intakes/status",
      { receiptCode },
    );
    expect(current.status).toBe(200);
    expect(Date.parse(current.body.resultDueAt)).toBe(due);
    console.log(
      "SAIRO-EVIDENCE requester notice queue 200 no-store, extension rejected 400, late progress recorded, original deadline unchanged",
    );

    await prepareOperator(browser, request, "notice-queue-denied", ["결제담당"]);
    const other = await storedOperatorLogin(browser, "notice-queue-denied");
    try {
      await other.page.goto("/ops/privacy-requests/requester-notices");
      await expect(other.page.getByText("이 화면을 볼 수 있는 운영 역할이 아닙니다")).toBeVisible();
      expect((await pageApi(other.page, "GET", queuePath)).status).toBe(403);
      console.log("SAIRO-EVIDENCE requester notice queue denies billing-only operator HTTP 403");
    } finally {
      await other.context.close();
    }
  } finally {
    await operator.context.close();
  }
}

// 서버가 정한 고정 안내. 화면이 바꾸지 않고 그대로 보여 주는지 확인한다.
const REQUIRED_WITHDRAWAL_NOTICE =
  "필수 재위탁은 서비스 제공에 필요하므로 철회하면 새 고객 정보를 처리할 수 없습니다. 자료 내보내기와 해지를 진행할 수 있습니다.";

type OfficePurpose = {
  purposeCode: string;
  requirement: string;
  label: string;
  state: string;
  effective: boolean;
};
type OfficeConsent = {
  enabled: boolean;
  open: boolean;
  customerEmailGateEnforced: boolean;
  graceEndsOn: string | null;
  graceActive: boolean;
  restricted: boolean;
  effectiveOn: string | null;
  canManage: boolean;
  current: {
    noticeVersion: string;
    noticeBody: string;
    providerListVersion: string;
    providerListBody: string;
  } | null;
  copy: { version: string; status: string };
  purposes: OfficePurpose[];
};
type GuestStatus = {
  enabled: boolean;
  customerEmailGateEnforced: boolean;
  noticeVersion: string;
  purposes: {
    purposeCode: string;
    state: string;
    effective: boolean;
    copy: { version: string; status: string; text: string };
  }[];
};

let world: JourneyWorld;

function evidence(step: string, status: number | string) {
  console.log(`SAIRO-EVIDENCE 동의 ${step} HTTP ${status}`);
}

// 실제 네트워크 응답을 검사한다. 기록에는 필드 수와 계약 종류만 남긴다.
function onlyFields(value: unknown, allowed: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("응답 형태 불일치");
  expect(Object.keys(value).filter((key) => !allowed.includes(key)).length).toBe(0);
}
function checkDisplay(value: Record<string, unknown>) {
  onlyFields(value, [
    "enabled",
    "open",
    "customerEmailGateEnforced",
    "restricted",
    "allowedTasks",
    "canManage",
    "current",
    "copy",
    "purposes",
  ]);
  onlyFields(value.copy, ["version", "status"]);
  onlyFields(value.current, [
    "noticeVersion",
    "noticeBody",
    "noticeEffectiveAt",
    "providerListVersion",
    "providerListBody",
    "providerListEffectiveAt",
  ]);
  if (!Array.isArray(value.purposes) || value.purposes.length === 0)
    throw new Error("동의 목적 누락");
  for (const purpose of value.purposes)
    onlyFields(purpose, [
      "purposeCode",
      "requirement",
      "label",
      "state",
      "effective",
      "consentedNoticeVersion",
      "consentedProviderListVersion",
      "recordedAt",
      "recordedByName",
    ]);
}
const compactViews = new WeakSet<Page>();
async function verifyOpsConsent(browser: Browser, withdrawRequired: () => Promise<unknown>) {
  expect(DB_CONTAINER).toBe("sairo-launch-postgres");
  expect(DB_NAME).toBe("sairo_launch_e2e");
  const officeId = world.a.officeId;
  const path = `/api/ops/offices/${officeId}/subprocessing-consent`;
  const counts = (target = officeId) =>
    sqlRows<{ audits: number; events: number }>(`
    SELECT
      (SELECT count(*) FROM ops_audit_log WHERE action_type='SUBPROCESSING_STATUS_VIEWED'
        AND target_type='OFFICE' AND target_id=${target}) AS audits,
      (SELECT count(*) FROM office_subprocessing_consent_event WHERE office_id=${target}) AS events
  `)[0];
  const operator = await adminSession(browser);
  try {
    const { page } = operator;
    await operatorStepUp(operator);
    const before = counts();
    if (!before) throw new Error("감사와 동의 원장의 최초 건수를 확인하지 못했습니다.");
    await page.goto(`/ops/offices/${officeId}`);
    const read = page.getByRole("button", { name: "재위탁 동의 상태 조회" });
    await expect(read).toBeVisible();
    expect(counts()).toEqual(before);
    const active = page.getByRole("heading", { name: "필수 · 서비스 운영 · 동의 완료" });
    const observed = page.waitForResponse(
      (r) => new URL(r.url()).pathname === path && r.request().method() === "GET",
    );
    const start = Date.now();
    await read.click();
    const first = await observed;
    expect(first.status()).toBe(200);
    expect(first.headers()["cache-control"]).toContain("no-store");
    expect(await first.json()).toMatchObject({
      officeId,
      required: { state: "CONSENTED" },
      optional: { state: "WITHDRAWN" },
    });
    await expect(active).toBeVisible();
    expect(counts()).toEqual({ audits: before.audits + 1, events: before.events });
    await withdrawRequired();
    const changed = { audits: before.audits + 1, events: before.events + 1 };
    expect(counts()).toEqual(changed);
    await expect(active).toBeVisible();
    const response = page.waitForResponse(
      (r) => new URL(r.url()).pathname === path && r.request().method() === "GET",
    );
    await read.click();
    await expect(active).toHaveCount(0);
    const status = await response;
    expect(Date.now() - start).toBeLessThan(60_000);
    expect(status.status()).toBe(200);
    expect(status.headers()["cache-control"]).toContain("no-store");
    const body = await status.json();
    onlyFields(body, [
      "officeId",
      "currentNoticeVersion",
      "currentProviderListVersion",
      "required",
      "optional",
    ]);
    expect(body.officeId).toBe(officeId);
    expect(body.currentNoticeVersion).toBe(DOC_VERSION);
    expect(body.currentProviderListVersion).toBe(DOC_VERSION);
    for (const purpose of [body.required, body.optional]) {
      onlyFields(purpose, ["state", "lastConsent", "lastWithdrawal"]);
      expect(purpose.state).toBe("WITHDRAWN");
      for (const item of [purpose.lastConsent, purpose.lastWithdrawal]) {
        onlyFields(item, ["recordedAt", "noticeVersion", "providerListVersion"]);
        expect(item.noticeVersion).toBe(DOC_VERSION);
        expect(item.providerListVersion).toBe(DOC_VERSION);
      }
    }
    const required = page.getByRole("heading", { name: "필수 · 서비스 운영 · 철회" });
    await expect(required).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "선택 · 고객 이메일 인증 · 철회" }),
    ).toBeVisible();
    await expect(page.locator("time").filter({ hasText: "KST" })).toHaveCount(4);
    expect(counts()).toEqual({ audits: changed.audits + 1, events: changed.events });
    await expect(page.getByText("조회 시간이 만료되었습니다. 다시 조회하세요.")).toBeVisible({
      timeout: 70_000,
    });
    await expect(required).toHaveCount(0);
    expect(counts()).toEqual({ audits: changed.audits + 1, events: changed.events });
    const nextOffice = world.b.officeId;
    expect(nextOffice).not.toBe(officeId);
    const other = counts(nextOffice);
    if (!other)
      throw new Error("두 번째 사무소 감사와 동의 원장의 최초 건수를 확인하지 못했습니다.");
    await page.goto(`/ops/offices/${nextOffice}`);
    await expect(read).toBeVisible();
    await expect(page.getByText(/현재 고지 .*수탁사 목록/)).toHaveCount(0);
    expect(counts(nextOffice)).toEqual(other);
    const next = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/ops/offices/${nextOffice}/subprocessing-consent` &&
        r.request().method() === "GET",
    );
    await read.click();
    const second = await next;
    expect(second.status()).toBe(200);
    expect((await second.json()).officeId).toBe(nextOffice);
    expect(second.headers()["cache-control"]).toContain("no-store");
    const afterOther = { audits: other.audits + 1, events: other.events };
    expect(counts(nextOffice)).toEqual(afterOther);
    await expect(page.getByText(/현재 고지 .*수탁사 목록/)).toBeVisible();
    await page.goto(`/ops/offices/${officeId}`);
    await expect(read).toBeVisible();
    await expect(required).toHaveCount(0);
    await expect(page.getByText(/현재 고지 .*수탁사 목록/)).toHaveCount(0);
    expect(counts()).toEqual({ audits: changed.audits + 1, events: changed.events });
    expect(counts(nextOffice)).toEqual(afterOther);
    evidence("OPS 단건 조회 · 감사 · 철회 구분 · 만료 · 원장 유지", status.status());
    evidence("OPS 60초 안에 철회 재조회 및 사무소 왕복", second.status());
  } finally {
    await operator.context.close();
  }
}
async function verifyConsentViews(page: Page) {
  const access = await pageApi<Record<string, unknown>>(
    page,
    "GET",
    OFFICE_CONSENT_PATH + "?view=access",
  );
  expect(access.status).toBe(200);
  const accessKeys = ["enabled", "open", "restricted", "canManage"];
  if ("purposes" in access.body) {
    expect(
      process.env.E2E_CONSENT_VIEWS,
      "최소 조회 계약이 있는 서버에서 전체 응답이 왔습니다",
    ).not.toBe("1");
    evidence("구서버 응답 유지 · 응답 최소화 미확인", access.status);
    return;
  }
  onlyFields(access.body, accessKeys);
  for (const key of accessKeys) expect(typeof access.body[key]).toBe("boolean");
  const shown = await pageApi<Record<string, unknown>>(
    page,
    "GET",
    OFFICE_CONSENT_PATH + "?view=display",
  );
  expect(shown.status).toBe(200);
  checkDisplay(shown.body);
  for (const key of accessKeys) expect(shown.body[key]).toBe(access.body[key]);
  compactViews.add(page);
  evidence("업로드 4개 상태와 표시용 응답 확인", shown.status);
}

function responseFor(page: Page, method: string, path: string | RegExp) {
  return page.waitForResponse((r: Response) => {
    const pathname = new URL(r.url()).pathname;
    return (
      r.request().method() === method &&
      (typeof path === "string" ? pathname === path : path.test(pathname))
    );
  });
}

/** 클릭과 그 요청의 응답을 함께 기다리고, 상태를 증거 줄로 남긴다. */
async function clickAndExpect(
  page: Page,
  click: () => Promise<unknown>,
  method: string,
  path: string | RegExp,
  step: string,
  expectedStatus: number,
) {
  const pending = responseFor(page, method, path);
  pending.catch(() => undefined);
  // 클릭 자체가 실패하면 그 오류(대상 요소와 대기 사유)가 그대로 드러나게 먼저 기다린다.
  await click();
  let response: Response;
  try {
    response = await pending;
  } catch (error) {
    const brief = (text: string) => text.replace(/\s+/g, " ").slice(0, 80);
    const alert = await page
      .getByRole("alert")
      .first()
      .innerText({ timeout: 2_000 })
      .catch(() => "없음");
    const dialog = await page
      .getByRole("dialog")
      .first()
      .innerText({ timeout: 2_000 })
      .catch(() => "없음");
    console.log(
      `SAIRO-EVIDENCE 동의 ${step} 응답 없음 알림=${brief(alert)} 대화상자=${brief(dialog)}`,
    );
    throw error;
  }
  evidence(step, response.status());
  expect(response.status(), step).toBe(expectedStatus);
  const url = new URL(response.url());
  if (
    method === "POST" &&
    [OFFICE_CONSENT_PATH, OFFICE_CONSENT_PATH + "/withdrawals"].includes(url.pathname)
  ) {
    expect(url.searchParams.get("view")).toBe("display");
    if (compactViews.has(page) && response.ok()) {
      const change = await response.json();
      onlyFields(change, ["changed", "status"]);
      checkDisplay(change.status);
    }
  }
  if (url.pathname.startsWith(`${CUSTOMER_LINK_ACCESS}/`)) {
    expect(url.search).toBe("");
    const body = response.request().postDataJSON() as { token?: unknown };
    expect(typeof body.token).toBe("string");
  }
  return response;
}

async function recordOfficeConsent(page: Page, step: string, purposeCodes: string[]) {
  const status = await pageApi<OfficeConsent>(page, "GET", OFFICE_CONSENT_PATH);
  expect(status.status).toBe(200);
  const current = status.body.current;
  if (!current) throw new Error("재위탁 동의 기준 문서가 게시되지 않았습니다");
  const recorded = await pageApi(page, "POST", OFFICE_CONSENT_PATH, {
    noticeVersion: current.noticeVersion,
    providerListVersion: current.providerListVersion,
    copyVersion: status.body.copy.version,
    purposeCodes,
  });
  evidence(step, recorded.status);
  expect(recorded.status).toBe(200);
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

test("격리 운영자가 재위탁 동의 기준 문서(처리위탁 안내·수탁사 목록)를 게시한다", async ({
  browser,
  request,
}) => {
  await publishConsentDocuments(
    browser,
    request,
    {
      version: DOC_VERSION,
      noticeFirstLine: NOTICE_FIRST_LINE,
      providerFirstLine: PROVIDER_FIRST_LINE,
    },
    evidence,
  );
});

test("재위탁 동의: 대표가 문서를 보고 필수 → 선택 동의, 이력 확인, 선택 철회, 필수 철회까지 한다", async ({
  browser,
}) => {
  const owner = await loginAs(browser, world.a.owner.email);
  try {
    const page = owner.page;

    const before = await pageApi<OfficeConsent>(page, "GET", OFFICE_CONSENT_PATH);
    evidence("재위탁 상태 조회(동의 전)", before.status);
    await verifyConsentViews(page);
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({
      enabled: true,
      open: true,
      customerEmailGateEnforced: true,
      graceEndsOn: "2099-12-31",
      graceActive: true,
      restricted: false,
      effectiveOn: null,
      canManage: true,
    });
    expect(before.body.current?.noticeVersion).toBe(DOC_VERSION);
    expect(before.body.current?.providerListVersion).toBe(DOC_VERSION);
    expect(before.body.copy.status).toBe("INTERNAL_CONFIRMED");
    const required = before.body.purposes.find((p) => p.requirement === "REQUIRED");
    const optional = before.body.purposes.find((p) => p.requirement === "OPTIONAL");
    if (!required || !optional) throw new Error("필수·선택 동의 항목이 내려오지 않았습니다");
    expect(required.state).toBe("NOT_CONSENTED");
    expect(optional.state).toBe("NOT_CONSENTED");

    // 홈 배너에서 동의 화면으로 들어간다.
    await page.goto("/home");
    await expect(page.getByRole("heading", { name: "재위탁 동의가 필요합니다" })).toBeVisible();
    await page.getByRole("link", { name: "동의 화면으로" }).click();
    await expect(page).toHaveURL(/\/privacy\/subprocessing$/);

    await expect(page.getByRole("heading", { name: "재위탁 동의", exact: true })).toBeVisible();
    // 서버가 준 문서 본문과 체크 문구를 그대로 보여 준다.
    await expect(page.getByRole("region", { name: "처리위탁 안내 본문" })).toContainText(
      NOTICE_FIRST_LINE,
    );
    await expect(page.getByRole("region", { name: "수탁사 목록 본문" })).toContainText(
      PROVIDER_FIRST_LINE,
    );
    await expect(page.getByText("내부 확정", { exact: true })).toBeVisible();
    await expect(page.getByText(`문구 버전 ${before.body.copy.version}`)).toBeVisible();
    // 이행 기간·방침 설정값 문장은 화면에 쓰지 않는다.
    await expect(page.getByText(/이행 기간|시행일/)).toHaveCount(0);
    await expect(
      page.getByText(
        "고객 이메일 인증번호 발송은 필수·선택 동의가 모두 효력이 있어야 사용할 수 있습니다.",
      ),
    ).toBeVisible();

    const requiredBox = page.getByRole("checkbox", { name: required.label });
    const optionalBox = page.getByRole("checkbox", { name: optional.label });
    await expect(requiredBox).not.toBeChecked();
    await expect(optionalBox).not.toBeChecked();
    // 선택 항목은 필수 항목을 고르기 전에는 고를 수 없다.
    await expect(optionalBox).toBeDisabled();
    await expect(
      page.getByText("선택 항목은 필수 항목에 동의한 뒤에 선택할 수 있습니다."),
    ).toBeVisible();
    await page.getByRole("button", { name: "선택한 항목에 동의" }).click();
    await expect(page.getByText("동의할 항목을 선택해 주세요.")).toBeVisible();
    // 같은 버튼의 연속 클릭은 300ms 동안 무시된다(이중 전송 방지). 다음 클릭은 그 뒤에 한다.
    await page.waitForTimeout(500);

    // 필수 동의.
    await forceCheck(requiredBox);
    await clickAndExpect(
      page,
      () => page.getByRole("button", { name: "선택한 항목에 동의" }).click(),
      "POST",
      OFFICE_CONSENT_PATH,
      "재위탁 필수 동의 기록",
      200,
    );
    await expect(page.getByText("동의를 기록했습니다.")).toBeVisible();
    await expect(page.getByText("동의함", { exact: true })).toHaveCount(1);
    const afterRequired = await pageApi<OfficeConsent>(page, "GET", OFFICE_CONSENT_PATH);
    expect(afterRequired.body.purposes.find((p) => p.requirement === "REQUIRED")).toMatchObject({
      state: "CONSENTED",
      effective: true,
    });
    expect(afterRequired.body.purposes.find((p) => p.requirement === "OPTIONAL")).toMatchObject({
      state: "NOT_CONSENTED",
      effective: false,
    });

    // 선택 동의.
    await page.waitForTimeout(500);
    await forceCheck(optionalBox);
    await clickAndExpect(
      page,
      () => page.getByRole("button", { name: "선택한 항목에 동의" }).click(),
      "POST",
      OFFICE_CONSENT_PATH,
      "재위탁 선택 동의 기록",
      200,
    );
    await expect(page.getByText("동의함", { exact: true })).toHaveCount(2);

    // 새로 고쳐도 서버 상태가 이어지고 이력에 동의 두 건이 있다.
    await page.reload();
    await expect(page.getByText("동의함", { exact: true })).toHaveCount(2);
    const history = page.getByRole("table", { name: "동의·철회 이력" });
    await expect(history.getByRole("row")).toHaveCount(3);
    await expect(history.getByRole("cell", { name: "동의", exact: true })).toHaveCount(2);
    await expect(history.getByRole("cell", { name: "필수", exact: true })).toHaveCount(1);
    await expect(history.getByRole("cell", { name: "선택", exact: true })).toHaveCount(1);
    const events = await pageApi<{ items: { eventType: string }[] }>(
      page,
      "GET",
      `${OFFICE_CONSENT_PATH}/events`,
    );
    evidence("재위탁 이력 조회", events.status);
    if (compactViews.has(page)) {
      const shown = await pageApi<{ items: { eventType: string }[] }>(
        page,
        "GET",
        OFFICE_CONSENT_PATH + "/events?view=display",
      );
      expect(shown.status).toBe(200);
      onlyFields(shown.body, ["items"]);
      expect(shown.body.items.map((item) => item.eventType)).toEqual(["CONSENT", "CONSENT"]);
      for (const item of shown.body.items)
        onlyFields(item, [
          "requirementType",
          "eventType",
          "noticeVersion",
          "providerListVersion",
          "copyVersion",
          "recordedByName",
          "recordedAt",
        ]);
      evidence("이력 표시용 응답 확인", shown.status);
    }
    expect(events.status).toBe(200);
    expect(events.body.items.map((item) => item.eventType)).toEqual(["CONSENT", "CONSENT"]);

    // 선택 철회: 필수 동의는 그대로 효력이 있다.
    await page.getByRole("button", { name: "선택 재위탁 동의 철회" }).click();
    const optionalDialog = page.getByRole("dialog", {
      name: "선택 재위탁 동의를 철회하시겠습니까?",
    });
    await expect(optionalDialog).toBeVisible();
    await clickAndExpect(
      page,
      () => optionalDialog.getByRole("button", { name: "선택 동의 철회" }).click(),
      "POST",
      `${OFFICE_CONSENT_PATH}/withdrawals`,
      "재위탁 선택 철회",
      200,
    );
    await expect(page.getByText("철회를 기록했습니다.")).toBeVisible();
    await expect(page.getByText("철회함", { exact: true })).toHaveCount(1);
    await expect(page.getByText("동의함", { exact: true })).toHaveCount(1);
    const afterOptional = await pageApi<OfficeConsent>(page, "GET", OFFICE_CONSENT_PATH);
    expect(afterOptional.body.purposes.find((p) => p.requirement === "REQUIRED")?.effective).toBe(
      true,
    );
    expect(afterOptional.body.purposes.find((p) => p.requirement === "OPTIONAL")?.state).toBe(
      "WITHDRAWN",
    );

    // 필수 철회: 고정 문구와 자료 내보내기·해지 링크를 확인한다.
    await page.getByRole("button", { name: "필수 재위탁 동의 철회" }).click();
    const requiredDialog = page.getByRole("dialog", {
      name: "필수 재위탁 동의를 철회하시겠습니까?",
    });
    await expect(requiredDialog).toBeVisible();
    await expect(requiredDialog.getByText(REQUIRED_WITHDRAWAL_NOTICE)).toBeVisible();
    await expect(requiredDialog.getByRole("link", { name: "자료 내보내기" })).toHaveAttribute(
      "href",
      "/exports",
    );
    await expect(requiredDialog.getByRole("link", { name: "구독 해지" })).toHaveAttribute(
      "href",
      "/billing",
    );
    await expect(
      requiredDialog.getByText("선택 항목은 필수 동의가 있어야 쓸 수 있으므로 함께 철회됩니다."),
    ).toBeVisible();
    const withdrawRequired = () =>
      clickAndExpect(
        page,
        () => requiredDialog.getByRole("button", { name: "필수 동의 철회" }).click(),
        "POST",
        `${OFFICE_CONSENT_PATH}/withdrawals`,
        "재위탁 필수 철회",
        200,
      );

    if (process.env.E2E_OPS_CONSENT === "1") await verifyOpsConsent(browser, withdrawRequired);
    else await withdrawRequired();
    await expect(requiredDialog).toBeHidden();
    await expect(page.getByText("철회함", { exact: true })).toHaveCount(2);
    await expect(page.getByText(REQUIRED_WITHDRAWAL_NOTICE)).toBeVisible();
    const main = page.locator("main");
    await expect(main.getByRole("link", { name: "자료 내보내기" })).toHaveAttribute(
      "href",
      "/exports",
    );
    await expect(main.getByRole("link", { name: "구독 해지" })).toHaveAttribute("href", "/billing");
    // 이 BE는 종료 후 방침이 미정이라 서버가 restricted=false로 알려 주므로 제한이라는 안내는 없다.
    await expect(
      page.getByText("새 개인정보 저장과 새 방문 링크 발송이 제한 중입니다."),
    ).toHaveCount(0);
    const afterRequiredWithdrawal = await pageApi<OfficeConsent>(page, "GET", OFFICE_CONSENT_PATH);
    expect(afterRequiredWithdrawal.body.purposes.map((p) => p.state)).toEqual([
      "WITHDRAWN",
      "WITHDRAWN",
    ]);
    expect(afterRequiredWithdrawal.body.purposes.some((p) => p.effective)).toBe(false);

    // 이력은 철회까지 네 건이 최근 순으로 쌓인다.
    await page.reload();
    await expect(page.getByRole("table", { name: "동의·철회 이력" }).getByRole("row")).toHaveCount(
      5,
    );
    await expect(
      page
        .getByRole("table", { name: "동의·철회 이력" })
        .getByRole("cell", { name: "철회", exact: true }),
    ).toHaveCount(2);
  } finally {
    await owner.context.close();
  }
});

test("재위탁 동의: 대표가 아닌 직원은 '대표가 동의해야 합니다'만 보고 동의·이력 API는 거절된다", async ({
  browser,
}) => {
  const staff = await loginAs(browser, world.deputy.email);
  try {
    const page = staff.page;
    await page.goto("/privacy/subprocessing");
    await expect(page.getByRole("heading", { name: "재위탁 동의", exact: true })).toBeVisible();
    await expect(page.getByText("대표가 동의해야 합니다", { exact: true })).toBeVisible();
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "선택한 항목에 동의" })).toHaveCount(0);
    await expect(page.getByRole("table", { name: "동의·철회 이력" })).toHaveCount(0);

    const status = await pageApi<OfficeConsent>(page, "GET", OFFICE_CONSENT_PATH);
    evidence("재위탁 상태 조회(직원)", status.status);
    expect(status.status).toBe(200);
    expect(status.body.canManage).toBe(false);
    const recorded = await pageApi(page, "POST", OFFICE_CONSENT_PATH, {
      noticeVersion: status.body.current?.noticeVersion ?? "",
      providerListVersion: status.body.current?.providerListVersion ?? "",
      copyVersion: status.body.copy.version,
      purposeCodes: [status.body.purposes[0]?.purposeCode ?? ""],
    });
    evidence("재위탁 동의 기록(직원)", recorded.status);
    expect(recorded.status).toBe(403);
    const events = await pageApi(page, "GET", `${OFFICE_CONSENT_PATH}/events`);
    evidence("재위탁 이력 조회(직원)", events.status);
    expect(events.status).toBe(403);
  } finally {
    await staff.context.close();
  }
});

test("비회원 고객: 이메일 인증 선택 동의, 인증번호 요청, 철회, 내 정보 요청하기와 접수 상태 조회", async ({
  browser,
  request,
}) => {
  const customerName = `동의시험고객${RUN}`;
  const propertyName = `동의시험매물${RUN}`;
  const customerEmail = `e2e-guest-${RUN}@example.com`;
  const manager = world.a.owner.name;

  // 1) 대표가 격리 사무소에 고객·매물·방문 조율을 만들고 고객 링크를 발급한다(합성 데이터).
  let coordinationPath = "";
  let linkPath = "";
  const owner = await loginAs(browser, world.a.owner.email);
  try {
    const page = owner.page;
    await createProperty(page, propertyName, manager);
    await createCustomer(page, customerName, customerEmail, manager, phoneOf(RUN));
    await page.goto("/coordinations/new");
    await pickVisitCustomer(page, customerName);
    await pickVisitCandidate(page, propertyName);
    await page.getByRole("button", { name: "조율 만들기" }).click();
    await expect(page).toHaveURL(/\/coordinations\/\d+$/);
    coordinationPath = new URL(page.url()).pathname;
    await page.getByRole("button", { name: "고객 링크 발급" }).click();
    const link = new URL(await page.getByLabel("발급된 링크").inputValue());
    linkPath = link.pathname + link.hash;
  } finally {
    await owner.context.close();
  }
  const coordinationId = Number(coordinationPath.split("/").at(-1));
  const tokenOf = (path: string) => {
    const url = new URL(path, "https://example.test");
    return url.hash.slice(1) || url.pathname.split("/").at(-1) || "";
  };
  const consentsPath = `${CUSTOMER_LINK_ACCESS}/consents`;
  const portalPath = `${CUSTOMER_LINK_ACCESS}/portal`;
  const guestBody = (path: string, payload?: object) =>
    payload ? { token: tokenOf(path), payload } : { token: tokenOf(path) };

  const { context, page } = await openPublicPage(browser);
  try {
    // 2) 사무소의 재위탁 동의가 없으면(앞 시험에서 모두 철회됨) 서버가 인증번호 발송을 거절한다.
    await page.goto(linkPath);
    await expect(page.getByRole("heading", { name: "선택 동의", exact: true })).toBeVisible();
    const status = await pageApi<GuestStatus>(
      page,
      "POST",
      `${consentsPath}/read`,
      guestBody(linkPath),
    );
    evidence("비회원 동의 상태 조회", status.status);
    expect(status.status).toBe(200);
    expect(status.body.enabled).toBe(true);
    expect(status.body.customerEmailGateEnforced).toBe(true);
    const emailPurpose = status.body.purposes.find(
      (p) => p.purposeCode === "CUSTOMER_EMAIL_VERIFICATION",
    );
    if (!emailPurpose) throw new Error("이메일 인증 선택 동의 항목이 내려오지 않았습니다");
    expect(emailPurpose).toMatchObject({ state: "NOT_CONSENTED", effective: false });
    expect(emailPurpose.copy.status).toBe("INTERNAL_CONFIRMED");

    const noOfficeConsent = await pageApi<{ code: string }>(
      page,
      "POST",
      `${portalPath}/otp`,
      guestBody(linkPath, {}),
    );
    evidence("사무소 재위탁 동의 없음 인증번호 요청", noOfficeConsent.status);
    expect(noOfficeConsent.status).toBe(403);
    expect(noOfficeConsent.body.code).toBe("FEATURE_NOT_OPEN");

    // 3) 대표가 사무소 필수·선택 동의를 다시 기록한다. 그래도 고객 동의가 없으면 서버가 거절한다.
    const ownerAgain = await loginAs(browser, world.a.owner.email);
    try {
      const statusAgain = await pageApi<OfficeConsent>(ownerAgain.page, "GET", OFFICE_CONSENT_PATH);
      const codes = statusAgain.body.purposes.map((p) => p.purposeCode);
      // 필수와 선택을 함께 보내면 서버가 필수를 먼저 기록한다.
      await recordOfficeConsent(ownerAgain.page, "재위탁 필수·선택 재동의 기록", codes);
    } finally {
      await ownerAgain.context.close();
    }
    const noGuestConsent = await pageApi<{ code: string }>(
      page,
      "POST",
      `${portalPath}/otp`,
      guestBody(linkPath, {}),
    );
    evidence("고객 선택 동의 없음 인증번호 요청", noGuestConsent.status);
    expect(noGuestConsent.status).toBe(403);
    expect(noGuestConsent.body.code).toBe("GUEST_CONSENT_REQUIRED");

    // 4) 화면: 동의 전에는 인증번호 받기가 막히고, 이메일 인증 없이 계속할 수 있다.
    await page.reload();
    const agree = page.getByRole("button", { name: "동의 저장" });
    const sendCode = page.getByRole("button", { name: "인증번호 받기", exact: true });
    await expect(page.getByText(emailPurpose.copy.text)).toBeVisible();
    await expect(page.getByText("동의하지 않음")).toBeVisible();
    await expect(agree).toBeDisabled();
    await expect(sendCode).toBeDisabled();
    await expect(
      page.getByText(
        "이메일 인증을 사용하려면 선택 동의 항목에서 이메일 인증에 동의해야 합니다. 동의하지 않아도 방문 가능 시간은 제출할 수 있습니다.",
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "이메일 인증 없이 계속하기" }).click();
    await expect(page.getByText(/이메일 인증 없이 계속합니다\./)).toBeVisible();

    // 5) 동의 저장 후 인증번호 요청이 열리고 가짜 수신함의 인증번호로 인증한다(실제 발송 없음).
    await forceCheck(page.getByRole("checkbox", { name: emailPurpose.copy.text }));
    await expect(agree).toBeEnabled();
    await clickAndExpect(
      page,
      () => agree.click(),
      "POST",
      consentsPath,
      "비회원 이메일 인증 동의 기록",
      200,
    );
    await expect(page.getByText("동의함", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "동의 철회", exact: true })).toBeVisible();
    await expect(sendCode).toBeEnabled();
    await clickAndExpect(
      page,
      () => sendCode.click(),
      "POST",
      `${portalPath}/otp`,
      "비회원 인증번호 요청(동의 후)",
      200,
    );
    const mail = await capturedMessage(request, "mail", customerEmail, { match: /\d{6}/ });
    const code =
      mail.body.match(/인증번호\s*(\d{6})/)?.[1] ??
      mail.body.match(/verification code:\s*(\d{6})/i)?.[1];
    if (!code) throw new Error("가짜 수신함에서 인증번호를 찾지 못했습니다");
    await page.getByLabel("인증번호", { exact: true }).fill(code);
    await clickAndExpect(
      page,
      () => page.getByRole("button", { name: "내 방문 요청 확인하기" }).click(),
      "POST",
      `${portalPath}/verify`,
      "비회원 인증번호 확인",
      200,
    );
    await expect(page.getByRole("link", { name: "내 방문 요청 모아보기" })).toBeVisible();

    // 6) 철회하면 인증 세션과 요청 화면이 사라지고 서버가 다시 인증번호 요청을 거절한다.
    await clickAndExpect(
      page,
      () => page.getByRole("button", { name: "동의 철회", exact: true }).click(),
      "POST",
      `${consentsPath}/withdrawals`,
      "비회원 이메일 인증 동의 철회",
      200,
    );
    await expect(page.getByText(/이메일 인증 동의를 철회했습니다\./)).toBeVisible();
    await expect(page.getByRole("link", { name: "내 방문 요청 모아보기" })).toHaveCount(0);
    await expect(page.getByText("철회함")).toBeVisible();
    await expect(sendCode).toBeDisabled();
    const afterWithdrawal = await pageApi<{ code: string }>(
      page,
      "POST",
      `${portalPath}/otp`,
      guestBody(linkPath, {}),
    );
    evidence("비회원 철회 뒤 인증번호 요청", afterWithdrawal.status);
    expect(afterWithdrawal.status).toBe(403);
    expect(afterWithdrawal.body.code).toBe("GUEST_CONSENT_REQUIRED");
    // 이미 철회한 상태에서 다시 철회하면 새 기록 없이 같은 상태다.
    const again = await pageApi<{ changed: boolean }>(
      page,
      "POST",
      `${consentsPath}/withdrawals`,
      guestBody(linkPath, { purposeCodes: ["CUSTOMER_EMAIL_VERIFICATION"] }),
    );
    evidence("비회원 이중 철회", again.status);
    expect(again.status).toBe(200);
    expect(again.body.changed).toBe(false);

    // 7) 재동의하면 다시 요청할 수 있는 상태가 된다(발송 간격 제한 때문에 두 번째 발송은 하지 않는다).
    await forceCheck(page.getByRole("checkbox", { name: emailPurpose.copy.text }));
    await clickAndExpect(
      page,
      () => agree.click(),
      "POST",
      consentsPath,
      "비회원 이메일 인증 재동의 기록",
      200,
    );
    // 철회 전 번호와 입력값은 폐기하되 서버가 알려 준 재발송 간격은 지킨다.
    await expect(page.getByLabel("인증번호", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "내 방문 요청 모아보기" })).toHaveCount(0);
    await expect(sendCode).toBeEnabled({ timeout: 75_000 });

    // 8) 내 정보 요청하기: 동의 철회 요청을 접수하고 확인 코드로 처리 상태를 조회한다.
    await page.getByRole("button", { name: "내 정보 요청하기" }).first().click();
    const dialog = page.getByRole("dialog", { name: "내 정보 요청하기" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("radio", { name: "동의 철회" }).check({ force: true });
    await dialog.getByRole("textbox", { name: /^이메일/ }).fill(customerEmail);
    const intakeResponse = await clickAndExpect(
      page,
      () => dialog.getByRole("button", { name: "요청 접수" }).click(),
      "POST",
      "/api/public/privacy-intakes",
      "동의 철회 요청 접수",
      201,
    );
    // 확인 코드는 형식만 확인하고 값은 출력하지 않는다.
    const receipt = dialog.getByLabel("접수 확인 코드", { exact: true });
    await expect(receipt).toBeVisible();
    await expect(receipt).toHaveValue(/^[A-Za-z0-9_-]{16,}$/);
    const receiptCode = await receipt.inputValue();
    const { receiptExpiresAt } = (await intakeResponse.json()) as { receiptExpiresAt?: string };
    if (receiptExpiresAt) {
      await expect(dialog.getByText(/확인 코드 사용 기한/)).toBeVisible();
      evidence("권리 요청 확인 코드 사용 기한 표시", "PASS");
    }
    await expect(dialog.getByText(/이 코드는 지금 이 화면에서만 보여 드립니다\./)).toBeVisible();
    await dialog.getByRole("button", { name: "이 코드로 처리 상태 확인" }).click();
    await expect(dialog.getByRole("heading", { name: "접수 처리 상태 확인" })).toBeVisible();
    await clickAndExpect(
      page,
      () => dialog.getByRole("button", { name: "상태 확인" }).click(),
      "POST",
      "/api/public/privacy-intakes/status",
      "접수 처리 상태 조회",
      200,
    );
    await expect(dialog.getByText("동의 철회", { exact: true })).toBeVisible();
    await expect(dialog.getByText("접수됨", { exact: true })).toBeVisible();
    await expect(dialog.getByText("본인 확인 전", { exact: true })).toBeVisible();
    await expect(dialog.getByText("본인 확인 전에는 열람·삭제를 처리하지 않습니다.")).toBeVisible();
    await verifyConvertedDeadline(browser, request, page, receiptCode);
    // 모르는 코드는 찾을 수 없다고 안내한다.
    await dialog.getByLabel("접수 확인 코드", { exact: true }).fill("x".repeat(22));
    await clickAndExpect(
      page,
      () => dialog.getByRole("button", { name: "상태 확인" }).click(),
      "POST",
      "/api/public/privacy-intakes/status",
      "접수 처리 상태 조회(모르는 코드)",
      404,
    );
    await expect(
      dialog.getByText(/확인 코드가 올바르지 않거나 사용 기한이 지났습니다/),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "돌아가기" }).click();
    await dialog.getByRole("button", { name: "닫기", exact: true }).first().click();
    await expect(dialog).toBeHidden();

    // 9) 링크를 재발급하면 이전 링크는 폐기된다. 폐기 링크는 안내만 보이고 동의 상태 조회는 404다.
    const staff = await loginAs(browser, world.a.owner.email);
    let reissuedPath = "";
    try {
      await staff.page.goto(coordinationPath);
      await staff.page.getByRole("button", { name: "링크 재발급" }).click();
      await staff.page.getByRole("button", { name: "재발급", exact: true }).click();
      const reissued = new URL(await staff.page.getByLabel("발급된 링크").inputValue());
      reissuedPath = reissued.pathname + reissued.hash;
    } finally {
      await staff.context.close();
    }
    expect(tokenOf(reissuedPath)).not.toBe(tokenOf(linkPath));
    const revoked = await openPublicPage(browser);
    try {
      await revoked.page.goto(linkPath);
      await expect(
        revoked.page.getByRole("heading", { name: "링크를 열 수 없습니다" }),
      ).toBeVisible();
      const revokedStatus = await pageApi(
        revoked.page,
        "POST",
        `${consentsPath}/read`,
        guestBody(linkPath),
      );
      evidence("폐기 링크 동의 상태 조회", revokedStatus.status);
      expect(revokedStatus.status).toBe(404);
      // 관찰 기록: 서버는 폐기 링크의 권리 요청도 받지만 화면이 접수 경로를 여는지 확인한다.
      const rightsOffered = await revoked.page
        .getByRole("button", { name: "내 정보 요청하기" })
        .count();
      console.log(`SAIRO-EVIDENCE 동의 폐기 링크 화면 내 정보 요청하기 표시 ${rightsOffered}건`);
      const noticeVersion = (
        await pageApi<GuestStatus>(
          revoked.page,
          "POST",
          `${consentsPath}/read`,
          guestBody(reissuedPath),
        )
      ).body.noticeVersion;
      const revokedIntake = await pageApi<{ receiptCode?: string }>(
        revoked.page,
        "POST",
        "/api/public/privacy-intakes",
        {
          linkKind: "CUSTOMER",
          token: tokenOf(linkPath),
          requestType: "CONSENT_WITHDRAWAL",
          requesterRole: "SELF",
          contactChannel: "EMAIL",
          contact: customerEmail,
          requestNote: null,
          acknowledgedNoticeVersion: noticeVersion,
        },
      );
      evidence("폐기 링크 동의 철회 요청 접수(BE 직접 호출)", revokedIntake.status);
      expect(revokedIntake.status).toBe(201);
      expect(typeof revokedIntake.body.receiptCode).toBe("string");
    } finally {
      await revoked.context.close();
    }

    // 10) 만료된 링크: 격리 DB에서 현재 링크의 만료 시각만 과거로 바꾼다.
    sqlExec(
      `UPDATE visit_customer_link SET expires_at = TIMESTAMPTZ '2020-01-01 00:00:00+00' WHERE coordination_id = ${coordinationId} AND revoked_at IS NULL`,
    );
    const expired = await openPublicPage(browser);
    try {
      await expired.page.goto(reissuedPath);
      await expect(
        expired.page.getByRole("heading", { name: "링크를 열 수 없습니다" }),
      ).toBeVisible();
      await expect(
        expired.page.getByText("선택 동의 철회도 아래 내 정보 요청하기에서 접수할 수 있습니다."),
      ).toBeVisible();
      const expiredStatus = await pageApi<GuestStatus>(
        expired.page,
        "POST",
        `${consentsPath}/read`,
        guestBody(reissuedPath),
      );
      evidence("만료 링크 동의 상태 조회", expiredStatus.status);
      expect(expiredStatus.status).toBe(200);
      const expiredRecord = await pageApi<{ code: string }>(
        expired.page,
        "POST",
        consentsPath,
        guestBody(reissuedPath, {
          noticeVersion: expiredStatus.body.noticeVersion,
          copyVersion: emailPurpose.copy.version,
          purposeCodes: ["CUSTOMER_EMAIL_VERIFICATION"],
        }),
      );
      evidence("만료 링크 동의 기록 시도", expiredRecord.status);
      expect(expiredRecord.status).toBe(404);
      expect(expiredRecord.body.code).toBe("PUBLIC_LINK_EXPIRED");

      await expired.page.getByRole("button", { name: "내 정보 요청하기" }).click();
      const expiredDialog = expired.page.getByRole("dialog", { name: "내 정보 요청하기" });
      await expiredDialog.getByRole("radio", { name: "동의 철회" }).check({ force: true });
      await expiredDialog.getByRole("textbox", { name: /^이메일/ }).fill(customerEmail);
      await clickAndExpect(
        expired.page,
        () => expiredDialog.getByRole("button", { name: "요청 접수" }).click(),
        "POST",
        "/api/public/privacy-intakes",
        "만료 링크 동의 철회 요청 접수",
        201,
      );
      await expect(expiredDialog.getByLabel("접수 확인 코드", { exact: true })).toHaveValue(
        /^[A-Za-z0-9_-]{16,}$/,
      );
    } finally {
      await expired.context.close();
    }
  } finally {
    await context.close();
  }
});
