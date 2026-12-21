import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { openPublicPage, loginViaUi, newMember, pageApi, PASSWORD } from "./support/flows";
import { PNG_BYTES } from "./support/files";
import { capturedMessage } from "./support/messages";
import { activateSubscription, addMember, approveRegistration } from "./support/office-setup";
import { adminSession, storedOperatorLogin } from "./support/ops";
import { prepareOperator } from "./support/operator-setup";
import { capture, say, writeManifest, type ScreenEntry } from "./support/walk-evidence";

/**
 * 삼성 방문과 같은 순서의 합성 도입 흐름(가입→사무소 등록→운영자 심사·승인→고객 화면→직원 초대)을 격리 실BE에서
 * 실제 화면으로 따라가며 단계마다 화면을 찍고, 운영자(OPS) 콘솔 화면을 전수 순회해 찍는다.
 * 합성 계정·합성 이름만 쓰고 비밀번호·인증번호·토큰·결제정보 입력 화면은 찍지 않는다.
 * OPS 화면과 고객 화면은 ops/·customer/ 폴더로 나눠 저장해 고객용 문서에 내부 메뉴가 섞이지 않게 한다.
 * 이 시험은 결제를 만들지 않는다(카드 등록·결제는 다른 시험과 같은 격리 스텁 경로만 쓴다).
 */
test.skip(process.env.E2E_ONBOARDING_WALK !== "1", "E2E_ONBOARDING_WALK=1 이 필요하다");
test.describe.configure({ mode: "serial", timeout: 2_400_000 });
test.use({
  actionTimeout: 60_000,
  navigationTimeout: 90_000,
  viewport: { width: 1280, height: 900 },
});

const screens: ScreenEntry[] = [];
const problems: { id: string; message: string }[] = [];
const RUN = Date.now().toString(36).slice(-4);

function digits(length: number): string {
  return `${Date.now()}${Math.floor(Math.random() * 1_000_000)}`.slice(-length);
}

function flush() {
  writeManifest("onboarding-walk-manifest.json", {
    run: RUN,
    note: "결제 활성화 단계는 격리 스택의 구 결제 경로(카드 등록 스텁→동의→지금 결제)를 쓴다. 출시 유료 프로모션(29,500원) 경로가 아니다.",
    screens,
    problems,
  });
}

async function guarded(id: string, body: () => Promise<void>) {
  try {
    await body();
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
    problems.push({ id, message: message.slice(0, 220) });
    say("walk", `${id} ERROR ${message.slice(0, 200)}`);
  } finally {
    flush();
  }
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => undefined);
}

/** 운영자 콘솔에서 사무소 관리자가 열 수 있는, 주소에 번호가 없는 화면 */
const OPS_STATIC_ROUTES: { path: string; title: string }[] = [
  { path: "/ops", title: "운영 홈" },
  { path: "/ops/registrations", title: "사무소 인증 심사 목록" },
  { path: "/ops/offices", title: "사무소 목록" },
  { path: "/ops/members", title: "구성원 목록" },
  { path: "/ops/authority-requests", title: "권한 요청" },
  { path: "/ops/owner-transfers", title: "대표 변경" },
  { path: "/ops/operators", title: "운영자 목록" },
  { path: "/ops/operators/invitations", title: "운영자 초대" },
  { path: "/ops/launch", title: "출시 현황" },
  { path: "/ops/launch-promotion-targets", title: "프로모션 대상" },
  { path: "/ops/launch-promotion-policies", title: "프로모션 정책" },
  { path: "/ops/launch-paid-promotion-policies", title: "유료 프로모션 정책" },
  { path: "/ops/special-promotion-issuance", title: "특별 혜택 발급" },
  { path: "/ops/start-customer-agreements", title: "시작 고객 합의" },
  { path: "/ops/trial-events", title: "체험 이벤트" },
  { path: "/ops/price-schedules", title: "가격 일정" },
  { path: "/ops/price-changes", title: "가격 변경" },
  { path: "/ops/billing", title: "결제·구독 현황" },
  { path: "/ops/billing/promotions", title: "결제 프로모션" },
  { path: "/ops/billing/refunds", title: "환불 목록" },
  { path: "/ops/billing/reconciliation", title: "정산 대사" },
  { path: "/ops/billing/tax-documents", title: "세금 문서" },
  { path: "/ops/billing/internal-test-offices", title: "내부 시험 사무소" },
  { path: "/ops/import-support", title: "자료 이전 지원 요청" },
  { path: "/ops/inquiries", title: "고객 문의" },
  { path: "/ops/enterprise-leads", title: "Max 도입 문의" },
  { path: "/ops/privacy-requests", title: "개인정보 요청" },
  { path: "/ops/privacy-requests/grants", title: "개인정보 열람 허용" },
  { path: "/ops/privacy-requests/requester-notices", title: "요청자 안내" },
  { path: "/ops/guest-privacy-intakes", title: "비회원 권리 요청" },
  { path: "/ops/deletion-queue", title: "삭제 대기열" },
  { path: "/ops/retention-rules", title: "보존 규칙" },
  { path: "/ops/policy-documents", title: "정책 문서" },
  { path: "/ops/terms-hash-checks", title: "약관 해시 확인" },
  { path: "/ops/audit-log", title: "감사 로그" },
  { path: "/ops/security", title: "보안" },
  { path: "/ops/system-jobs", title: "시스템 작업" },
  { path: "/ops/incidents", title: "장애" },
  { path: "/ops/integrations", title: "연동" },
  { path: "/ops/announcements", title: "공지" },
  { path: "/ops/company-info", title: "회사 정보" },
  { path: "/ops/visit-review-disputes", title: "방문 후기 분쟁" },
  { path: "/ops/raw-access", title: "원본 열람 요청" },
  { path: "/ops/raw-access/new", title: "원본 열람 요청 작성" },
];

