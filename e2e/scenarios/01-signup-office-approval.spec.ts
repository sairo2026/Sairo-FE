import { expect, test } from "@playwright/test";
import { settle, useMockOfficeRole } from "../support/app";
import { callMockApi, clientNavigate } from "../support/scenario";

// 개발플로우 4장 시나리오 1: 이메일 회원가입 → 사무소 등록 신청 → 운영자 승인 → 로그인
test.describe("시나리오 1 이메일 가입부터 사무소 승인 뒤 로그인까지", () => {
  test("가입하고 사무소 등록 신청과 증빙을 내면 심사 중 화면에 머문다", async ({
    page,
  }, testInfo) => {
    await useMockOfficeRole(page, "OWNER");
    await test.step("/signup/email에서 이름과 이메일을 넣고 인증 링크를 받는다", async () => {
      await page.goto("/signup");
      await page.getByRole("link", { name: "이메일로 회원가입하기" }).click();
      await expect(page.getByText("기본 가입 정보 입력")).toBeVisible();
    await captureField(page, 1);
      await page.getByLabel(/^이름/).fill("김중개");
      await page.getByLabel(/^이메일 인증/).fill("new@example.com");
      await page.getByRole("button", { name: "인증 링크 받기" }).click();
      await expect(page.getByText(/인증 링크 요청을 접수했습니다/)).toBeVisible();
    await captureField(page, 2);
    });

    await test.step("메일의 인증 링크를 새로 열면 이메일 인증이 완료되고 이름은 다시 입력한다", async () => {
      await page.goto("/signup/verify-email?token=valid-token-0000000000");
      await expect(page.getByText("기본 가입 정보 입력")).toBeVisible();
      await expect(page.getByText("인증이 완료되었습니다.")).toBeVisible();
    await captureField(page, 3);
      // 가입 입력은 저장소에 남기지 않으므로 새로 연 화면에서는 비어 있다.
      await expect(page.getByLabel(/^이름/)).toHaveValue("");
      await page.getByLabel(/^이름/).fill("김중개");
    });

    await test.step("휴대폰 번호 입력과 필수 약관 동의 뒤 비밀번호를 정해 가입한다", async () => {
      await page.getByLabel(/^휴대폰 번호/).fill("01012345678");
      await expect(page.getByText(/이메일로 본인을 확인하며/)).toBeVisible();
      await page.getByLabel(/이용약관에 동의합니다/).check({ force: true });
      await page.getByRole("checkbox", { name: "위 내용을 확인했습니다." }).check({ force: true });
      await page.getByRole("button", { name: "다음" }).click();
      await expect(page.getByText("비밀번호 설정").first()).toBeVisible();
    await captureField(page, 4);
      await page.getByLabel(/^비밀번호 설정\*?$/).fill("abcd1234!");
      await page.getByLabel(/^비밀번호 확인/).fill("abcd1234!");
      await page.getByRole("button", { name: "회원가입하기" }).click();
      await expect(page).toHaveURL(/\/office\/start$/);
    });

    await test.step("/office/start에서 새 사무소 생성을 고르고 등록번호와 기본 정보를 낸다", async () => {
      await page.getByRole("radio", { name: /새 사무소 생성/ }).click();
    await captureField(page, 5);
      await page.getByRole("button", { name: "다음" }).click();
      await expect(page).toHaveURL(/\/office\/register/);
    await captureField(page, 6);
      await page.getByLabel("중개사무소 사업자등록번호").fill("1234567890");
      await page.getByLabel("중개사무소 등록관청").fill("서울특별시 종로구");
      await page.getByLabel("중개사무소 개설등록번호").fill("11110-2026-00099");
      await page.getByRole("button", { name: "다음" }).click();
      await page.getByLabel("사무소명").fill("새사무소");
      await page.getByLabel("사무소 대표자명").fill("김대표");
      await page.getByLabel("사무소 대표 연락처").fill("01011112222");
      await page.getByLabel("중개사무소 주소").fill("서울시 종로구 1");
      await page.getByLabel("신청자의 등록관계").selectOption({ label: "대표 본인" });
      await page
        .getByRole("checkbox", { name: "사무소 대표로서 위 내용을 확인했습니다." })
        .check({ force: true });
      await page.getByRole("button", { name: "다음" }).click();
      await expect(page).toHaveURL(/\/office\/register\/evidence\?registrationId=31/);
    await captureField(page, 7);
    });

    await test.step("증빙 세 가지를 올려 등록하면 심사 중 상태가 된다", async () => {
      for (const type of [
        "BROKERAGE_LICENSE",
        "BUSINESS_CERTIFICATE",
        "REPRESENTATIVE_QUALIFICATION",
      ]) {
        await page.locator(`input[data-evidence-type="${type}"]`).setInputFiles({
          name: `${type.toLowerCase()}.png`,
          mimeType: "image/png",
          buffer: Buffer.from("e2e"),
        });
      }
      // 증빙 제출도 사무소 대표 안내를 확인해야 열린다(카탈로그를 받은 뒤 활성화).
      const evidenceNotice = page.getByRole("checkbox", {
        name: "사무소 대표로서 위 내용을 확인했습니다.",
      });
      await expect(evidenceNotice).toBeEnabled();
      await evidenceNotice.check({ force: true });
      await page.getByRole("button", { name: "등록", exact: true }).click();
      await expect(page).toHaveURL(/\/office\/review/);
      await expect(page.getByText("신규 사무소 등록 심사 진행 중입니다.")).toBeVisible();
      await expect(page.getByText(/^서류를 확인하고 있습니다\./)).toBeVisible();
    await captureField(page, 8);
      const notice = page.getByText(/^서류를 확인하고 있습니다\./);
      const confirm = page.getByRole("button", { name: "확인", exact: true });
      const noticeBox = await notice.boundingBox();
      const confirmBox = await confirm.boundingBox();
      if (!noticeBox || !confirmBox) throw new Error("심사 안내 또는 확인 버튼이 보이지 않습니다.");
      expect(noticeBox.y + noticeBox.height).toBeLessThan(confirmBox.y);
      await page.screenshot({ path: testInfo.outputPath("office-review-pending.png") });
    });
  });

  test("운영자가 심사 항목을 모두 확인하고 사무소 인증을 승인한다", async ({ page }) => {
    await page.goto("/ops/mfa");
    await page.getByLabel(/^확인 코드/).fill("123456");
    await page.getByRole("button", { name: "확인", exact: true }).click();
    await expect(page).toHaveURL(/\/ops$/);
    await page.goto("/ops/registrations");
    await settle(page);
    await page.getByRole("link", { name: "101", exact: true }).click();
    await expect(page.getByRole("heading", { name: "인증 신청 101" })).toBeVisible();
    await captureField(page, 9);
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
    await captureField(page, 10);
    await page.getByRole("button", { name: "승인", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "승인", exact: true }).click();
    await expect(page.getByText("인증 신청을 승인했습니다.")).toBeVisible();
    await captureField(page, 11);
    await expect(page.getByRole("button", { name: "사무소 인증 회수" })).toBeVisible();
  });

  test("운영자 승인이 가입자의 신청 31번과 접근 상태에 반영된다", async ({ page }) => {
    await useMockOfficeRole(page, "NEW");
    await page.goto("/office/register");
    await page.getByLabel("중개사무소 사업자등록번호").fill("1234567890");
    await page.getByLabel("중개사무소 등록관청").fill("서울특별시 종로구");
    await page.getByLabel("중개사무소 개설등록번호").fill("11110-2026-00099");
    await page.getByRole("button", { name: "다음" }).click();
    await page.getByLabel("사무소명").fill("새사무소");
    await page.getByLabel("사무소 대표자명").fill("김대표");
    await page.getByLabel("사무소 대표 연락처").fill("01011112222");
    await page.getByLabel("중개사무소 주소").fill("서울시 종로구 1");
    await page.getByLabel("신청자의 등록관계").selectOption({ label: "대표 본인" });
    await page
      .getByRole("checkbox", { name: "사무소 대표로서 위 내용을 확인했습니다." })
      .check({ force: true });
    await page.getByRole("button", { name: "다음" }).click();
    await expect(page).toHaveURL(/\/office\/register\/evidence\?registrationId=31/);
    for (const type of [
      "BROKERAGE_LICENSE",
      "BUSINESS_CERTIFICATE",
      "REPRESENTATIVE_QUALIFICATION",
    ]) {
      await page.locator(`input[data-evidence-type="${type}"]`).setInputFiles({
        name: `${type.toLowerCase()}.png`,
        mimeType: "image/png",
        buffer: Buffer.from("e2e"),
      });
    }
    const evidenceNotice = page.getByRole("checkbox", {
      name: "사무소 대표로서 위 내용을 확인했습니다.",
    });
    await expect(evidenceNotice).toBeEnabled();
    await evidenceNotice.check({ force: true });
    await page.getByRole("button", { name: "등록", exact: true }).click();
    await expect(page).toHaveURL(/\/office\/review/);

    await test.step("심사 중에는 신청이 심사 중이고 접근 상태도 심사 중이다", async () => {
      const registration = await callMockApi(page, "GET", "/api/office-registrations/me");
      expect(registration.body).toMatchObject({ registrationId: 31, status: "PENDING_REVIEW" });
      const context = await callMockApi(page, "GET", "/api/auth/context");
      expect(context.body).toMatchObject({
        accessCondition: "OFFICE_UNDER_REVIEW",
        pendingRegistrationId: 31,
      });
    });

    await test.step("운영 심사 목록에 신청 31번이 올라오고 항목을 모두 확인해 승인한다", async () => {
      await clientNavigate(page, "/ops/registrations");
      await settle(page);
      await page.getByRole("link", { name: "31", exact: true }).click();
      await expect(page.getByRole("heading", { name: "인증 신청 31" })).toBeVisible();
      await expect(page.getByText("새사무소").first()).toBeVisible();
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
      await page.getByRole("button", { name: "승인", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: "승인", exact: true }).click();
      await expect(page.getByText("인증 신청을 승인했습니다.")).toBeVisible();
    });

    await test.step("가입자의 신청 31번이 승인되고 구독 전 대표 상태가 된다", async () => {
      const registration = await callMockApi(page, "GET", "/api/office-registrations/me");
      expect(registration.body).toMatchObject({ registrationId: 31, status: "APPROVED" });
      const context = await callMockApi(page, "GET", "/api/auth/context");
      expect(context.body).toMatchObject({
        accessCondition: "VERIFIED_UNPAID",
        role: "OWNER",
        pendingRegistrationId: null,
      });
      expect((context.body as { officeId: number }).officeId).toBeGreaterThan(0);
    });
  });

  test("승인 뒤 이메일로 로그인하면 업무 홈으로 들어간다", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("link", { name: "이메일로 로그인하기" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "로그인" })).toBeVisible();
    await page.getByLabel(/^이메일/).fill("agent@example.com");
    await page.getByLabel(/^비밀번호/).fill("mock-password-1");
    await page.getByRole("button", { name: "로그인하기", exact: true }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/home");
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
