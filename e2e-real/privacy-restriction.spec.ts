import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { createCustomer, createProperty, issueApproval, phoneOf } from "./support/followup";
import {
  forceCheck,
  openPublicPage,
  pageApi,
  PASSWORD,
  pickVisitCandidate,
  pickVisitCustomer,
} from "./support/flows";
import { publishConsentDocuments } from "./support/consent-docs";
import { ensureWorld, loginAs, type JourneyWorld } from "./support/journey-world";
import {
  buildConsentView,
  GuestLinkConsentSchema,
  privacyConsentFields,
} from "../src/features/visit/model/guest-link-consent";
import { DB_CONTAINER, DB_NAME, sqlExec } from "./support/tenancy-db";
import { clockOffsetMs } from "./support/env";

// 재위탁 제한 정책(RESTRICT_NEW_CUSTOMER_DATA_WRITES)을 켠 격리 BE(E2E_PRIVACY_RESTRICTION=1)에서만 도는 시험이다.
// 다른 시험이 끝난 뒤 맨 마지막에 돌고, 격리 사무소(여정 A)에서만 제한 상태를 만든다. 다른 사무소는 건드리지 않는다.
// BE는 이행 기간 종료일과 신규 승인 시행일을 먼 날짜로 두므로, 제한은 (1) 사무소 승인일을 시행일 뒤로 옮기거나
// (2) 필수 동의를 철회했을 때만 걸린다. 증거 줄에는 단계 이름과 HTTP 상태만 남긴다.
test.skip(
  process.env.E2E_PRIVACY_RESTRICTION !== "1",
  "E2E_PRIVACY_RESTRICTION=1 인 격리 BE에서만 실행한다",
);
test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

const RUN = Date.now().toString(36).slice(-5);
const DOC_VERSION = `R${RUN}`;
const OFFICE_CONSENT_PATH = "/api/offices/current/subprocessing-consent";
const FAR_DATE = "2099-12-31";

const HEADLINE = "새 개인정보 저장과 새 방문 링크 발송이 제한 중입니다.";
const ALLOWED_TITLE = "제한 중에도 쓸 수 있는 업무";
const OWNER_ONLY = "대표가 동의해야 합니다";
const DEFAULT_ALLOWED = [
  "조회",
  "자료 내보내기",
  "자료 반환",
  "권리 요청·정정·삭제",
  "링크 폐기·재발급·연장",
  "방문 취소",
  "동의 철회",
  "재위탁 동의 화면",
  "구독·결제·해지",
  "지원 문의",
  "기존 링크로 받은 고객·승인자 응답",
];

type OfficeConsent = {
  enabled: boolean;
  open: boolean;
  graceEndsOn: string | null;
  graceActive: boolean;
  postGracePolicy: string | null;
  restricted: boolean;
  effectiveOn: string | null;
  canManage: boolean;
  allowedTasks: string[];
  current: { noticeVersion: string; providerListVersion: string } | null;
  copy: { version: string };
  purposes: { purposeCode: string; requirement: string; label: string }[];
};
type ConsentRequiredBody = {
  code: string;
  restrictedKind?: string;
  consentPath?: string;
  allowedTasks?: string[];
};

let world: JourneyWorld;
let propertyName = "";
let customerName = "";
let coordinationPath = "";
let approverToken = "";
let approverLinkPath = "";
let approverManagePath = "";
let draftId = 0;

function evidence(step: string, status: number | string) {
  console.log(`SAIRO-EVIDENCE 제한 ${step} HTTP ${status}`);
}

function seoulAt(days: number, time: string) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
    new Date(Date.now() + clockOffsetMs() + days * 86_400_000),
  );
  return `${day}T${time}:00+09:00`;
}

const approverConditions = "/api/public/approver-property-links/access/conditions";
const customerVisit = "/api/public/customer-visit-links/access";
async function fixtureNotice(page: Page, audience: "customer" | "approver", token: string) {
  expect(DB_CONTAINER).toBe("sairo-launch-postgres");
  expect(DB_NAME).toBe("sairo_launch_e2e");
  // 최초 등록 전에는 활성 조건이 없어 조건 조회가 404다. 화면과 같이 방문 요청 목록의 현 고지를 읽는다.
  const base =
    audience === "customer"
      ? customerVisit
      : "/api/public/approver-property-links/access/visit-requests";
  const result = await pageApi<{ privacyNotice: { noticeVersion: string; consent?: unknown } }>(
    page,
    "POST",
    base + "/read",
    { token },
  );
  evidence(audience + " 격리 링크 고지", result.status);
  expect(result.status).toBe(200);
  const { noticeVersion, consent } = result.body.privacyNotice;
  if (!noticeVersion?.trim()) throw new Error("격리 링크에 고지 버전이 없습니다.");
  const view =
    consent === undefined || consent === null
      ? null
      : buildConsentView(audience, GuestLinkConsentSchema.parse(consent));
  if (view && (!view.ok || !view.copyVersion?.trim())) throw new Error("격리 고지 원문 대조 실패");
  return { acknowledgedNoticeVersion: noticeVersion, ...privacyConsentFields(view) };
}

