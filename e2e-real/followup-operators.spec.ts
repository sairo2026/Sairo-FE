import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext } from "@playwright/test";
import { expect, test } from "./support/test";
import { FRONT_ORIGIN } from "./support/env";
import { loginViaUi, pageApi } from "./support/flows";
import { ensureWorld, type JourneyWorld } from "./support/journey-world";
import { capturedMessage } from "./support/messages";
import { registerOffice } from "./support/office-setup";
import {
  adminSession,
  enrollOperator,
  hasStoredOperator,
  operatorStepUp,
  storedOperatorLogin,
  xsrfHeaders,
  type OperatorSession,
} from "./support/ops";
import { dbConfigured, sqlRows, sqlValue } from "./support/tenancy-db";
import { shot, writeResult } from "./support/followup";

/**
 * 2nd real-stack item 4: every operator role (OperatorRole enum, 8 values) as its own synthetic
 * operator. Menus are opened in a real browser, out-of-role screens/APIs must be refused, in-role
 * writes must succeed on the isolated DB, and the two-person approval rules are exercised.
 */
test.describe.configure({ mode: "serial" });
test.skip(!dbConfigured(), "isolated DB is required");

const ROLES = [
  "SECURITY_ADMIN",
  "REVIEW",
  "SUPPORT",
  "BILLING",
  "MIGRATION",
  "PRIVACY",
  "OPS",
  "EXEC_VIEW",
] as const;
type Role = (typeof ROLES)[number];
const LABEL: Record<Role, string> = {
  SECURITY_ADMIN: "보안관리자",
  REVIEW: "심사담당",
  SUPPORT: "고객지원",
  BILLING: "결제담당",
  MIGRATION: "이전담당",
  PRIVACY: "개인정보담당",
  OPS: "운영담당",
  EXEC_VIEW: "경영조회",
};
const WORK: Role[] = ROLES.filter((r) => r !== "EXEC_VIEW");
// src/features/ops/model/menu.ts (OPS_MENU), [] = every operator.
const MENU: { key: string; label: string; href: string; roles: Role[] }[] = [
  { key: "home", label: "운영 홈", href: "/ops", roles: [] },
  { key: "offices", label: "고객사", href: "/ops/offices", roles: [...ROLES] },
  { key: "members", label: "회원", href: "/ops/members", roles: WORK },
  { key: "registrations", label: "인증 심사", href: "/ops/registrations", roles: ["REVIEW"] },
  { key: "owner-transfers", label: "대표 이전", href: "/ops/owner-transfers", roles: ["REVIEW"] },
  { key: "inquiries", label: "문의·티켓", href: "/ops/inquiries", roles: ["SUPPORT"] },
  {
    key: "enterprise-leads",
    label: "기업 도입 문의",
    href: "/ops/enterprise-leads",
    roles: ["SUPPORT"],
  },
  {
    key: "visit-review-disputes",
    label: "평가 이의",
    href: "/ops/visit-review-disputes",
    roles: ["SUPPORT"],
  },
  { key: "billing", label: "결제·환불·대사", href: "/ops/billing", roles: ["BILLING"] },
  { key: "billing-refunds", label: "환불", href: "/ops/billing/refunds", roles: ["BILLING"] },
  {
    key: "billing-reconciliation",
    label: "대사",
    href: "/ops/billing/reconciliation",
    roles: ["BILLING"],
  },
  {
    key: "billing-promotions",
    label: "프로모션",
    href: "/ops/billing/promotions",
    roles: ["BILLING"],
  },
  {
    key: "billing-tax",
    label: "세금 문서",
    href: "/ops/billing/tax-documents",
    roles: ["BILLING"],
  },
  { key: "price-changes", label: "가격 변경 안내", href: "/ops/price-changes", roles: ["BILLING"] },
  {
    key: "start-customer-agreements",
    label: "시작 고객 합의",
    href: "/ops/start-customer-agreements",
    roles: ["OPS", "BILLING"],
  },
  { key: "import-support", label: "이전 지원", href: "/ops/import-support", roles: ["MIGRATION"] },
  {
    key: "privacy-requests",
    label: "개인정보 요청",
    href: "/ops/privacy-requests",
    roles: ["PRIVACY"],
  },
  {
    key: "privacy-grants",
    label: "반환·보관권한",
    href: "/ops/privacy-requests/grants",
    roles: ["PRIVACY"],
  },
  {
    key: "guest-privacy-intakes",
    label: "비회원 권리 요청",
    href: "/ops/guest-privacy-intakes",
    roles: ["PRIVACY"],
  },
  { key: "deletion-queue", label: "파기 큐", href: "/ops/deletion-queue", roles: ["PRIVACY"] },
  { key: "announcements", label: "공지", href: "/ops/announcements", roles: ["OPS"] },
  { key: "policy-documents", label: "정책 문서", href: "/ops/policy-documents", roles: ["OPS"] },
  { key: "trial-events", label: "체험 이벤트", href: "/ops/trial-events", roles: ["OPS"] },
  { key: "price-schedules", label: "요금표", href: "/ops/price-schedules", roles: ["BILLING"] },
  { key: "company-info", label: "회사 정보", href: "/ops/company-info", roles: ["OPS"] },
  { key: "launch", label: "출시 활성화", href: "/ops/launch", roles: ["OPS"] },
  {
    key: "system-jobs",
    label: "시스템 작업",
    href: "/ops/system-jobs",
    roles: ["OPS", "BILLING", "PRIVACY", "MIGRATION"],
  },
  { key: "incidents", label: "장애·사고", href: "/ops/incidents", roles: ["OPS", "PRIVACY"] },
  { key: "integrations", label: "연동 설정", href: "/ops/integrations", roles: ["OPS", "PRIVACY"] },
  { key: "retention-rules", label: "보관 규칙", href: "/ops/retention-rules", roles: ["PRIVACY"] },
  {
    key: "terms-hash-checks",
    label: "약관 해시 점검",
    href: "/ops/terms-hash-checks",
    roles: ["OPS"],
  },
  {
    key: "authority-requests",
    label: "수사기관 요청",
    href: "/ops/authority-requests",
    roles: ["PRIVACY", "SECURITY_ADMIN"],
  },
  { key: "raw-access", label: "원문 접근", href: "/ops/raw-access", roles: [] },
  { key: "raw-access-new", label: "원문 접근 요청", href: "/ops/raw-access/new", roles: [] },
  { key: "operators", label: "운영자·감사", href: "/ops/operators", roles: ["SECURITY_ADMIN"] },
  {
    key: "operator-invitations",
    label: "운영자 초대",
    href: "/ops/operators/invitations",
    roles: ["SECURITY_ADMIN"],
  },
  { key: "audit-log", label: "감사 로그", href: "/ops/audit-log", roles: ["SECURITY_ADMIN"] },
];
const NAV_KEYS = new Set(
  MENU.filter(
    (m) =>
      !m.key.includes("-") ||
      [
        "owner-transfers",
        "enterprise-leads",
        "visit-review-disputes",
        "price-changes",
        "start-customer-agreements",
        "import-support",
        "privacy-requests",
        "guest-privacy-intakes",
        "deletion-queue",
        "policy-documents",
        "trial-events",
        "price-schedules",
        "company-info",
        "system-jobs",
        "retention-rules",
        "terms-hash-checks",
        "authority-requests",
        "raw-access",
      ].includes(m.key),
  ).map((m) => m.key),
);