test("합성 가입부터 운영자 승인·고객 화면까지 따라가며 화면을 찍고 OPS 화면을 순회한다", async ({
  browser,
  request,
}) => {
  const owner = newMember("현장대표");
  const officeName = `현장시험공인중개사${RUN}`;
  let registrationId = "";

  // ───────── 1. 대표자 가입(고객 화면)
  await guarded("W01-signup", async () => {
    const { context, page } = await openPublicPage(browser);
    try {
      await page.goto("/");
      await settle(page);
      await capture(page, screens, {
        id: "C01",
        title: "공식 홈페이지",
        role: "비로그인",
        subdir: "customer",
      });
      await page.goto("/login");
      await capture(page, screens, {
        id: "C02",
        title: "로그인",
        role: "비로그인",
        subdir: "customer",
      });
      await page.goto("/signup");
      await capture(page, screens, {
        id: "C03",
        title: "회원가입 시작",
        role: "비로그인",
        subdir: "customer",
      });
      await page.getByRole("link", { name: "이메일로 회원가입하기" }).click();
      await page.getByLabel(/^이름/).fill(owner.name);
      await page.getByLabel(/^이메일 인증/).fill(owner.email);
      await capture(page, screens, {
        id: "C04",
        title: "회원가입 이름·이메일 입력",
        role: "비로그인",
        subdir: "customer",
      });
      await page.getByRole("button", { name: "인증 링크 받기" }).click();
      await expect(page.getByText(/인증 링크 요청을 접수했습니다/)).toBeVisible();
      await capture(page, screens, {
        id: "C05",
        title: "인증 링크 요청 접수",
        role: "비로그인",
        subdir: "customer",
      });
      const mail = await capturedMessage(request, "mail", owner.email, {
        match: /signup\/verify-email\?token=/,
      });
      const link = mail.body.match(/https?:\/\/\S+\/signup\/verify-email\?token=[^\s]+/)?.[0];
      if (!link) throw new Error("issued email link is missing");
      const verification = new URL(link);
      await page.goto(verification.pathname + verification.search);
      await expect(page.getByText("인증이 완료되었습니다.").first()).toBeVisible();
      await capture(page, screens, {
        id: "C06",
        title: "이메일 인증 완료, 휴대폰 인증 입력",
        role: "비로그인",
        subdir: "customer",
      });
      await page.getByLabel(/^휴대폰 번호 인증/).fill(owner.phone);
      await page.getByRole("button", { name: "인증번호 받기" }).click();
      const sms = await capturedMessage(request, "sms", owner.phone);
      const code = sms.body.match(/\b\d{6}\b/)?.[0];
      if (!code) throw new Error("issued phone code is missing");
      await page.getByLabel(/^인증번호/).fill(code);
      await page.getByRole("button", { name: "확인", exact: true }).click();
      await expect(page.getByText("인증이 완료되었습니다.")).toHaveCount(2);
      await page.getByLabel(/이용약관에 동의합니다/).check({ force: true });
      await capture(page, screens, {
        id: "C07",
        title: "두 인증 완료 후 약관 동의",
        role: "비로그인",
        subdir: "customer",
      });
      await page.getByRole("button", { name: "다음" }).click();
      await page.getByLabel(/^비밀번호 설정/).fill(PASSWORD);
      await page.getByLabel(/^비밀번호 확인/).fill(PASSWORD);
      await page.getByRole("button", { name: "회원가입하기" }).click();
      await expect(page).toHaveURL(/\/office\/start$/, { timeout: 20_000 });
      await capture(page, screens, {
        id: "C08",
        title: "사무소 시작 선택",
        role: "가입자",
        subdir: "customer",
      });

      // 2. 사무소 기본 정보 입력
      await page.getByRole("radio", { name: /새 사무소 생성/ }).click();
      await page.getByRole("button", { name: "다음" }).click();
      await expect(page).toHaveURL(/\/office\/register/);
      await capture(page, screens, {
        id: "C09",
        title: "사무소 등록 1단계 비어 있음",
        role: "가입자",
        subdir: "customer",
      });
      await page.getByLabel("중개사무소 사업자등록번호").fill(digits(10));
      await page.getByLabel("등록관청").fill("서울특별시 종로구");
      await page.getByLabel("개설등록번호").fill(`11110-2026-${digits(5)}`);
      await capture(page, screens, {
        id: "C10",
        title: "사무소 등록 1단계 입력",
        role: "가입자",
        subdir: "customer",
      });
      await page.getByRole("button", { name: "다음" }).click();
      await page.getByLabel("사무소명").fill(officeName);
      await page.getByLabel("사무소 대표자명").fill(owner.name);
      await page.getByLabel("사무소 대표 연락처").fill(owner.phone.replaceAll("-", ""));
      await page.getByLabel("중개사무소 주소").fill("서울특별시 종로구 시험로 9");
      await page.getByLabel("신청자의 등록관계").selectOption({ label: "대표 본인" });
      await capture(page, screens, {
        id: "C11",
        title: "사무소 등록 2단계 입력",
        role: "가입자",
        subdir: "customer",
      });
      await page.getByRole("button", { name: "다음" }).click();
      await expect(page).toHaveURL(/\/office\/register\/evidence\?registrationId=\d+/);
      registrationId = new URL(page.url()).searchParams.get("registrationId") ?? "";
      await capture(page, screens, {
        id: "C12",
        title: "증빙 업로드 전",
        role: "가입자",
        subdir: "customer",
      });
      for (const type of [
        "BROKERAGE_LICENSE",
        "BUSINESS_CERTIFICATE",
        "REPRESENTATIVE_QUALIFICATION",
      ]) {
        await page.locator(`input[data-evidence-type="${type}"]`).setInputFiles({
          name: `${type.toLowerCase()}.png`,
          mimeType: "image/png",
          buffer: PNG_BYTES,
        });
      }
      await capture(page, screens, {
        id: "C13",
        title: "증빙 업로드 후",
        role: "가입자",
        subdir: "customer",
      });
      await page.getByRole("button", { name: "등록", exact: true }).click();
      await expect(page).toHaveURL(/\/office\/review/);
      await settle(page);
      await capture(page, screens, {
        id: "C14",
        title: "심사 대기 상태",
        role: "가입자",
        subdir: "customer",
        note: "운영자 승인 전",
      });
    } finally {
      await context.close();
    }
  });

  // ───────── 3. 운영자 심사·승인(OPS 화면)
  await guarded("W02-ops-review", async () => {
    expect(registrationId, "등록 번호").not.toBe("");
    const session = await storedOperatorLogin(browser, "reviewer");
    try {
      const page = session.page;
      await page.goto("/ops");
      await settle(page);
      await capture(page, screens, {
        id: "O01",
        title: "운영 홈(심사 담당)",
        role: "심사 담당 운영자",
        subdir: "ops",
      });
      await page.goto("/ops/registrations");
      await settle(page);
      await capture(page, screens, {
        id: "O02",
        title: "사무소 인증 심사 목록",
        role: "심사 담당 운영자",
        subdir: "ops",
      });
      await page.goto(`/ops/registrations/${registrationId}`);
      await settle(page);
      await capture(page, screens, {
        id: "O03",
        title: "신청 상세(확인 전)",
        role: "심사 담당 운영자",
        subdir: "ops",
      });
      const approveEnabled = await page
        .getByRole("button", { name: "승인", exact: true })
        .isEnabled()
        .catch(() => null);
      say("walk", `O03 확인 전 승인 버튼 활성=${approveEnabled}`);
      for (const item of [
        "제출 버전 확인",
        "확인 출처 조회",
        "등록관계 확인",
        "자격·교육 확인",
        "고용명부 대조",
      ]) {
        await page.getByLabel(item).click({ force: true });
        await expect(page.getByLabel(item)).toBeChecked();
      }
      await capture(page, screens, {
        id: "O04",
        title: "필수 확인 항목 모두 체크",
        role: "심사 담당 운영자",
        subdir: "ops",
      });
      await page.getByRole("button", { name: "승인", exact: true }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await capture(page, screens, {
        id: "O05",
        title: "승인 확인 창",
        role: "심사 담당 운영자",
        subdir: "ops",
      });
      await page.getByRole("dialog").getByRole("button", { name: "승인", exact: true }).click();
      await expect(page.getByText("인증 신청을 승인했습니다.")).toBeVisible();
      await capture(page, screens, {
        id: "O06",
        title: "승인 완료",
        role: "심사 담당 운영자",
        subdir: "ops",
      });
    } finally {
      await session.context.close();
    }
  });

  // 보완 요청·반려 화면(두 번째 합성 신청으로 창만 연다, 처리하지 않는다)
  await guarded("W03-ops-supplement-reject", async () => {
    const second = newMember("보조대표");
    const { context, page } = await openPublicPage(browser);
    let secondId = "";
    try {
      await page.goto("/signup");
      // 가입·등록은 앞 단계와 같은 화면 조작이다(화면은 이미 찍었다).
      const { signupViaUi } = await import("./support/flows");
      await signupViaUi(page, request, second);
      await page.getByRole("radio", { name: /새 사무소 생성/ }).click();
      await page.getByRole("button", { name: "다음" }).click();
      await page.getByLabel("중개사무소 사업자등록번호").fill(digits(10));
      await page.getByLabel("등록관청").fill("서울특별시 종로구");
      await page.getByLabel("개설등록번호").fill(`11110-2026-${digits(5)}`);
      await page.getByRole("button", { name: "다음" }).click();
      await page.getByLabel("사무소명").fill(`보류시험공인중개사${RUN}`);
      await page.getByLabel("사무소 대표자명").fill(second.name);
      await page.getByLabel("사무소 대표 연락처").fill(second.phone.replaceAll("-", ""));
      await page.getByLabel("중개사무소 주소").fill("서울특별시 종로구 시험로 11");
      await page.getByLabel("신청자의 등록관계").selectOption({ label: "대표 본인" });
      await page.getByRole("button", { name: "다음" }).click();
      secondId = new URL(page.url()).searchParams.get("registrationId") ?? "";
      for (const type of [
        "BROKERAGE_LICENSE",
        "BUSINESS_CERTIFICATE",
        "REPRESENTATIVE_QUALIFICATION",
      ]) {
        await page.locator(`input[data-evidence-type="${type}"]`).setInputFiles({
          name: `${type.toLowerCase()}.png`,
          mimeType: "image/png",
          buffer: PNG_BYTES,
        });
      }
      await page.getByRole("button", { name: "등록", exact: true }).click();
      await expect(page).toHaveURL(/\/office\/review/);
    } finally {
      await context.close();
    }
    const session = await storedOperatorLogin(browser, "reviewer");
    try {
      const op = session.page;
      await op.goto(`/ops/registrations/${secondId}`);
      await settle(op);
      // 상세가 늘 불러진 뒤에야 처리 버튼이 나타난다. 먼저 기다린다.
      await op
        .getByRole("button", { name: "반려", exact: true })
        .waitFor({ timeout: 30_000 })
        .catch(() => undefined);
      for (const name of ["보완 요청", "반려"]) {
        const button = op.getByRole("button", { name, exact: true });
        if (await button.count()) {
          await button.click();
          await capture(op, screens, {
            id: name === "보완 요청" ? "O07" : "O08",
            title: `${name} 창`,
            role: "심사 담당 운영자",
            subdir: "ops",
          });
          await op.keyboard.press("Escape");
        } else {
          say("walk", `${name} 버튼 없음(이름이 다를 수 있음)`);
        }
      }
    } finally {
      await session.context.close();
    }
  });

  // ───────── 4. 고객 화면: 승인 결과 확인·요금제·구독·직원 초대
  await guarded("W04-customer-after-approval", async () => {
    const { context, page } = await openPublicPage(browser);
    try {
      await loginViaUi(page, owner.email, /\/(home|billing|office\/review)$/);
      await settle(page);
      await capture(page, screens, {
        id: "C15",
        title: "승인 후 로그인 첫 화면",
        role: "대표",
        subdir: "customer",
      });
      // 결제 전(승인 직후) 상태를 먼저 찍는다. 삼성 방문 때 고객이 처음 보는 화면이다.
      for (const [id, path, title] of [
        ["C15a", "/billing", "승인 직후 구독·결제(결제 전)"],
        ["C15b", "/billing/plans", "승인 직후 요금제 안내(결제 전)"],
        ["C15c", "/home", "승인 직후 업무 화면 이동 안내"],
      ] as const) {
        await guarded(`W04-${id}`, async () => {
          await page.goto(path);
          await settle(page);
          await capture(page, screens, {
            id,
            title,
            role: "대표",
            subdir: "customer",
            note: "결제 전 상태",
          });
        });
      }
      await activateSubscription(page);
      await page.goto("/home");
      await settle(page);
      await capture(page, screens, { id: "C16", title: "홈", role: "대표", subdir: "customer" });
      for (const [id, path, title] of [
        ["C17", "/billing/plans", "요금제 안내"],
        ["C18", "/billing", "구독 현황"],
        ["C19", "/billing/card-guide", "카드 등록 안내"],
        ["C20", "/billing/invoices", "결제 내역"],
        ["C21", "/billing/refunds", "해지·환불"],
        ["C22", "/members", "구성원"],
        ["C23", "/members/requests", "참여 요청·초대"],
        ["C24", "/office", "사무소 정보"],
        ["C25", "/install", "설치 안내"],
        ["C26", "/help", "사용법"],
        ["C27", "/exports", "데이터 내보내기"],
        ["C28", "/support/new", "문의하기"],
      ] as const) {
        await guarded(`W04-${id}`, async () => {
          await page.goto(path);
          await settle(page);
          await capture(page, screens, { id, title, role: "대표", subdir: "customer" });
        });
      }
      // 직원 초대·가입·권한 확인
      await guarded("W05-staff", async () => {
        const agent = await addMember(page, browser, request, "AGENT", "현장직원");
        try {
          await agent.page.goto("/home");
          await settle(agent.page);
          await capture(agent.page, screens, {
            id: "C29",
            title: "소속공인중개사 홈과 메뉴",
            role: "소속공인중개사",
            subdir: "customer",
          });
          await agent.page.goto("/import");
          await settle(agent.page);
          await capture(agent.page, screens, {
            id: "C30",
            title: "소속공인중개사의 데이터 이전 접근",
            role: "소속공인중개사",
            subdir: "customer",
            note: "대표 전용 화면 접근 시 안내",
          });
        } finally {
          await agent.close();
        }
        await page.goto("/members");
        await settle(page);
        await capture(page, screens, {
          id: "C31",
          title: "구성원 목록(직원 승인 후)",
          role: "대표",
          subdir: "customer",
        });
      });
      const context2 = await pageApi<{ officeId: number }>(page, "GET", "/api/offices/current");
      say("walk", `owner office current HTTP ${context2.status}`);
    } finally {
      await context.close();
    }
  });

  // ───────── 5. OPS 콘솔 전수 순회(사무소 관리자 계정)
  const deniedRoutes: { id: string; path: string; title: string }[] = [];
  await guarded("W06-ops-sweep", async () => {
    const session = await adminSession(browser);
    try {
      const page = session.page;
      await page.goto("/ops");
      await settle(page);
      await capture(page, screens, {
        id: "O10",
        title: "운영 홈(관리자)",
        role: "보안 관리자(전체 권한)",
        subdir: "ops",
      });
      let index = 11;
      for (const route of OPS_STATIC_ROUTES) {
        const id = `O${index++}`;
        await guarded(`W06-${id}`, async () => {
          const response = await page.goto(route.path);
          await settle(page);
          const row = await capture(page, screens, {
            id,
            title: route.title,
            role: "보안 관리자(전체 권한)",
            subdir: "ops",
            note: `HTTP ${response?.status() ?? "?"}`,
          });
          // 화면에 보이는 오류 안내(권한 없음·찾을 수 없음 등)를 함께 남긴다.
          const errorText = await page
            .locator("main [role=alert], main h1")
            .first()
            .textContent()
            .catch(() => null);
          if ((errorText ?? "").includes("운영 역할이 아닙니다"))
            deniedRoutes.push({ id, ...route });
          say(
            "walk",
            `${id} ${route.path} h1/alert=${(errorText ?? "").replace(/\s+/g, " ").slice(0, 60)} controls=${row.controls?.length ?? 0}`,
          );
        });
      }
      // 사무소 상세(방금 만든 합성 사무소)
      await guarded("W06-office-detail", async () => {
        await page.goto("/ops/offices");
        await settle(page);
        const link = page.locator("main a[href^='/ops/offices/']").first();
        if (await link.count()) {
          await link.click();
          await settle(page);
          await capture(page, screens, {
            id: `O${index++}`,
            title: "사무소 상세",
            role: "보안 관리자(전체 권한)",
            subdir: "ops",
          });
        }
      });
    } finally {
      await session.context.close();
    }
  });

  // ───────── 6. 보안 관리자에게 권한이 없어 가려진 화면을 업무 역할 계정(심사·운영·결제담당)으로 다시 찍는다
  const stillDenied: typeof deniedRoutes = [];
  await guarded("W07-ops-role-sweep", async () => {
    if (deniedRoutes.length === 0) return;
    await prepareOperator(browser, request, "opsall", ["심사담당", "운영담당", "결제담당"]);
    const session = await storedOperatorLogin(browser, "opsall");
    try {
      const page = session.page;
      for (const route of deniedRoutes) {
        await guarded(`W07-${route.id}`, async () => {
          const response = await page.goto(route.path);
          await settle(page);
          const row = await capture(page, screens, {
            id: `${route.id}r`,
            title: route.title,
            role: "업무 역할 운영자(심사·운영·결제담당)",
            subdir: "ops",
            note: `HTTP ${response?.status() ?? "?"}`,
          });
          const errorText = await page
            .locator("main [role=alert], main h1")
            .first()
            .textContent()
            .catch(() => null);
          if ((errorText ?? "").includes("운영 역할이 아닙니다")) stillDenied.push(route);
          say(
            "walk",
            `${route.id}r ${route.path} h1/alert=${(errorText ?? "").replace(/\s+/g, " ").slice(0, 60)} controls=${row.controls?.length ?? 0}`,
          );
        });
      }
    } finally {
      await session.context.close();
    }
  });

  // ───────── 7. 업무 역할 계정에도 가려진 화면(고객지원·개인정보·이전 담당 전용)을 해당 역할 계정으로 다시 찍는다
  await guarded("W08-support-role-sweep", async () => {
    if (stillDenied.length === 0) return;
    await prepareOperator(browser, request, "supall", ["고객지원", "개인정보담당", "이전담당"]);
    const session = await storedOperatorLogin(browser, "supall");
    try {
      const page = session.page;
      for (const route of stillDenied) {
        await guarded(`W08-${route.id}`, async () => {
          const response = await page.goto(route.path);
          await settle(page);
          const row = await capture(page, screens, {
            id: `${route.id}s`,
            title: route.title,
            role: "지원 역할 운영자(고객지원·개인정보·이전담당)",
            subdir: "ops",
            note: `HTTP ${response?.status() ?? "?"}`,
          });
          const errorText = await page
            .locator("main [role=alert], main h1")
            .first()
            .textContent()
            .catch(() => null);
          say(
            "walk",
            `${route.id}s ${route.path} h1/alert=${(errorText ?? "").replace(/\s+/g, " ").slice(0, 60)} controls=${row.controls?.length ?? 0}`,
          );
        });
      }
    } finally {
      await session.context.close();
    }
  });

  writeManifest("onboarding-walk-manifest.json", { run: RUN, screens, problems });
  say("walk", `summary captured=${screens.length} problems=${problems.length}`);
  expect(problems, "화면 단계 오류").toEqual([]);
});