async function prepareExistingVisit(page: Page, coordinationId: number, customerToken: string) {
  const prefix = `/api/visit-coordinations/${coordinationId}`;
  const conditions = await pageApi(page, "PUT", approverConditions, {
    token: approverToken,
    payload: {
      appliesFrom: seoulAt(0, "00:00"),
      appliesUntil: seoulAt(30, "23:00"),
      windows: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        windowType: "WEEKDAY",
        weekday,
        startsTime: "09:00",
        endsTime: "20:00",
        isException: false,
      })),
      impactAcknowledged: false,
      ...(await fixtureNotice(page, "approver", approverToken)),
    },
  });
  evidence("제한 전 승인자 조건", conditions.status);
  expect(conditions.status).toBeLessThan(300);
  const times = await pageApi(page, "POST", customerVisit + "/available-times", {
    token: customerToken,
    payload: {
      ...(await fixtureNotice(page, "customer", customerToken)),
      timeSlots: [{ startsAt: seoulAt(2, "10:00"), endsAt: seoulAt(2, "12:00") }],
    },
  });
  evidence("제한 전 방문 가능 시간", times.status);
  expect(times.status).toBeLessThan(300);
  const detail = await pageApi<{
    candidateProperties: { candidatePropertyId: number }[];
    version: number;
  }>(page, "GET", prefix);
  expect(detail.status).toBe(200);
  const [candidate] = detail.body.candidateProperties;
  if (!candidate) throw new Error("Missing visit candidate");
  await page.goto(coordinationPath);
  const scheduleRow = page.getByRole("listitem").filter({ has: page.getByLabel("방문 순서") });
  await scheduleRow.getByLabel("방문 순서").fill("1");
  await scheduleRow.getByLabel("방문 소요시간 (분)").fill("30");
  await scheduleRow.getByLabel("다음 매물까지 이동시간 (분)").fill("0");
  const schedule = observe(page, "PUT", /\/api\/visit-coordinations\/\d+\/schedule$/);
  await page.getByRole("button", { name: "일정 저장" }).click();
  const scheduleResponse = await schedule;
  evidence("기존 방문 일정 저장", scheduleResponse.status());
  if (!scheduleResponse.ok()) {
    const result = (await scheduleResponse.json()) as { code?: string };
    throw new Error(`Schedule was not saved: ${scheduleResponse.status()} ${result.code ?? ""}`);
  }
  const request = await pageApi(page, "POST", `${prefix}/visit-requests`, {
    candidatePropertyId: candidate.candidatePropertyId,
    requestedStartAt: seoulAt(2, "10:00"),
    requestedEndAt: seoulAt(2, "10:30"),
    expectedDurationMinutes: 30,
  });
  expect(request.status).toBeLessThan(300);
}

/**
 * 서버는 사무소 승인일을 office_registration.reviewed_at(status APPROVED·REVOKED)으로 판정한다.
 * 이 사무소의 승인 기록 한 건의 심사 시각만 옮기고, 정확히 한 건이 바뀌었는지 확인한다.
 */
function setOfficeApprovedAt(officeId: number, reviewedAtSql: string) {
  const changed = sqlExec(
    `WITH moved AS (UPDATE office_registration SET reviewed_at = ${reviewedAtSql}` +
      ` WHERE resulting_office_id = ${officeId} AND status IN ('APPROVED','REVOKED')` +
      ` AND reviewed_at IS NOT NULL RETURNING id) SELECT count(*) FROM moved`,
  );
  expect(changed).toBe("1");
}

/** 승인일을 시행일(2099-12-31) 뒤로 옮겨 서버가 이 사무소를 신규 승인 사무소로 보게 한다. */
function markOfficeNew(officeId: number) {
  setOfficeApprovedAt(officeId, "TIMESTAMPTZ '2100-01-05 09:00:00+09'");
}

/** 승인일을 시행일 앞으로 돌려 기존 사무소로 만든다. 이행 기간은 끝나지 않았으므로 철회가 없으면 제한이 없다. */
function markOfficeExisting(officeId: number) {
  setOfficeApprovedAt(officeId, "now() - interval '30 days'");
}

/** 동의 상태를 읽고 실제 응답 상태를 증거 줄로 남긴다. */
async function readStatus(page: Page, step: string) {
  const status = await pageApi<OfficeConsent>(page, "GET", OFFICE_CONSENT_PATH);
  evidence(step, status.status);
  expect(status.status).toBe(200);
  return status.body;
}

function requiredConsentBody(status: OfficeConsent) {
  if (!status.current) throw new Error("재위탁 동의 기준 문서가 게시되지 않았습니다");
  return {
    noticeVersion: status.current.noticeVersion,
    providerListVersion: status.current.providerListVersion,
    copyVersion: status.copy.version,
    purposeCodes: status.purposes
      .filter((p) => p.requirement === "REQUIRED")
      .map((p) => p.purposeCode),
  };
}

async function recordRequired(page: Page, step: string) {
  const status = await readStatus(page, "재위탁 상태 조회(동의 기록 준비)");
  const recorded = await pageApi(page, "POST", OFFICE_CONSENT_PATH, requiredConsentBody(status));
  evidence(step, recorded.status);
  expect(recorded.status).toBe(200);
}