const RUN = Date.now().toString(36).slice(-5);
const NAMES = [...ROLES.map((r) => `op_${r}`), "op_BILLING2", "op_OPS2", "op_PRIVACY2"];
const roleOf = (name: string) => name.replace(/^op_/, "").replace(/2$/, "") as Role;
let world: JourneyWorld;
const out: Record<string, unknown> = {};

const allowed = (role: Role, roles: readonly string[]) =>
  roles.length === 0 || roles.includes(role);

async function call(ctx: BrowserContext, method: string, path: string, body?: unknown) {
  const r = await ctx.request.fetch(`${FRONT_ORIGIN}${path}`, {
    method,
    maxRedirects: 0,
    headers: {
      ...(await xsrfHeaders(ctx)),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    data: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    /* not json */
  }
  return {
    status: r.status(),
    code: (json.code as string) ?? null,
    json,
    text: text.slice(0, 200),
  };
}

const idOf = (j: Record<string, unknown>) =>
  Number(
    j.scheduleId ?? j.eventId ?? j.requestId ?? j.incidentId ?? j.id ?? j.priceScheduleId ?? 0,
  );

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

test("4-0 보안관리자가 역할별 합성 운영자를 초대하고 각자 카카오(스텁)·인증 앱으로 등록한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(1_500_000);
  const admin = await adminSession(browser);
  const invited: Record<string, unknown> = {};
  try {
    for (const name of NAMES) {
      if (hasStoredOperator(name)) continue;
      await operatorStepUp(admin);
      const role = roleOf(name);
      const email = `followup-${name.toLowerCase()}-${RUN}@example.com`.replace(/_/g, "-");
      await admin.page.goto("/ops/operators/invitations");
      await admin.page
        .getByLabel("이름", { exact: true })
        .fill(`검증${LABEL[role]}${name.endsWith("2") ? "2" : ""}`);
      await admin.page.getByLabel("이메일", { exact: true }).fill(email);
      await admin.page.getByLabel(LABEL[role], { exact: true }).check({ force: true });
      const sent = admin.page.waitForResponse(
        (r) => r.url().includes("/api/ops/operator-invitations") && r.request().method() === "POST",
      );
      await admin.page.getByRole("button", { name: "초대 보내기" }).click();
      const status = (await sent).status();
      const mail = await capturedMessage(request, "mail", email, {
        match: /ops\/invitations\/accept/,
      });
      const link =
        mail.body.match(/https?:\/\/\S+\/ops\/invitations\/accept\?token=\S+/)?.[0] ?? "";
      const url = new URL(link);
      const session = await enrollOperator(browser, name, url.pathname + url.search);
      await session.context.close();
      invited[name] = { role, inviteStatus: status, enrolled: true };
    }
  } finally {
    await admin.context.close();
  }
  out.invited = invited;
  out.operatorRows = sqlRows(
    `select a.id, a.name, a.status, string_agg(r.role, ',' order by r.role) roles from operator_account a left join operator_role_assignment r on r.operator_account_id = a.id group by a.id order by a.id`,
  );
  writeResult("item4-operators.json", out);
});

test("4-1 역할별 운영 콘솔 메뉴 전수: 메뉴 표시, 역할 밖 화면 차단 안내, 역할 안 화면 정상", async ({
  browser,
}) => {
  test.setTimeout(2_400_000);
  const rows: Record<string, unknown>[] = [];
  for (const role of ROLES) {
    const session = await storedOperatorLogin(browser, `op_${role}`);
    const { page } = session;
    const apiDenied: string[] = [];
    page.on("response", (r) => {
      const p = new URL(r.url()).pathname;
      if (p.startsWith("/api/ops/") && (r.status() === 403 || r.status() >= 500))
        apiDenied.push(`${r.status()} ${r.request().method()} ${p}`);
    });
    await page.goto("/ops");
    await page.waitForLoadState("networkidle");
    const navTexts = (await page.locator("nav a, aside a").allInnerTexts())
      .map((t) => t.trim())
      .filter(Boolean);
    const homeExec = await pageApi<Record<string, unknown>>(page, "GET", "/api/ops/home");
    await shot(page, `item4-${role}-00-home.png`, false);
    let forbiddenShot = false;
    for (const item of MENU) {
      apiDenied.length = 0;
      await page.goto(item.href);
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await page.waitForTimeout(400);
      const blocked = await page
        .getByText("이 화면을 볼 수 있는 운영 역할이 아닙니다")
        .isVisible()
        .catch(() => false);
      const errorBox = await page
        .getByRole("alert")
        .filter({ hasText: /오류|실패|불러오지 못/ })
        .count();
      const expected = allowed(role, item.roles);
      const heading = (
        await page
          .locator("main h1, main h2")
          .first()
          .innerText()
          .catch(() => "")
      ).slice(0, 40);
      const blockedFinal = blocked || heading.includes("운영 역할이 아닙니다");
      rows.push({
        role,
        menu: item.label,
        href: item.href,
        expectedAllowed: expected,
        shownInNav: NAV_KEYS.has(item.key) ? navTexts.includes(item.label) : null,
        forbiddenNotice: blockedFinal,
        heading,
        errorAlerts: errorBox,
        apiDeniedOnLoad: [...apiDenied],
        pass: expected
          ? !blockedFinal && apiDenied.length === 0
          : blockedFinal && apiDenied.length === 0,
      });
      if (!expected && blockedFinal && !forbiddenShot) {
        await shot(page, `item4-${role}-01-forbidden-${item.key}.png`, false);
        forbiddenShot = true;
      }
    }
    out[`home_${role}`] = {
      navTexts,
      homeStatus: homeExec.status,
      homeKeys: Object.keys(homeExec.body ?? {}),
    };
    await session.context.close();
    writeResult("item4-menus.json", rows);
  }
  writeResult("item4-operators.json", out);
  const failures = rows.filter((r) => r.pass === false);
  expect(failures, JSON.stringify(failures.slice(0, 5))).toHaveLength(0);
});

test("4-2 역할별 운영 API 전수: 역할 밖은 403, 역할 안 조회는 거절 없음", async ({ browser }) => {
  test.setTimeout(2_400_000);
  const endpoints = (
    JSON.parse(readFileSync(join(__dirname, "tenancy", "be-endpoints.json"), "utf-8")) as {
      method: string;
      path: string;
      access: string;
      operatorRoles: string;
    }[]
  ).filter((e) => e.access.startsWith("OPERATOR"));
  const rows: Record<string, unknown>[] = [];
  for (const role of ROLES) {
    const session = await storedOperatorLogin(browser, `op_${role}`);
    for (const e of endpoints) {
      const roles = e.operatorRoles.replace("(class)", "").split(",").filter(Boolean);
      const expected = allowed(role, roles);
      if (e.path.includes("/auth/")) continue;
      const method = e.method === "ANY" ? "GET" : e.method;
      if (expected && method !== "GET") continue; // in-role writes are exercised one by one in 4-3
      const path = e.path.replace(/\{[^}]+\}/g, "999999");
      let r = await call(session.context, method, path, method === "GET" ? undefined : {});
      let retriedMultipart = false;
      if (r.status === 415 && method === "POST") {
        // multipart endpoint: JSON is rejected by content negotiation before the role check runs.
        const m = await session.context.request.post(`${FRONT_ORIGIN}${path}`, {
          maxRedirects: 0,
          headers: await xsrfHeaders(session.context),
          multipart: {
            file: {
              name: "probe.pdf",
              mimeType: "application/pdf",
              buffer: Buffer.from("%PDF-1.4 %%EOF"),
            },
          },
        });
        r = { status: m.status(), code: "", json: {}, text: "" };
        retriedMultipart = true;
      }
      rows.push({
        role,
        method,
        path: e.path,
        endpointRoles: roles.join("|") || "(모든 운영자)",
        expectedAllowed: expected,
        status: r.status,
        code: r.code,
        retriedMultipart,
        pass: expected ? r.status !== 401 && r.status !== 403 : r.status === 403,
      });
    }
    await session.context.close();
  }
  writeResult("item4-api-matrix.json", rows);
  type Counts = { denyExpected: number; denyOk: number; allowGet: number; allowGetOk: number };
  const summary: Record<string, Counts> = {};
  for (const r of rows) {
    const k = `${r.role}`;
    const bucket = (summary[k] ??= { denyExpected: 0, denyOk: 0, allowGet: 0, allowGetOk: 0 });
    if (r.expectedAllowed) {
      bucket.allowGet++;
      if (r.pass) bucket.allowGetOk++;
    } else {
      bucket.denyExpected++;
      if (r.pass) bucket.denyOk++;
    }
  }
  out.apiSummary = summary;
  writeResult("item4-operators.json", out);
  const failures = rows.filter((r) => !r.pass);
  expect(failures, JSON.stringify(failures.slice(0, 8))).toHaveLength(0);
});

