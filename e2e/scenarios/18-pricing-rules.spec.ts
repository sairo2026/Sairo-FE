import { expect, test } from "@playwright/test";
import { callMockApi, clientNavigate, fixMockClock } from "../support/scenario";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
});

// 개발플로우 4장 시나리오 18: 가격 결정의 요금 규칙 시험 항목 중 화면이 있는 것
test.describe("시나리오 18 요금 규칙", () => {
  test("시작 고객 합의를 등록하고 다른 운영자 등록분을 승인하며 상한·가입 창·중복 등록을 막는다", async ({
    page,
  }) => {
    await page.goto("/ops/start-customer-agreements");
    await expect(page.getByRole("table", { name: "시작 고객 합의 목록" })).toBeVisible();

    await test.step("사무소 8의 합의를 등록하고 같은 사무소를 다시 등록하면 409로 막힌다", async () => {
      const register = async () => {
        await page.getByLabel("대상 사무소 ID").fill("8");
        await page.getByLabel("시작 고객 이벤트").selectOption("7");
        await page.getByLabel("시작 고객 가격 버전 ID").fill("14");
        await page.getByLabel("체결일").fill("2026-11-09");
        await page.getByLabel("합의서 참조번호").fill("SC-2026-0008");
        await page.getByLabel("합의서 문안 버전").fill("1.0");
        await page.getByLabel("주간 사용을 확인했습니다").check({ force: true });
        await page.getByLabel("월 1회 피드백 인터뷰를 확인했습니다").check({ force: true });
        await page.getByRole("button", { name: "합의 등록" }).click();
      };
      await register();
      await expect(page.getByText(/합의 \d+를 등록했습니다/)).toBeVisible();
      await register();
      await expect(page.getByText("이미 같은 사무소의 시작 고객 합의가 있습니다.")).toBeVisible();
    });

    await test.step("등록한 운영자는 자기 합의를 승인할 수 없다", async () => {
      await expect(page.getByText("등록한 운영자는 승인할 수 없습니다.").first()).toBeVisible();
    });

    await test.step("다른 운영자가 등록한 합의를 승인하면 무료 종료가 2027-07-01로 늦춰진다", async () => {
      await page.getByRole("button", { name: "합의 2 승인" }).click();
      await page
        .getByRole("dialog", { name: "시작 고객 합의 승인" })
        .getByRole("button", { name: "승인", exact: true })
        .click();
      const result = page.getByRole("status", { name: "승인 결과" });
      await expect(result).toContainText("합의 2를 승인했습니다.");
      await expect(result).toContainText("2027-07-01");
    });

    await test.step("상한이 찬 이벤트와 가입 창이 닫힌 이벤트의 합의 승인은 409로 막힌다", async () => {
      await page.getByRole("button", { name: "합의 4 승인" }).click();
      await page
        .getByRole("dialog", { name: "시작 고객 합의 승인" })
        .getByRole("button", { name: "승인", exact: true })
        .click();
      await expect(page.getByText(/승인 상한을 넘어/)).toBeVisible();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "합의 5 승인" }).click();
      await page
        .getByRole("dialog", { name: "시작 고객 합의 승인" })
        .getByRole("button", { name: "승인", exact: true })
        .click();
      await expect(page.getByText(/가입 창이 닫혀/)).toBeVisible();
    });
  });

  test("일반 이벤트 가입 창이 겹치면 409로 막히고 작성자 본인은 승인할 수 없다", async ({
    page,
  }) => {
    await page.goto("/ops/trial-events");
    await page.getByLabel("이벤트명").fill("겹치는 체험 이벤트");
    await page.getByRole("textbox", { name: "시작 날짜", exact: true }).fill("2026-11-20");
    await page.getByRole("textbox", { name: "시작 시각", exact: true }).fill("00:00");
    await page.getByRole("textbox", { name: "종료 날짜", exact: true }).fill("2026-12-30");
    await page.getByRole("textbox", { name: "종료 시각", exact: true }).fill("00:00");
    await page.getByRole("button", { name: "이벤트 등록" }).click();
    await expect(page.getByText(/가입 창이 겹쳐 저장할 수 없습니다/)).toBeVisible();

    await page.getByRole("button", { name: "시작 고객 모집 승인" }).click();
    await page
      .getByRole("dialog", { name: "이벤트 승인" })
      .getByRole("button", { name: "승인", exact: true })
      .click();
    await expect(page.getByText(/작성자 본인은 승인할 수 없습니다/)).toBeVisible();
  });

  test("공개 요금 페이지는 시작 고객 가격을 보여주지 않는다", async ({ page }) => {
    await page.goto("/pricing");
    await expect(page.getByRole("heading", { name: "사무소 단위 월 구독 요금" })).toBeVisible();
    await expect(page.getByText("새 요금제 안내")).toBeVisible();
    await captureField(page, 21);
    await expect(page.getByText(/39,900원|69,900원|추가 1명당/)).toHaveCount(0);
    await expect(page.getByText(/시작 고객/)).toHaveCount(0);
    const promotion = page.getByRole("region", { name: "출시 프로모션 안내" });
    await expect(promotion.getByText(/상세 조건은 공개되는 대로 안내합니다/)).toHaveCSS(
      "font-size",
      "14px",
    );
    await expect(promotion).not.toContainText(/2027년 3월 31일|3개월 무료/);
    const summary = page.getByText("사무소 전체 사용자 수를 기준으로 한 월 정액 요금제입니다.", {
      exact: true,
    });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 });
      const lines = await summary.evaluate(async (element) => {
        await document.fonts.ready;
        return (
          element.getBoundingClientRect().height / parseFloat(getComputedStyle(element).lineHeight)
        );
      });
      expect(lines).toBeLessThanOrEqual(2);
    }

    await page.goto("/billing/plans");
    await expect(page.getByRole("heading", { name: "기존 계약 요금 기준" })).toHaveCSS(
      "font-size",
      "20px",
    );
  });

  // 이벤트 선택 경계, 15번째 자리 동시 승인, 청구 시작과 가격 버전 고정, 가격 보장 종료 45일 전 안내, 거절·무응답 종료, 인하 안내 적용은 백엔드 배치·청구 규칙으로 LaunchScenarioBillingIntegrationTest와 OpsPricingIntegrationTest가 검증한다.

  test("시행 중인 표준 가격 버전이 없으면 공개 요금 조회가 404 PRICE_SCHEDULE_NOT_PUBLISHED를 안내한다", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1, name: "로그인" })).toBeVisible();
    const inForce = await callMockApi(page, "GET", "/api/public/pricing");
    expect(inForce.status).toBe(200);

    // 가격 버전의 시행 시각보다 앞선 시각에는 시행 중인 표준 가격 버전이 없다.
    await fixMockClock(page, "2026-08-01T09:00:00+09:00");
    const empty = await callMockApi(page, "GET", "/api/public/pricing");
    expect(empty.status).toBe(404);
    expect(empty.body).toMatchObject({ code: "PRICE_SCHEDULE_NOT_PUBLISHED" });

    await clientNavigate(page, "/pricing");
    // 공개 요금 화면은 옛 요금 API가 아니라 새 요금표 게시 여부만 따른다.
    await expect(page.getByText("새 요금제 안내")).toBeVisible();
    await expect(page.getByText(/39,900원/)).toHaveCount(0);
  });

  test("사무소 대표가 승인된 시작 고객 합의와 가격 보장 기간을 확인한다", async ({ page }) => {
    await page.goto("/ops/start-customer-agreements");
    await expect(page.getByRole("table", { name: "시작 고객 합의 목록" })).toBeVisible();

    await test.step("승인 전에는 사무소 화면에 합의가 없다", async () => {
      await callMockApi(page, "POST", "/api/mock-control/acting-office", { officeId: 43 });
      const before = await callMockApi(page, "GET", "/api/subscriptions/start-customer-agreement");
      expect(before.status).toBe(404);
      await callMockApi(page, "POST", "/api/mock-control/acting-office", { officeId: 12 });
    });

    await test.step("다른 운영자가 등록한 사무소 43의 합의를 승인한다", async () => {
      await page.getByRole("button", { name: "합의 2 승인" }).click();
      await page
        .getByRole("dialog", { name: "시작 고객 합의 승인" })
        .getByRole("button", { name: "승인", exact: true })
        .click();
      await expect(page.getByRole("status", { name: "승인 결과" })).toContainText(
        "합의 2를 승인했습니다.",
      );
    });

    await test.step("사무소 대표는 승인된 합의의 무료 종료와 가격 보장 기간을 확인하고 확인을 기록한다", async () => {
      await callMockApi(page, "POST", "/api/mock-control/acting-office", { officeId: 43 });
      await clientNavigate(page, "/billing/start-agreement");
      await expect(page.getByText("2027-07-01 00:00").first()).toBeVisible();
      await expect(page.getByText("2027-07-START")).toBeVisible();
      await expect(page.getByText("2027-07-01 00:00 ~ 2028-07-01 00:00")).toBeVisible();
      await expect(page.getByText(/주간 사용 확인: 예/)).toBeVisible();
      await page.getByRole("button", { name: "합의 내용 확인" }).click();
      await expect(page.getByText(/에 확인했습니다\./)).toBeVisible();
      const agreement = await callMockApi(
        page,
        "GET",
        "/api/subscriptions/start-customer-agreement",
      );
      expect(agreement.body).toMatchObject({
        agreementId: 2,
        status: "APPROVED",
        priceVersion: "2027-07-START",
      });
      expect(
        (agreement.body as { ownerAcknowledgedAt: string | null }).ownerAcknowledgedAt,
      ).not.toBeNull();
    });
  });
});

async function captureField(page: import('@playwright/test').Page, index: number) {
  const link = new URL(page.url());
  if (!['localhost','127.0.0.1'].includes(link.hostname)) throw new Error('Synthetic local only');
  await page.evaluate(async()=>{await document.fonts.ready;});
  await page.screenshot({
    path: 'visit-evidence/'+String(index).padStart(2,'0')+'-'+test.info().project.name+'.png',
    animations:'disabled',
    fullPage:true,
    mask:[page.locator('input[type="password"]:visible,input[inputmode="tel"]:visible,input[inputmode="email"]:visible,input[type="tel"]:visible,input[type="email"]:visible')],
    maskColor:'#E5E7EB',
  });
}