/** 제한 안내 상자 안에 허용 업무 제목과 목록이 모두 있는지 확인한다. */
async function expectAllowedList(page: Page, labels: readonly string[] = DEFAULT_ALLOWED) {
  const notice = page.locator("[data-restricted='true']").first();
  await expect(notice.getByText(ALLOWED_TITLE)).toBeVisible();
  for (const label of labels) await expect(notice.getByText(label, { exact: true })).toBeVisible();
}

function waitForPost(page: Page, path: RegExp) {
  return page.waitForResponse(
    (r: Response) => r.request().method() === "POST" && path.test(new URL(r.url()).pathname),
  );
}

async function fillCustomerForm(page: Page, name: string, manager: string, phone: string) {
  await page.goto("/customers/new");
  await page.getByLabel(/^이름/).fill(name);
  await page.getByLabel("연락처", { exact: true }).fill(phone);
  await page.getByLabel("이메일 주소").fill(`e2e-restrict-${RUN}@example.com`);
  await page.getByLabel(/^담당자/).selectOption({ label: manager });
  await page.getByLabel(/^수집 경로/).fill("전화 문의");
  await page.getByLabel(/^처리 근거/).selectOption("CONSENT");
  await page.getByLabel(/^수집 목적/).fill("매물 상담");
  await page.getByLabel(/^보유 기한/).fill("2029-11-10");
}