test("4-3 역할 안 쓰기 동작과 2인 승인 규칙", async ({ browser, request }) => {
  test.setTimeout(1_800_000);
  const writes: Record<string, unknown>[] = [];
  const sessions = new Map<string, OperatorSession>();
  const op = async (name: string) => {
    let s = sessions.get(name);
    for (let attempt = 0; !s && attempt < 3; attempt++) {
      // Under host memory pressure an MFA verify can take >10 s and the screen gives up; retry.
      s = await storedOperatorLogin(browser, name).catch(() => undefined);
      if (s) sessions.set(name, s);
    }
    if (!s) throw new Error(`operator ${name} login failed 3 times`);
    await operatorStepUp(s);
    return s;
  };
  const record = (
    role: string,
    action: string,
    r: { status: number; code: string | null },
    expect2xx = true,
    note = "",
  ) =>
    writes.push({
      role,
      action,
      status: r.status,
      code: r.code,
      pass: expect2xx ? r.status < 300 : r.status === 403,
      note,
    });
  const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

  try {
    // OPS: incident + trial event; trial approval must be another OPS operator.
    const ops = await op("op_OPS");
    record(
      "OPS",
      "장애 등록 POST /api/ops/incidents",
      await call(ops.context, "POST", "/api/ops/incidents", {
        title: `followup 장애 기록 ${RUN}`,
        affectedServices: ["API"],
        affectedOfficeIds: [],
        startedAt: new Date(Date.now() - 600_000).toISOString(),
        rootCause: "검증용",
      }),
    );
    const trial = await call(ops.context, "POST", "/api/ops/trial-events", {
      name: `followup 체험 ${RUN}`,
      startsAt: future(400),
      endsAt: future(430),
    });
    record("OPS", "체험 이벤트 생성 POST /api/ops/trial-events", trial);
    const trialId = idOf(trial.json);
    record(
      "OPS",
      "체험 이벤트 작성자 본인 승인(2인 규칙)",
      await call(ops.context, "POST", `/api/ops/trial-events/${trialId}/approve`),
      false,
    );
    const ops2 = await op("op_OPS2");
    record(
      "OPS",
      "체험 이벤트 다른 운영담당 승인",
      await call(ops2.context, "POST", `/api/ops/trial-events/${trialId}/approve`),
    );

    // BILLING: price schedule, approval by a second BILLING operator.
    const billing = await op("op_BILLING");
    const price = await call(billing.context, "POST", "/api/ops/price-schedules", {
      soloAmount: 33000,
      teamFirstExtra: 22000,
      teamAfterFourExtra: 11000,
      effectiveAt: future(500),
      noticeAt: future(440),
    });
    record("BILLING", "요금표 초안 POST /api/ops/price-schedules", price);
    const priceId = idOf(price.json);
    record(
      "BILLING",
      "요금표 작성자 본인 승인(2인 규칙)",
      await call(billing.context, "POST", `/api/ops/price-schedules/${priceId}/approve`),
      false,
    );
    const billing2 = await op("op_BILLING2");
    record(
      "BILLING",
      "요금표 다른 결제담당 승인",
      await call(billing2.context, "POST", `/api/ops/price-schedules/${priceId}/approve`),
    );

    // PRIVACY: raw access approval must not be the requester; SUPPORT requests, PRIVACY approves.
    const support = await op("op_SUPPORT");
    const rawBody = {
      requestType: "RAW_VIEW",
      targetType: "OFFICE",
      targetId: world.a.officeId,
      officeId: world.a.officeId,
      purpose: "검증용 원문 확인",
      scope: "사무소 기본 정보",
      basisType: "LEGAL_BASIS",
      basisNote: "격리 검증",
      requestedExpiresMinutes: 10,
    };
    const raw = await call(support.context, "POST", "/api/ops/raw-access-requests", rawBody);
    record("SUPPORT", "원문 접근 요청 POST /api/ops/raw-access-requests", raw);
    const privacy = await op("op_PRIVACY");
    record(
      "PRIVACY",
      "원문 접근 승인(요청자와 다른 개인정보담당)",
      await call(privacy.context, "POST", `/api/ops/raw-access-requests/${idOf(raw.json)}/approve`),
    );
    const rawSelf = await call(privacy.context, "POST", "/api/ops/raw-access-requests", rawBody);
    record("PRIVACY", "원문 접근 요청(본인)", rawSelf);
    record(
      "PRIVACY",
      "원문 접근 요청자 본인 승인(2인 규칙)",
      await call(
        privacy.context,
        "POST",
        `/api/ops/raw-access-requests/${idOf(rawSelf.json)}/approve`,
      ),
      false,
    );
    const privacy2 = await op("op_PRIVACY2");
    record(
      "PRIVACY",
      "원문 접근 다른 개인정보담당 승인",
      await call(
        privacy2.context,
        "POST",
        `/api/ops/raw-access-requests/${idOf(rawSelf.json)}/approve`,
      ),
    );
    record(
      "PRIVACY",
      "보관 규칙 조회",
      await call(privacy.context, "GET", "/api/ops/retention-rules"),
    );

    // SUPPORT: answer office A's newest inquiry.
    const inquiryId = Number(
      sqlValue(
        `select id from support_inquiry where office_id = ${world.a.officeId} order by id desc limit 1`,
      ),
    );
    record(
      "SUPPORT",
      `문의 답변 POST /api/ops/support-inquiries/${inquiryId}/answer`,
      await call(support.context, "POST", `/api/ops/support-inquiries/${inquiryId}/answer`, {
        content: "검증 답변입니다.",
        needsCustomerReply: false,
        closeAfterReply: false,
      }),
    );

    // MIGRATION: owner A asks for import support on its latest batch, MIGRATION quotes it.
    const batchId = Number(
      sqlValue(
        `select id from import_batch where office_id = ${world.a.officeId} order by id desc limit 1`,
      ),
    );
    const ownerCtx = await browser.newContext({
      baseURL: FRONT_ORIGIN,
      serviceWorkers: "block",
      locale: "ko-KR",
      timezoneId: "Asia/Seoul",
    });
    const ownerPage = await ownerCtx.newPage();
    await loginViaUi(ownerPage, world.a.owner.email, /\/(home|billing)$/);
    const isr = await pageApi<Record<string, unknown>>(
      ownerPage,
      "POST",
      "/api/import-support-requests",
      {
        importBatchId: batchId,
        sourceSystem: "followup-legacy",
        estimatedRowCount: 5,
      },
    );
    writes.push({
      role: "OWNER",
      action: "이전 지원 신청(대표)",
      status: isr.status,
      code: (isr.body as { code?: string })?.code ?? null,
      pass: isr.status < 300,
    });
    await ownerCtx.close();
    const migration = await op("op_MIGRATION");
    record(
      "MIGRATION",
      "이전 지원 견적 POST /api/ops/import-support-requests/{id}/quote",
      await call(
        migration.context,
        "POST",
        `/api/ops/import-support-requests/${idOf(isr.body)}/quote`,
        {
          quoteAmount: 220000,
          scopeNote: "검증 견적",
        },
      ),
    );

    // SECURITY_ADMIN: invite one more operator (write) through the API.
    const sec = await op("op_SECURITY_ADMIN");
    record(
      "SECURITY_ADMIN",
      "운영자 초대 POST /api/ops/operator-invitations",
      await call(sec.context, "POST", "/api/ops/operator-invitations", {
        inviteeName: "검증예비운영자",
        inviteeEmail: `followup-spare-${RUN}@example.com`,
        roles: ["EXEC_VIEW"],
      }),
    );

    // EXEC_VIEW: home carries exec metrics only for this role, any write is refused.
    const exec = await op("op_EXEC_VIEW");
    const home = await call(exec.context, "GET", "/api/ops/home");
    writes.push({
      role: "EXEC_VIEW",
      action: "운영 홈 경영지표 조회",
      status: home.status,
      code: null,
      pass: home.status === 200,
      note: Object.keys(home.json).join(","),
    });
    record(
      "EXEC_VIEW",
      "공지 생성 시도(역할 밖)",
      await call(exec.context, "POST", "/api/ops/announcements", {}),
      false,
    );

    // REVIEW: a new office C registration approved by the REVIEW-only operator through the UI.
    const cSide = await browser.newContext({
      baseURL: FRONT_ORIGIN,
      serviceWorkers: "block",
      locale: "ko-KR",
      timezoneId: "Asia/Seoul",
    });
    const cPage = await cSide.newPage();
    const registered = await registerOffice(cPage, request, "검증C대표", `검증C공인중개사${RUN}`);
    await cSide.close();
    const review = await op("op_REVIEW");
    await review.page.goto(`/ops/registrations/${registered.registrationId}`);
    await review.page.waitForLoadState("networkidle").catch(() => undefined);
    for (const item of [
      "제출 버전 확인",
      "확인 출처 조회",
      "등록관계 확인",
      "자격·교육 확인",
      "고용명부 대조",
    ]) {
      const box = review.page.getByLabel(item);
      await expect(async () => {
        if (!(await box.isChecked())) await box.click({ force: true, timeout: 5_000 });
        await expect(box).toBeChecked({ timeout: 3_000 });
      }).toPass({ timeout: 30_000 });
    }
    await shot(review.page, "item4-REVIEW-01-checklist.png", false);
    const approved = review.page.waitForResponse((r) =>
      r.url().includes(`/office-registrations/${registered.registrationId}/approve`),
    );
    await review.page.getByRole("button", { name: "승인", exact: true }).click({ timeout: 30_000 });
    await review.page
      .getByRole("dialog")
      .getByRole("button", { name: "승인", exact: true })
      .click({ timeout: 30_000 });
    const approvedStatus = (await approved).status();
    await expect(review.page.getByText("인증 신청을 승인했습니다.")).toBeVisible();
    await shot(review.page, "item4-REVIEW-02-registration-approved.png", false);
    writes.push({
      role: "REVIEW",
      action: "사무소 인증 승인(화면)",
      status: approvedStatus,
      code: null,
      pass: approvedStatus < 300,
      note: `registration ${registered.registrationId}`,
    });
    out.officeC = {
      owner: registered.owner,
      officeName: registered.officeName,
      registrationId: registered.registrationId,
    };
    // An operator without REVIEW cannot approve the same kind of request.
    record(
      "SUPPORT",
      "사무소 인증 승인 시도(역할 밖)",
      await call(
        support.context,
        "POST",
        `/api/ops/office-registrations/${registered.registrationId}/approve`,
        {},
      ),
      false,
    );
  } finally {
    for (const s of sessions.values()) await s.context.close();
    out.writes = writes;
    out.auditTail = sqlRows(
      `select action_type, count(*) n from ops_audit_log where created_at > now() - interval '2 hours' group by 1 order by 2 desc limit 30`,
    );
    writeResult("item4-operators.json", out);
  }
  const failures = writes.filter((w) => !w.pass);
  expect(failures, JSON.stringify(failures)).toHaveLength(0);
});

