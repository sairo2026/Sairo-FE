import { expect, test } from "@playwright/test";
import { settle, useMockOfficeRole } from "./support/app";

test("가입 안내는 접어 읽고 약관 상세에서 서버 동의 버전을 확인한다", async ({
  page,
}, testInfo) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/signup/verify-email?token=valid-token-0000000000");
  await settle(page);

  const notice = page.locator("details").filter({ hasText: "개인정보 수집·이용 안내 자세히 보기" });
  await expect(notice).not.toHaveAttribute("open");
  await page.screenshot({ path: testInfo.outputPath("signup-before.png"), fullPage: true });
  await notice.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(notice).toHaveAttribute("open", "");
  await expect(notice.getByRole("table")).toBeVisible();

  const opener = page.getByRole("button", { name: /이용약관 전문 보기/ });
  await opener.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("시행 버전 1.0");
  await expect(dialog.getByRole("link", { name: "전문 페이지 열기" })).toHaveAttribute(
    "href",
    "/legal/previous/terms/1.0",
  );
  await page.screenshot({ path: testInfo.outputPath("signup-detail.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

test("구독 구매 동의는 서버의 결제·환불 조건을 체크 항목에 표시한다", async ({
  page,
}, testInfo) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/billing/consent");
  await settle(page);

  await expect(page.getByRole("checkbox", { name: /월 선불 자동결제에 동의합니다/ })).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: /해지와 환불 조건을 확인했습니다/ }),
  ).toBeVisible();
  await expect(page.getByText(/다시 동의받기 전에는 결제되지 않습니다/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("billing-conditions.png"), fullPage: true });
});

test("버전별 공개 약관 주소는 요청한 버전의 본문을 보여준다", async ({ page }) => {
  await page.goto("/legal/policies/TERMS/1.0");
  await expect(page.getByText("이 문서는 시행 버전 1.0입니다.")).toBeVisible();
  await expect(
    page.getByText("시행 버전 1.0 / 시행일 2026년 11월 10일", { exact: true }),
  ).toBeVisible();
  await page.goto("/legal/policies/TERMS/1.1");
  await expect(page.getByRole("heading", { name: "이용약관 (시행 버전 1.1)" })).toBeVisible();
  await expect(
    page.getByText("시행 버전 1.1 / 시행일 2026년 12월 1일", { exact: true }),
  ).toBeVisible();
});

test("높이가 작은 화면에서도 일반 정액 결제 직전 고지를 읽고 취소할 수 있다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await page.setViewportSize({ width: 320, height: 256 });
  await page.addInitScript(() => {
    const fetchOriginal = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      const response = await fetchOriginal(input, init);
      if (!response.ok) return response;
      if (url.pathname === "/api/subscriptions/current") {
        const data = await response.json();
        return Response.json({
          ...data,
          status: "PRE_PAYMENT",
          currentPeriodEnd: null,
          nextChargeAmount: 59000,
          readiness: {
            ...data.readiness,
            hasBillingKey: true,
            hasValidConsent: true,
            legacyPurchaseConsentAvailable: false,
          },
        });
      }
      if (url.pathname === "/api/subscriptions/flat-rate-paid-conversion") {
        return Response.json({
          ...(await response.json()),
          enabled: true,
          state: "CONSENTED",
          contractId: "018d7680-8fa2-7af1-8b91-d96dca04ef02",
          planCode: "PRO",
          planName: "프로",
          priceRevision: 7,
          memberLimit: 3,
          monthlyAmountWon: 59000,
          vatAmountWon: 5364,
          vatIncluded: true,
          termsVersion: "1.1",
          cardReady: true,
          firstPaymentAvailable: true,
          firstPaymentRequiresExplicitAction: true,
        });
      }
      return response;
    };
  });
  await page.goto("/billing");
  const open = page.getByRole("button", { name: "지금 결제", exact: true });
  await expect(open).toBeEnabled();
  await open.click();
  const dialog = page.getByRole("dialog", { name: "지금 결제" });
  const confirm = dialog.getByRole("button", { name: "결제하기", exact: true });
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await expect(dialog).toContainText("59,000원");
  await dialog.getByRole("link", { name: "구독·결제 약관 1.1" }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole("link", { name: "구독·결제 약관 1.1" })).toBeInViewport();
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});