/** 대표가 새 저장을 막혔을 때 뜨는 안내 창: 허용 업무와 동의 화면 링크가 있다. */
async function expectConsentRequiredDialog(page: Page) {
  const dialog = page.getByRole("dialog", { name: "재위탁 동의가 필요합니다" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(ALLOWED_TITLE)).toBeVisible();
  await expect(dialog.getByRole("link", { name: "동의 화면으로" })).toHaveAttribute(
    "href",
    "/privacy/subprocessing",
  );
  return dialog;
}

/** 요청을 보내기 전에 걸어 두고 나중에 실제 응답 상태를 받는다. */
function observe(page: Page, method: string, path: RegExp) {
  const pending = page.waitForResponse(
    (r: Response) => r.request().method() === method && path.test(new URL(r.url()).pathname),
  );
  pending.catch(() => undefined);
  return pending;
}

/** 대표가 아닌 구성원에게는 제한 사유·날짜·허용 업무가 보이지 않는지 확인한다. */
async function expectOnlyOwnerOnly(page: Page) {
  await expect(page.locator("[data-restricted='true']")).toHaveCount(0);
  await expect(page.getByText(HEADLINE)).toHaveCount(0);
  await expect(page.getByText(ALLOWED_TITLE)).toHaveCount(0);
  await expect(page.getByText(/시행일|제한되었습니다/)).toHaveCount(0);
}

/** 동의 화면과 홈 재위탁 배너에 제한이라는 말이 없는지 확인한다(다른 업무 안내의 문구는 보지 않는다). */
async function expectNoRestrictionWording(page: Page) {
  await expect(page.locator("[data-restricted='true']")).toHaveCount(0);
  await expect(page.getByText(HEADLINE)).toHaveCount(0);
  await expect(page.getByText(ALLOWED_TITLE)).toHaveCount(0);
  await expect(
    page.getByText(/필수 재위탁 동의가 없어 제한되었습니다|제한될 수 있습니다/),
  ).toHaveCount(0);
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

test("격리 운영자가 재위탁 동의 기준 문서를 게시한다", async ({ browser, request }) => {
  await publishConsentDocuments(
    browser,
    request,
    {
      version: DOC_VERSION,
      noticeFirstLine: `제한 시험용 처리위탁 안내 ${RUN}`,
      providerFirstLine: `제한 시험용 수탁사 목록 ${RUN}`,
    },
    evidence,
  );
});

test("제한 전: 서버가 restricted=false면 동의가 없어도 제한 안내가 없고 업무 자료를 만들 수 있다", async ({
  browser,
}) => {
  propertyName = `제한시험매물${RUN}`;
  customerName = `제한시험고객${RUN}`;
  const owner = await loginAs(browser, world.a.owner.email);
  try {
    const page = owner.page;
    const status = await readStatus(page, "재위탁 상태 조회(제한 전)");
    expect(status).toMatchObject({
      enabled: true,
      open: true,
      graceEndsOn: FAR_DATE,
      graceActive: true,
      postGracePolicy: "RESTRICT_NEW_CUSTOMER_DATA_WRITES",
      restricted: false,
      effectiveOn: FAR_DATE,
      canManage: true,
    });

    // 필수 동의가 없어도 서버가 제한이 아니라고 했으므로 홈과 동의 화면에 제한이라는 말이 없다.
    await page.goto("/home");
    await expect(page.getByRole("heading", { name: "재위탁 동의가 필요합니다" })).toBeVisible();
    await expectNoRestrictionWording(page);
    await page.goto("/privacy/subprocessing");
    await expect(page.getByRole("heading", { name: "재위탁 동의", exact: true })).toBeVisible();
    await expect(page.getByText(/이행 기간|시행일/)).toHaveCount(0);
    await expectNoRestrictionWording(page);

    // 제한 전에 만든 고객·매물·방문 조율·고객 링크는 제한 중 허용 업무(링크 재발급 등)를 확인하는 데 쓴다.
    const manager = world.a.owner.name;
    const propertySaved = observe(page, "POST", /^\/api\/properties$/);
    const propertyPath = await createProperty(page, propertyName, manager);
    evidence("제한 전 매물 저장", (await propertySaved).status());
    approverManagePath = `${propertyPath}/access-approvals`;
    approverToken = await issueApproval(
      page,
      propertyPath,
      `제한승인자${RUN}`,
      phoneOf("7"),
      seoulAt(-1, "00:00").slice(0, 10),
    );
    const approvals = await pageApi<{ items: { approvalId: number }[] }>(
      page,
      "GET",
      `/api${approverManagePath}`,
    );
    const [approval] = approvals.body.items;
    if (!approval) throw new Error("Missing approval");
    approverLinkPath = `/api${approverManagePath}/${approval.approvalId}/approver-property-link`;
    const propertyId = Number(propertyPath.split("/").at(-1));

    await page.goto(`/contracts/new?propertyId=${propertyId}`);
    await page.getByLabel(/거래 유형/).selectOption("SALE");
    await page.getByLabel(/담당자/).selectOption({ label: manager });
    await page.getByLabel("매도·임대인 1 이름").fill(`기존당사자${RUN}`);
    const draftSaved = observe(page, "POST", /\/api\/properties\/\d+\/contracts\/drafts$/);
    await page.getByRole("button", { name: "초안 저장" }).click();
    const draft = await draftSaved;
    expect(draft.status()).toBe(201);
    draftId = ((await draft.json()) as { contractId: number }).contractId;
    const customerSaved = observe(page, "POST", /^\/api\/customers$/);
    await createCustomer(
      page,
      customerName,
      `e2e-restrict-ok-${RUN}@example.com`,
      manager,
      phoneOf(RUN),
    );
    evidence("제한 전 고객 저장", (await customerSaved).status());
    await page.goto("/coordinations/new");
    await pickVisitCustomer(page, customerName);
    await pickVisitCandidate(page, propertyName);
    const coordinationSaved = observe(page, "POST", /^\/api\/visit-coordinations$/);
    await page.getByRole("button", { name: "조율 만들기" }).click();
    await expect(page).toHaveURL(/\/coordinations\/\d+$/);
    evidence("제한 전 방문 조율 저장", (await coordinationSaved).status());
    coordinationPath = new URL(page.url()).pathname;
    const linkIssued = observe(page, "POST", /^\/api\/visit-coordinations\/\d+\/customer-link$/);
    await page.getByRole("button", { name: "고객 링크 발급" }).click();
    await expect(page.getByLabel("발급된 링크")).toBeVisible();
    evidence("제한 전 고객 링크 발급", (await linkIssued).status());
    const issuedUrl = new URL(await page.getByLabel("발급된 링크").inputValue());
    const customerToken = issuedUrl.hash.slice(1) || issuedUrl.pathname.split("/").at(-1);
    if (!customerToken) throw new Error("Missing customer token");
    const coordinationId = Number(coordinationPath.split("/").at(-1));
    await prepareExistingVisit(page, coordinationId, customerToken);
  } finally {
    await owner.context.close();
  }
});

test("제한 중(신규 승인 사무소): 서버 값으로 제한 안내를 보이고, 허용 업무는 되고, 새 저장·새 링크는 403과 안내 창이다", async ({
  browser,
}) => {
  markOfficeNew(world.a.officeId);
  const owner = await loginAs(browser, world.a.owner.email);
  try {
    const page = owner.page;
    const status = await readStatus(page, "재위탁 상태 조회(제한 중)");
    expect(status).toMatchObject({ restricted: true, effectiveOn: FAR_DATE, enabled: true });
    expect(status.allowedTasks).toEqual(
      expect.arrayContaining(["LINK_EXTEND", "RETURN", "CONSENT_SCREEN"]),
    );

    // 홈 배너: 제한 사실, 허용 업무, 동의 화면 링크(시행일·이행 기간 문장은 없다).
    await page.goto("/home");
    const banner = page.getByRole("region", { name: "재위탁 동의가 필요합니다" });
    await expect(banner.getByText(HEADLINE)).toBeVisible();
    await expect(banner.getByText(/시행일|이행 기간/)).toHaveCount(0);
    await expectAllowedList(page);
    await expect(banner.getByRole("link", { name: "동의 화면으로" })).toHaveAttribute(
      "href",
      "/privacy/subprocessing",
    );

    // 동의 화면: 같은 안내와 동의 버튼(이행 기간·시행일 문장은 없다).
    await page.goto("/privacy/subprocessing");
    await readStatus(page, "재위탁 동의 화면 조회(제한 중 허용)");
    await expect(page.getByText(HEADLINE)).toBeVisible();
    await expect(page.getByText(/이행 기간|시행일/)).toHaveCount(0);
    await expectAllowedList(page);
    await expect(page.getByRole("button", { name: "선택한 항목에 동의" })).toBeVisible();

    // 허용 업무: 조회, 자료 내보내기 목록, 링크 재발급(이전 링크 폐기), 동의 화면 조회.
    const customers = await pageApi(page, "GET", "/api/customers");
    evidence("고객 조회(제한 중 허용)", customers.status);
    expect(customers.status).toBe(200);
    const exportsList = await pageApi(page, "GET", "/api/exports");
    evidence("자료 내보내기 목록(제한 중 허용)", exportsList.status);
    expect(exportsList.status).toBe(200);
    const reissued = await pageApi(
      page,
      "POST",
      `/api${coordinationPath.replace("/coordinations/", "/visit-coordinations/")}/customer-link/reissue`,
    );
    evidence("고객 링크 재발급(제한 중 허용)", reissued.status);
    expect(reissued.status).toBeLessThan(300);
    await page.goto("/exports");
    await expect(page).toHaveURL(/\/exports$/);

    const linkStatus = await pageApi<{ linkId: number; reissueAllowed: boolean }>(
      page,
      "GET",
      approverLinkPath,
    );
    expect(linkStatus.body.reissueAllowed).toBe(true);
    const blockedIssue = await pageApi<{ code: string }>(page, "POST", approverLinkPath);
    expect(blockedIssue.status).toBe(403);
    expect(blockedIssue.body.code).toBe("SUBPROCESSING_CONSENT_REQUIRED");
    await page.goto(approverManagePath);
    await page.getByRole("button", { name: "링크 재발급", exact: true }).click();
    const reissueRequests: string[] = [];
    page.on("request", (sent) => {
      if (
        sent.method() === "POST" &&
        /\/approver-property-link\/reissue$/.test(new URL(sent.url()).pathname)
      ) {
        reissueRequests.push(sent.url());
      }
    });
    const replace = observe(page, "POST", /\/approver-property-link\/reissue$/);
    // 확인 버튼을 연달아 눌러도 재발급 요청은 한 번만 나간다.
    await page
      .getByRole("dialog", { name: "승인자 링크를 재발급하시겠습니까?" })
      .getByRole("button", { name: "재발급" })
      .dblclick();
    const replacement = await replace;
    expect(new URL(replacement.url()).searchParams.get("expectedLinkId")).toBe(
      String(linkStatus.body.linkId),
    );
    expect(replacement.status()).toBe(201);
    const newLink = (await replacement.json()) as { linkId: number; publicUrl: string };
    expect(newLink.linkId).not.toBe(linkStatus.body.linkId);
    const issued = page.getByRole("dialog", { name: "승인자 링크", exact: true });
    const displayed = await issued.getByLabel("발급된 링크").inputValue();
    expect(displayed === newLink.publicUrl).toBe(true);
    await issued.getByRole("button", { name: "닫기" }).first().click();
    // 화면이 보낸 재발급 요청은 한 번뿐이다(아래 409 확인은 시험이 직접 보내는 요청이라 따로 센다).
    expect(reissueRequests).toHaveLength(1);
    const old = await pageApi(page, "POST", approverConditions + "/read", { token: approverToken });
    expect(old.status).toBe(404);
    const stale = await pageApi<{ code: string }>(
      page,
      "POST",
      `${approverLinkPath}/reissue?expectedLinkId=${linkStatus.body.linkId}`,
    );
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("VERSION_CONFLICT");
    // 시험이 보낸 409 확인 1건만 더해졌고, 화면의 늦은 중복 요청은 없다.
    expect(reissueRequests).toHaveLength(2);
    evidence("기존 승인자 링크 교체 및 폐기", replacement.status());

    // 재발급 요청 주소에는 링크 ID만 있고 토큰은 없다. 새 토큰은 브라우저 저장소에 남지 않는다.
    const issuedUrl = new URL(newLink.publicUrl);
    const newToken = issuedUrl.hash.slice(1) || issuedUrl.pathname.split("/").at(-1) || "";
    expect(newToken.length > 0 && newToken !== approverToken).toBe(true);
    expect(
      reissueRequests.every((sent) => !sent.includes(newToken) && !sent.includes(approverToken)),
    ).toBe(true);
    const staffStorage = await page.evaluate(() =>
      JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
    );
    expect(staffStorage.includes(newToken) || staffStorage.includes(approverToken)).toBe(false);

    // 새 링크로는 승인자 화면에 들어가고, 이전 링크는 열 수 없다는 안내만 보인다.
    const approverContext = await browser.newContext();
    try {
      const approverPage = await approverContext.newPage();
      for (const [token, expected, fresh] of [
        [newToken, 200, true],
        [approverToken, 404, false],
        [approverToken, 404, true],
      ] as const) {
        // 같은 문서에서 해시만 바꾸면 새 문서 응답은 없다. 폐기 링크는 새 탭에서도 따로 확인한다.
        const target = fresh && expected === 404 ? await approverContext.newPage() : approverPage;
        const read = target.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            new URL(response.url()).pathname ===
              "/api/public/approver-property-links/access/conditions/read",
          { timeout: 25_000 },
        );
        const [response, document] = await Promise.all([read, target.goto(`/approver#${token}`)]);
        if (fresh) {
          expect(document?.headers()["referrer-policy"]).toBe("no-referrer");
          expect(document?.headers()["cache-control"]).toContain("no-store");
        } else {
          expect(document === null).toBe(true);
        }
        expect(response.status()).toBe(expected);
        expect(new URL(response.url()).search).toBe("");
        const body = response.request().postDataJSON();
        expect(Object.keys(body)).toEqual(["token"]);
        expect(body.token === token).toBe(true);
        if (expected === 404) {
          await expect(
            target.getByRole("heading", { name: "링크를 열 수 없습니다" }),
          ).toBeVisible();
        } else {
          await expect(target.getByRole("heading", { name: "링크를 열 수 없습니다" })).toHaveCount(
            0,
          );
        }
        const approverStorage = await target.evaluate(() =>
          JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
        );
        expect(approverStorage.includes(token)).toBe(false);
        evidence(
          `승인자 공개 링크 진입(${expected === 200 ? "새 링크" : fresh ? "이전 링크 새 탭" : "이전 링크 같은 탭"})`,
          response.status(),
        );
      }
    } finally {
      await approverContext.close();
    }

    // 다른 사무소는 이 승인의 링크를 재발급할 수 없고, 현재 링크도 바뀌지 않는다.
    const other = await loginAs(browser, world.b.owner.email);
    try {
      const foreign = await pageApi<{ code: string }>(
        other.page,
        "POST",
        `${approverLinkPath}/reissue?expectedLinkId=${newLink.linkId}`,
      );
      evidence("다른 사무소 승인자 링크 재발급", foreign.status);
      expect(foreign.status).toBe(404);
    } finally {
      await other.context.close();
    }
    const unchanged = await pageApi<{ linkId: number; hasActiveLink: boolean }>(
      page,
      "GET",
      approverLinkPath,
    );
    expect(unchanged.body).toMatchObject({ linkId: newLink.linkId, hasActiveLink: true });

    // 현재 링크가 없으면 재발급은 상태 오류(INVALID_TRANSITION)로 거절된다.
    const revoked = await pageApi(page, "DELETE", approverLinkPath);
    evidence("승인자 링크 폐기(제한 중 허용)", revoked.status);
    expect(revoked.status).toBeLessThan(300);
    const noLink = await pageApi<{ code: string }>(
      page,
      "POST",
      `${approverLinkPath}/reissue?expectedLinkId=${newLink.linkId}`,
    );
    evidence("링크 없는 승인자 링크 재발급", noLink.status);
    expect(noLink.status).toBe(409);
    expect(noLink.body.code).toBe("INVALID_TRANSITION");

    const beforeDraft = await pageApi<{ sellerLandlordParties: { partyId: number }[] }>(
      page,
      "GET",
      `/api/contracts/${draftId}`,
    );
    const beforeParty = beforeDraft.body.sellerLandlordParties[0];
    if (!beforeParty) throw new Error("Missing existing draft party");
    await page.goto(`/contracts/${draftId}`);
    await page.getByRole("link", { name: "초안 수정" }).click();
    await page.getByLabel("매도·임대인 1 이름").fill(`정정당사자${RUN}`);
    const draftCorrection = observe(page, "PATCH", /\/api\/contracts\/\d+\/draft$/);
    await page.getByRole("button", { name: "초안 저장" }).click();
    const correctedDraft = await draftCorrection;
    expect(correctedDraft.status()).toBe(200);
    expect(correctedDraft.request().postDataJSON()).toMatchObject({
      sellerLandlordParties: [{ partyId: beforeParty.partyId, name: `정정당사자${RUN}` }],
    });
    await page.getByRole("link", { name: "초안 수정" }).click();
    await page.getByLabel("매도·임대인 1 연락처").fill(phoneOf("9"));
    const newContact = observe(page, "PATCH", /\/api\/contracts\/\d+\/draft$/);
    await page.getByRole("button", { name: "초안 저장" }).click();
    const blockedContact = await newContact;
    expect(blockedContact.status()).toBe(403);
    expect(((await blockedContact.json()) as ConsentRequiredBody).code).toBe(
      "SUBPROCESSING_CONSENT_REQUIRED",
    );
    await expectConsentRequiredDialog(page);
    evidence("기존 계약 당사자 이름 정정", correctedDraft.status());
    evidence("기존 계약 당사자 새 연락처 거절", blockedContact.status());

    // 새 개인정보 저장: 서버가 403 SUBPROCESSING_CONSENT_REQUIRED, 화면은 일반 오류 대신 안내 창.
    await fillCustomerForm(page, `제한막힘고객${RUN}`, world.a.owner.name, phoneOf(`${RUN}9`));
    const savedCustomer = waitForPost(page, /^\/api\/customers$/);
    await page.getByRole("button", { name: "등록", exact: true }).click();
    const customerResponse = await savedCustomer;
    evidence("새 고객 저장(제한 중 거절)", customerResponse.status());
    expect(customerResponse.status()).toBe(403);
    const customerBody = (await customerResponse.json()) as ConsentRequiredBody;
    expect(customerBody.code).toBe("SUBPROCESSING_CONSENT_REQUIRED");
    expect(customerBody.restrictedKind).toBe("CUSTOMER_DATA_SAVE");
    expect(customerBody.consentPath).toBeTruthy();
    expect(customerBody.allowedTasks).toEqual(
      expect.arrayContaining(["VIEW", "EXPORT", "RETURN", "CONSENT_WITHDRAWAL", "CONSENT_SCREEN"]),
    );
    const customerDialog = await expectConsentRequiredDialog(page);
    // 서버가 허용 업무 코드를 주므로 안내 창은 그 코드의 한국어 표시를 쓴다.
    await expect(customerDialog.getByText("자료 내보내기", { exact: true })).toBeVisible();
    await expect(page).not.toHaveURL(/\/customers\/\d+$/);
    await customerDialog.getByRole("button", { name: "닫기" }).click();
    await expect(customerDialog).toBeHidden();

    // 새 방문 링크: 같은 코드, 종류만 NEW_VISIT_LINK.
    await page.goto("/coordinations/new");
    await pickVisitCustomer(page, customerName);
    await pickVisitCandidate(page, propertyName);
    const savedCoordination = waitForPost(page, /^\/api\/visit-coordinations$/);
    await page.getByRole("button", { name: "조율 만들기" }).click();
    const coordinationResponse = await savedCoordination;
    evidence("새 방문 조율 저장(제한 중 거절)", coordinationResponse.status());
    expect(coordinationResponse.status()).toBe(403);
    const coordinationBody = (await coordinationResponse.json()) as ConsentRequiredBody;
    expect(coordinationBody.code).toBe("SUBPROCESSING_CONSENT_REQUIRED");
    expect(coordinationBody.restrictedKind).toBe("NEW_VISIT_LINK");
    await expectConsentRequiredDialog(page);
  } finally {
    await owner.context.close();
  }
});

test("제한 중: 대표가 아닌 직원은 '대표가 동의해야 합니다'만 보고 제한 사유·날짜·허용 업무와 동의 수단은 보지 못한다", async ({
  browser,
}) => {
  const staff = await loginAs(browser, world.deputy.email);
  try {
    const page = staff.page;
    const status = await readStatus(page, "재위탁 상태 조회(직원, 제한 중)");
    expect(status).toMatchObject({ restricted: true, canManage: false, effectiveOn: FAR_DATE });

    // 서버가 제한 중이라고 해도 대표가 아니면 안내 한 줄만 보인다.
    await page.goto("/home");
    const banner = page.getByRole("region", { name: "재위탁 동의 안내" });
    await expect(banner).toHaveText(OWNER_ONLY);
    await expect(banner.getByRole("link")).toHaveCount(0);
    await expectOnlyOwnerOnly(page);

    await page.goto("/privacy/subprocessing");
    await expect(page.getByText(OWNER_ONLY, { exact: true })).toBeVisible();
    await expectOnlyOwnerOnly(page);
    await expect(page.getByRole("checkbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "선택한 항목에 동의" })).toHaveCount(0);

    const record = await pageApi<ConsentRequiredBody>(
      page,
      "POST",
      OFFICE_CONSENT_PATH,
      requiredConsentBody(status),
    );
    evidence("재위탁 동의 기록(제한 중 직원 거절)", record.status);
    expect(record).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });
    const events = await pageApi<ConsentRequiredBody>(page, "GET", `${OFFICE_CONSENT_PATH}/events`);
    evidence("재위탁 동의 이력(제한 중 직원 거절)", events.status);
    expect(events).toMatchObject({ status: 403, body: { code: "FORBIDDEN" } });

    // 직원은 고객 등록 화면에 들어갈 수 없어 화면 대신 요청으로 확인한다. 새 방문 조율은 직원도 거절된다.
    const blocked = await pageApi<ConsentRequiredBody>(
      page,
      "POST",
      "/api/visit-coordinations",
      {},
    );
    evidence("새 방문 조율 저장(직원, 제한 중 거절)", blocked.status);
    expect(blocked.status).toBe(403);
    if (blocked.body.code === "SUBPROCESSING_CONSENT_REQUIRED") {
      expect(blocked.body.restrictedKind).toBe("NEW_VISIT_LINK");
    }
    console.log(`SAIRO-EVIDENCE 제한 직원 새 방문 조율 거절 코드 ${blocked.body.code}`);
  } finally {
    await staff.context.close();
  }
});

test("대표가 필수 동의를 기록하면 제한이 풀리고 새 저장이 된다", async ({ browser }) => {
  const owner = await loginAs(browser, world.a.owner.email);
  try {
    const page = owner.page;
    await page.goto("/privacy/subprocessing");
    await expect(page.getByText(HEADLINE)).toBeVisible();
    const status = await readStatus(page, "재위탁 상태 조회(동의 전)");
    const required = status.purposes.find((p) => p.requirement === "REQUIRED");
    if (!required) throw new Error("필수 동의 항목이 내려오지 않았습니다");
    await forceCheck(page.getByRole("checkbox", { name: required.label }));
    const recorded = page.waitForResponse(
      (r: Response) =>
        r.request().method() === "POST" && new URL(r.url()).pathname === OFFICE_CONSENT_PATH,
    );
    await page.getByRole("button", { name: "선택한 항목에 동의" }).click();
    const response = await recorded;
    evidence("재위탁 필수 동의 기록", response.status());
    expect(response.status()).toBe(200);
    await expect(page.getByText("동의를 기록했습니다.")).toBeVisible();
    await expect(page.getByText(HEADLINE)).toHaveCount(0);
    expect((await readStatus(page, "재위탁 상태 조회(동의 뒤)")).restricted).toBe(false);
    await page.goto("/home");
    await expect(page.getByText(HEADLINE)).toHaveCount(0);

    const customerSaved = observe(page, "POST", /^\/api\/customers$/);
    const created = await createCustomer(
      page,
      `제한해제고객${RUN}`,
      `e2e-restrict-after-${RUN}@example.com`,
      world.a.owner.name,
      phoneOf(`${RUN}7`),
    );
    const savedStatus = (await customerSaved).status();
    evidence("동의 뒤 새 고객 저장", savedStatus);
    expect(savedStatus).toBe(201);
    expect(created).toMatch(/^\/customers\/\d+$/);
  } finally {
    await owner.context.close();
  }
});

test("기존 사무소도 필수 동의를 철회하면 이행 기간 중이라도 바로 제한되고, 다시 동의하면 풀린다", async ({
  browser,
}) => {
  markOfficeExisting(world.a.officeId);
  const owner = await loginAs(browser, world.a.owner.email);
  try {
    const page = owner.page;
    // 기존 사무소이고 필수 동의가 효력 있으니 제한이 아니다.
    expect((await readStatus(page, "재위탁 상태 조회(기존 사무소)")).restricted).toBe(false);

    const status = await readStatus(page, "재위탁 상태 조회(철회 전)");
    const required = status.purposes
      .filter((p) => p.requirement === "REQUIRED")
      .map((p) => p.purposeCode);
    const withdrawn = await pageApi(page, "POST", `${OFFICE_CONSENT_PATH}/withdrawals`, {
      purposeCodes: required,
    });
    evidence("재위탁 필수 철회", withdrawn.status);
    expect(withdrawn.status).toBe(200);
    const afterWithdrawal = await readStatus(page, "재위탁 상태 조회(철회 뒤)");
    expect(afterWithdrawal).toMatchObject({ restricted: true, graceActive: true });

    await page.goto("/privacy/subprocessing");
    await expect(page.getByText(HEADLINE)).toBeVisible();
    await expect(page.getByText(/이행 기간|시행일/)).toHaveCount(0);
    await expectAllowedList(page);

    await fillCustomerForm(page, `제한철회고객${RUN}`, world.a.owner.name, phoneOf(`${RUN}6`));
    const saved = waitForPost(page, /^\/api\/customers$/);
    await page.getByRole("button", { name: "등록", exact: true }).click();
    const response = await saved;
    evidence("새 고객 저장(철회 뒤 거절)", response.status());
    expect(response.status()).toBe(403);
    await expectConsentRequiredDialog(page);
    const dialog = page.getByRole("dialog", { name: "재위탁 동의가 필요합니다" });
    await dialog.getByRole("button", { name: "닫기" }).click();

    await recordRequired(page, "재위탁 필수 재동의 기록");
    await page.goto("/privacy/subprocessing");
    await expect(page.getByText(HEADLINE)).toHaveCount(0);
    expect((await readStatus(page, "재위탁 상태 조회(재동의 뒤)")).restricted).toBe(false);
  } finally {
    await owner.context.close();
  }
});

test("제한 중 종료된 격리 사무소는 반환 권한 재인증 뒤 자료 내보내기를 요청할 수 있다", async ({
  browser,
}) => {
  const owner = await loginAs(browser, world.a.owner.email);
  try {
    const withdrawn = await pageApi(owner.page, "POST", `${OFFICE_CONSENT_PATH}/withdrawals`, {
      purposeCodes: ["SERVICE_INFRA"],
    });
    expect(withdrawn.status).toBe(200);
    expect((await readStatus(owner.page, "반환 사무소 재위탁 제한 상태")).restricted).toBe(true);
  } finally {
    await owner.context.close();
  }

  // 다른 시험이 끝난 뒤 이 격리 사무소에만 정상 종료와 반환 권한을 준비한다.
  const grantId = Number(
    sqlExec(
      `WITH ended AS (
        UPDATE subscription SET status = 'ENDED', ended_at = now()
        WHERE office_id = ${world.a.officeId}
        RETURNING office_id, ended_at
      ), granted AS (
        INSERT INTO return_grant (office_id, granted_to_user_id, granted_at, expires_at)
        SELECT e.office_id, m.user_id, e.ended_at, e.ended_at + interval '30 days'
        FROM ended e JOIN office_membership m ON m.office_id = e.office_id
        WHERE m.role = 'OWNER' AND m.status = 'APPROVED'
        RETURNING id
      ) SELECT id FROM granted`,
    ),
  );
  expect(Number.isSafeInteger(grantId) && grantId > 0).toBe(true);

  const guest = await openPublicPage(browser);
  try {
    const page = guest.page;
    await page.goto(`/grant?type=return&grantId=${grantId}`);
    await page.getByLabel("비밀번호").fill(PASSWORD);
    const auth = waitForPost(page, /^\/api\/grant-auth\/return$/);
    await page.getByRole("button", { name: "이메일 비밀번호로 확인" }).click();
    const authStatus = (await auth).status();
    evidence("자료 반환 재인증", authStatus);
    expect(authStatus).toBe(200);
    await expect(page).toHaveURL(/\/return$/);
    const status = await pageApi(page, "GET", "/api/return-grants/current");
    evidence("반환 권한 조회(제한 사무소)", status.status);
    expect(status.status).toBe(200);
    const exportRequest = waitForPost(page, /^\/api\/return-grants\/\d+\/export$/);
    await page.getByRole("button", { name: "자료 내보내기" }).click();
    const exportStatus = (await exportRequest).status();
    evidence("자료 반환 내보내기 접수(제한 사무소)", exportStatus);
    expect(exportStatus).toBe(200);
  } finally {
    await guest.context.close();
  }
});