test("4-4 보완: 겹치지 않는 체험 이벤트의 2인 승인, 실행 전 배치의 이전 지원 견적", async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const writes: Record<string, unknown>[] = [];
  const login = async (name: string) => {
    for (let i = 0; i < 3; i++) {
      const s = await storedOperatorLogin(browser, name).catch(() => undefined);
      if (s) {
        await operatorStepUp(s);
        return s;
      }
    }
    throw new Error(`login ${name} failed`);
  };
  const rec = (
    role: string,
    action: string,
    r: { status: number; code: string | null },
    ok: boolean,
  ) => writes.push({ role, action, status: r.status, code: r.code, pass: ok });
  // Seeded system trial event 4 runs to 2028-03-31, so use a 2029 window.
  const ops = await login("op_OPS");
  const trial = await call(ops.context, "POST", "/api/ops/trial-events", {
    name: `followup 체험 2029 ${RUN}`,
    startsAt: process.env.TRIAL_START ?? "2029-07-01T00:00:00+09:00",
    endsAt: process.env.TRIAL_END ?? "2029-07-31T00:00:00+09:00",
  });
  rec("OPS", "체험 이벤트 생성(2029년 창)", trial, trial.status === 201);
  const id = idOf(trial.json);
  const self = await call(ops.context, "POST", `/api/ops/trial-events/${id}/approve`);
  rec("OPS", "체험 이벤트 작성자 본인 승인(2인 규칙)", self, self.status === 403);
  await ops.context.close();
  const ops2 = await login("op_OPS2");
  const other = await call(ops2.context, "POST", `/api/ops/trial-events/${id}/approve`);
  rec("OPS", "체험 이벤트 다른 운영담당 승인", other, other.status < 300);
  await ops2.context.close();

  const ownerCtx = await browser.newContext({
    baseURL: FRONT_ORIGIN,
    serviceWorkers: "block",
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
  });
  const ownerPage = await ownerCtx.newPage();
  await loginViaUi(ownerPage, world.a.owner.email, /\/(home|billing)$/);
  await ownerPage.goto("/import");
  await ownerPage.getByLabel("이전할 자료").selectOption("CUSTOMER");
  await ownerPage.locator("#import-file").setInputFiles({
    name: `support-${RUN}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(
      `고객번호,고객명,연락처\nS-${RUN},이전지원고객${RUN},010-5555-${String(Date.now()).slice(-4)}\n`,
      "utf-8",
    ),
  });
  const created = ownerPage.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/import-batches" && r.request().method() === "POST",
  );
  await ownerPage.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
  const batchId = ((await (await created).json()) as { batchId: number }).batchId;
  const isr = await pageApi<Record<string, unknown>>(
    ownerPage,
    "POST",
    "/api/import-support-requests",
    {
      importBatchId: batchId,
      sourceSystem: "followup-legacy",
      estimatedRowCount: 1,
    },
  );
  writes.push({
    role: "OWNER",
    action: "이전 지원 신청(실행 전 배치)",
    status: isr.status,
    code: (isr.body as { code?: string })?.code ?? null,
    pass: isr.status < 300,
  });
  await ownerCtx.close();
  const migration = await login("op_MIGRATION");
  const requestId = Number(
    sqlValue(
      `select id from import_support_request where office_id = ${world.a.officeId} order by id desc limit 1`,
    ),
  );
  writes.push({
    role: "OWNER",
    action: "이전 지원 신청 응답 키",
    status: isr.status,
    code: Object.keys(isr.body ?? {}).join(","),
    pass: true,
  });
  const quote = await call(
    migration.context,
    "POST",
    `/api/ops/import-support-requests/${requestId}/quote`,
    {
      quoteAmount: 220000,
      scopeNote: "검증 견적",
    },
  );
  rec("MIGRATION", "이전 지원 견적 제시", quote, quote.status < 300);
  await migration.page.goto(`/ops/import-support/${requestId}`);
  await migration.page.waitForLoadState("networkidle").catch(() => undefined);
  await shot(migration.page, "item4-MIGRATION-01-import-support-quoted.png", false);
  await migration.context.close();
  out.followUpWrites = writes;
  out.trialEvents = sqlRows(
    `select id, status, created_by_operator_id, approved_by_operator_id from trial_event where id >= 6 order by id`,
  );
  writeResult("item4-operators-followup.json", out);
  expect(
    writes.filter((w) => !w.pass),
    JSON.stringify(writes),
  ).toHaveLength(0);
});

test("4-5 보완: 이전담당 견적 제시(If-Match 버전)", async ({ browser }) => {
  test.setTimeout(300_000);
  const s = await storedOperatorLogin(browser, "op_MIGRATION");
  await operatorStepUp(s);
  const requestId = Number(
    sqlValue(
      `select id from import_support_request where office_id = ${world.a.officeId} order by id desc limit 1`,
    ),
  );
  const version = sqlValue(`select version from import_support_request where id = ${requestId}`);
  const r = await s.context.request.post(
    `${FRONT_ORIGIN}/api/ops/import-support-requests/${requestId}/quote`,
    {
      maxRedirects: 0,
      headers: {
        ...(await xsrfHeaders(s.context)),
        "If-Match": `"${version}"`,
        "Content-Type": "application/json",
      },
      data: JSON.stringify({ quoteAmount: 220000, scopeNote: "검증 견적" }),
    },
  );
  const body = (await r.text()).slice(0, 300);
  await s.page.goto(`/ops/import-support/${requestId}`);
  await s.page.waitForLoadState("networkidle").catch(() => undefined);
  await shot(s.page, "item4-MIGRATION-01-import-support-quoted.png", false);
  writeResult("item4-migration-quote.json", {
    requestId,
    status: r.status(),
    body,
    row: sqlRows(
      `select id, status, quote_amount from import_support_request where id = ${requestId}`,
    ),
  });
  await s.context.close();
  expect(r.status()).toBeLessThan(300);
});
