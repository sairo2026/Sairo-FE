import { expect, test, type Page } from "@playwright/test";
import { useMockOfficeRole } from "../support/app";
import { clientNavigate, fixMockClock } from "../support/scenario";
import {
  APPROVER_LINK,
  confirmBothVisits,
  detailOf,
  prepareApprover,
  requestsOf,
  pickVisitCandidate,
  pickVisitCustomer,
  selectOnApproverLink,
  submitBothRequests,
} from "../support/visit-flow";

// 개발플로우 4장 시나리오 4·5를 정합화 기준 흐름(승인자 조건·중개사 신청·승인자 선택)으로 재현한다.
// 4: 조율 생성 → 출입승인 3건 등록 → 고객·승인자 시간 제출 → 일정 구성 → 확정 → 결과 기록
// 5: 확정된 조율에서 점유자 변경 → 재조율 → 재확정

async function capture(page: Page, index: number) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(360);
  await page.screenshot({
    path:
      "visit-evidence/" + String(index).padStart(2, "0") + "-" + test.info().project.name + ".png",
    fullPage: !(await page.getByRole("dialog").first().isVisible()),
    maskColor:"#e1e6f2",
    animations: "disabled",
    caret: "hide",
    mask: [
      page.locator(
        'input[type="tel"],input[type="email"],input[type="password"],input[readonly],textarea[readonly]',
      ),
    ],
  });
}

async function registerApproval(
  page: Page,
  values: { name: string; phone: string; coApprover?: boolean; from?: string; until?: string },
) {
  await page.getByRole("button", { name: "+ 출입승인 등록" }).click();
  const dialog = page.getByRole("dialog", { name: "출입승인 등록" });
  await dialog.getByLabel("승인자 이름").fill(values.name);
  await dialog.getByLabel("승인자 연락처").fill(values.phone);
  if (values.coApprover) await dialog.getByLabel("공동 승인자").check({ force: true });
  if (values.from) await dialog.getByLabel("승인 시작일").fill(values.from);
  if (values.coApprover) await capture(page, 7);
  if (values.until) await dialog.getByLabel("승인 종료일").fill(values.until);
  await dialog.getByRole("button", { name: "등록", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(values.name).first()).toBeVisible();
}

test.describe("시나리오 4 방문 조율 생성부터 결과 기록까지", () => {
  test.beforeEach(async ({ page }) => {
    await fixMockClock(page);
    await useMockOfficeRole(page, "OWNER");
  });

  test("조율을 만들고 두 매물에 출입승인 3건을 등록해 승인자 링크를 발급한다", async ({ page }) => {
    await test.step("/coordinations/new에서 고객과 후보 매물을 골라 조율을 만든다", async () => {
      await page.goto("/coordinations");
      await capture(page, 1);
      await page.getByRole("link", { name: "조율 만들기" }).click();
      const hint = page.locator('[data-scroll-hint="fixed"]');
      await page.getByRole("combobox", { name: "고객 검색" }).fill("김수요");
      await expect(page.getByRole("option", { name: /김수요/ }).first()).toBeVisible();
      await expect(hint).toHaveCount(1);
      await expect(hint).toBeHidden();
      await capture(page, 2);
      await pickVisitCustomer(page, "김수요");
      await expect(hint).toHaveCSS("visibility", "visible");
      await expect(page.getByText("선택한 고객")).toBeVisible();
      await capture(page, 3);
      await page.getByRole("combobox", { name: "매물 검색" }).fill("국민대");
      await expect(page.getByRole("option").first()).toBeVisible();
      await capture(page, 4);
      await pickVisitCandidate(page, "국민대 앞 아파트", "국민대");
      await expect(page.getByText("후보 매물 선택 (1/20)", { exact: true })).toBeVisible();
      await expect(
        page.getByRole("list", { name: "선택한 후보 매물" }).getByText("국민대 앞 아파트"),
      ).toBeVisible();
      await capture(page, 5);
      await page.getByRole("button", { name: "조율 만들기" }).click();
      await expect(page).toHaveURL(/\/coordinations\/81\d\d$/);
      await expect(page.getByText("시간 수집 중").first()).toBeVisible();
      await capture(page, 6);
    });

    await test.step("국민대 앞 아파트에 공동 승인자와 다음 기간 대표 승인자를 등록한다", async () => {
      await clientNavigate(page, "/properties/501/access-approvals");
      await expect(page.getByText("박점유").first()).toBeVisible();
      await registerApproval(page, {
        name: "정관리",
        phone: "01011112222",
        coApprover: true,
        until: "2099-12-31",
      });
      await registerApproval(page, {
        name: "정다음",
        phone: "01033334444",
        from: "2027-01-01",
        until: "2027-01-31",
      });
    });

    await test.step("정릉 상가에 대표 승인자를 등록하고 승인자 링크를 발급한다", async () => {
      await clientNavigate(page, "/properties/502/access-approvals");
      await expect(page.getByText("등록된 출입승인이 없습니다.")).toBeVisible();
      await registerApproval(page, { name: "정상가", phone: "01055556666", until: "2099-12-31" });
      await page.getByRole("button", { name: "링크 발급" }).click();
      const dialog = page.getByRole("dialog", { name: "승인자 링크" });
      await expect(dialog.getByLabel("발급된 링크")).toHaveValue(/\/approver\//);
      await dialog.getByRole("button", { name: "닫기" }).first().click();
      await expect(page.getByRole("button", { name: "링크 재발급" })).toBeVisible();
      await capture(page, 8);
    });
  });

  test("고객이 공개 링크에서 가능한 시간을 제출한다", async ({ page }) => {
    await page.goto("/visit-responses/customer-token-0000001");
    await page.getByRole("button", { name: "11월 12일 (목)" }).click();
    for (const time of ["10:00", "10:30", "11:00", "11:30"]) {
      await page.getByRole("button", { name: time, exact: true }).click();
    }
    await expect(page.getByText("선택한 시간 · 11월 12일 10:00~12:00")).toBeVisible();
    await capture(page, 9);
    await page.getByRole("button", { name: "가능한 시간 제출" }).click();
    await expect(page.getByText("가능한 시간을 제출했습니다.")).toBeVisible();
    await capture(page, 10);
  });

  test("승인자가 승인자 링크에서 방문 조건을 등록한다", async ({ page }) => {
    await page.goto("/approver/NzAwMToxNzYyNzM2NDAwMDAw.approver-token-primary-0001");
    await expect(page.getByRole("tab", { name: "조건 등록" })).toBeVisible();
    await page.getByLabel("하루 최대 방문 횟수").fill("4");
    await capture(page, 11);
    await page.getByRole("button", { name: "조건 저장" }).click();
    await expect(page.getByText("조건 2번 버전으로 저장했습니다.")).toBeVisible();
    await capture(page, 12);
  });

  test("일정을 구성하고 중개사가 계산된 구간으로 신청하면 승인자가 겹치는 신청을 비교해 선택한다", async ({
    page,
  }) => {
    await test.step("/coordinations/801에서 일정을 저장해 신청 가능한 시작 시각을 계산한다", async () => {
      await page.goto("/coordinations/801");
      await expect(page.getByText("조율 가능").first()).toBeVisible();
      await capture(page, 13);
      await page.getByRole("button", { name: "일정 저장" }).click();
      await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();
      await expect(page.getByRole("list", { name: "계산된 시작 시각" })).toBeVisible();
      await page.getByRole("button", { name: "충돌 확인" }).click();
      await expect(page.getByText("겹치는 일정이 없습니다.")).toBeVisible();
      await capture(page, 14);
    });

    await test.step("국민대 앞 아파트에 계산된 구간으로 방문 신청을 낸다", async () => {
      await page.getByRole("button", { name: "방문 신청", exact: true }).first().click();
      const form = page.locator("form").filter({ hasText: "신청 가능 구간" });
      await form.getByRole("button", { name: / ~ / }).first().click();
      await capture(page, 15);
      await form.getByRole("button", { name: "방문 신청 제출" }).click();
      await expect(page.getByText(/방문 신청을 제출했습니다/)).toBeVisible();
      await expect(page.getByText("신청 대기").first()).toBeVisible();
      await capture(page, 16);
    });

    await test.step("신청 현황에서 신청 대기 상태를 확인한다", async () => {
      await page.getByRole("link", { name: "신청 현황과 알림" }).click();
      await expect(page).toHaveURL(/\/coordinations\/801\/requests/);
      await expect(page.getByText("신청 대기").first()).toBeVisible();
      await capture(page, 17);
    });

    await test.step("승인자가 겹치는 두 신청 중 하나를 선택하면 다른 신청은 시간 마감된다", async () => {
      await clientNavigate(page, "/approver/NzAwMToxNzYyNzM2NDAwMDAw.approver-token-primary-0001");
      await page.getByRole("tab", { name: "신청 비교·선택" }).click();
      await expect(page.getByText("사이로공인중개사 · 김중개")).toBeVisible();
      await expect(page.getByText("정릉부동산 · 박중개")).toBeVisible();
      await capture(page, 18);
      await page.getByRole("button", { name: "김중개 신청 선택" }).click();
      await capture(page, 19);
      await page
        .getByRole("dialog", { name: "이 신청을 선택하시겠습니까" })
        .getByRole("button", { name: "선택하기" })
        .click();
      await expect(page.getByText(/선택한 신청이 확정되었습니다/)).toBeVisible();
      await capture(page, 20);
      await page.getByRole("tab", { name: "확정 일정" }).click();
      await expect(page.getByText("사이로공인중개사 · 김중개")).toBeVisible();
      await capture(page, 21);
    });
  });

  test("중개사가 낸 신청을 승인자가 선택하면 조율이 확정 완료가 된다", async ({ page }) => {
    const secondLink = await submitBothRequests(page);

    await test.step("첫 매물만 확정되면 조율은 아직 확정 완료가 아니다", async () => {
      await selectOnApproverLink(page, APPROVER_LINK, "이중개");
      const afterFirst = await detailOf(page);
      expect(afterFirst.status).toBe("APPLYING");
      expect(afterFirst.scheduleItems.map((item) => item.result)).toEqual(["SCHEDULED"]);
    });

    await test.step("둘째 매물까지 확정되면 조율이 확정 완료가 되고 신청 현황에 확정으로 남는다", async () => {
      await selectOnApproverLink(page, secondLink, "이중개");
      await clientNavigate(page, "/coordinations/801");
      await expect(page.getByText("확정 완료").first()).toBeVisible();
      await expect(page.getByRole("heading", { name: "확정된 방문 2건" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "지금 할 일" })).toBeVisible();
      await capture(page, 22);
      const changeButtons = page.getByRole("button", { name: "변경 신청", exact: true });
      await expect(changeButtons).toHaveCount(2);
      await changeButtons.first().click();
      const selectedChange = page.locator('[id^="change-visit-"]').first();
      await expect(selectedChange).toBeFocused();
      await expect(
        selectedChange.getByRole("button", { name: /^(닫기|변경 신청 제출)$/ }).first(),
      ).toBeVisible();
      expect((await detailOf(page)).status).toBe("CONFIRMED");
      const pastCandidates = page
        .locator("details")
        .filter({ has: page.locator("summary", { hasText: /후보 매물/ }) });
      await expect(pastCandidates).not.toHaveAttribute("open");
      await pastCandidates.locator("summary").click();
      await expect(pastCandidates).toHaveAttribute("open", "");
      await clientNavigate(page, "/coordinations/801/requests");
      await expect(page.getByText("확정", { exact: true }).first()).toBeVisible();
      expect((await requestsOf(page)).map((item) => item.status)).toEqual([
        "CONFIRMED",
        "CONFIRMED",
      ]);
    });
  });

  test("확정된 방문의 결과를 기록한다", async ({ page }) => {
    await confirmBothVisits(page);
    // 방문 시각이 지난 뒤에만 방문 완료를 기록할 수 있다.
    await fixMockClock(page, "2026-11-12T13:00:00+09:00");
    await clientNavigate(page, "/coordinations/801");
    await expect(page.getByRole("heading", { name: "확정된 방문 2건" })).toBeVisible();

    await test.step("첫 방문을 완료로 기록해도 남은 방문이 있으면 조율은 확정 완료로 남는다", async () => {
      await page.getByRole("button", { name: "결과 기록" }).first().click();
      await capture(page, 23);
      await page
        .getByRole("dialog", { name: /결과 기록$/ })
        .getByRole("button", { name: "결과 저장" })
        .click();
      await expect(page.getByRole("button", { name: "결과 정정" })).toBeVisible();
      await expect(page.getByText(/승인자 평가 입력 기한은/)).toHaveCount(0);
      await expect.poll(async () => (await detailOf(page)).status).toBe("CONFIRMED");
    });

    await test.step("모든 방문의 결과를 기록하면 조율이 방문 완료가 된다", async () => {
      await page.getByRole("button", { name: "결과 기록" }).first().click();
      await page
        .getByRole("dialog", { name: /결과 기록$/ })
        .getByRole("button", { name: "결과 저장" })
        .click();
      // 첫 방문의 방문 완료 표시가 이미 보이므로 화면 대신 저장 결과를 기다린다.
      await expect.poll(async () => (await detailOf(page)).status).toBe("VISIT_COMPLETED");
      const detail = await detailOf(page);
      expect(detail.scheduleItems.map((item) => item.result)).toEqual(["COMPLETED", "COMPLETED"]);
      await capture(page, 24);
    });
  });
});

test.describe("시나리오 5 점유자 변경에 따른 재조율", () => {
  test.beforeEach(async ({ page }) => {
    await fixMockClock(page);
    await useMockOfficeRole(page, "OWNER");
  });

  test("출입승인 철회를 접수하면 조율이 재조율 필요가 되고 일정을 다시 구성할 수 있다", async ({
    page,
  }) => {
    await page.goto("/coordinations/801");
    await expect(page.getByText("조율 가능").first()).toBeVisible();

    await test.step("점유자 변경으로 출입승인 7001 철회를 접수한다", async () => {
      await page.getByRole("button", { name: "출입승인 철회 접수" }).click();
      const dialog = page.getByRole("dialog", { name: "출입승인 철회 접수" });
      await dialog.getByLabel("출입승인 번호").fill("7001");
      await dialog.getByLabel("철회 날짜").fill("2026-11-09");
      await dialog.getByLabel("철회 시각").fill("10:00");
      await dialog.getByLabel("철회 사유").fill("점유자 변경");
      await capture(page, 25);
      await dialog.getByRole("button", { name: "철회 접수" }).click();
      await expect(page.getByText("재조율 필요").first()).toBeVisible();
      await expect(page.getByText(/재조율이 필요합니다/).first()).toBeVisible();
      await capture(page, 26);
    });

    await test.step("이미 재조율 필요이므로 다시 전환하지 않고 일정을 다시 저장해도 재조율 필요가 유지된다", async () => {
      await expect(page.getByText(/재조율이 필요한 상태입니다/)).toBeVisible();
      await expect(page.getByRole("button", { name: "재조율 필요로 전환" })).toHaveCount(0);
      await page.getByRole("button", { name: "일정 저장" }).click();
      await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();
      await expect(page.getByText("재조율 필요").first()).toBeVisible();
    });

    await test.step("철회된 출입승인은 매물의 출입승인 목록에 철회됨으로 남는다", async () => {
      await clientNavigate(page, "/properties/501/access-approvals");
      await expect(page.getByText("철회됨").first()).toBeVisible();
    });
  });

  test("새 출입승인으로 다시 신청해 재확정한다", async ({ page }) => {
    await confirmBothVisits(page);

    await test.step("점유자 변경으로 출입승인 7001을 철회하면 그 승인으로 확정된 방문만 변경 필요가 된다", async () => {
      await page.getByRole("button", { name: "출입승인 철회 접수" }).click();
      const dialog = page.getByRole("dialog", { name: "출입승인 철회 접수" });
      await dialog.getByLabel("출입승인 번호").fill("7001");
      await dialog.getByLabel("철회 날짜").fill("2026-11-09");
      await dialog.getByLabel("철회 시각").fill("10:00");
      await dialog.getByLabel("철회 사유").fill("점유자 변경");
      await dialog.getByRole("button", { name: "철회 접수" }).click();
      await expect(page.getByText("재조율 필요").first()).toBeVisible();
      await expect
        .poll(
          async () =>
            (await detailOf(page)).scheduleItems.find((item) => item.candidatePropertyId === 8011)
              ?.state,
        )
        .toBe("RESCHEDULE_REQUIRED");
      const { scheduleItems } = await detailOf(page);
      expect(scheduleItems.find((item) => item.candidatePropertyId === 8012)?.state).toBe("VALID");
    });

    const newLink = await prepareApprover(page, 501, {
      name: "새점유",
      phone: "01077778888",
      validFrom: "2026-11-09T10:00:00+09:00",
    });

    await test.step("변경이 필요한 방문을 새 출입승인의 구간으로 변경 신청한다", async () => {
      await clientNavigate(page, "/coordinations/801");
      await expect(page.getByText("변경 필요").first()).toBeVisible();
      await capture(page, 27);
      const row = page.getByRole("listitem", { name: "국민대 앞 아파트" });
      await row.getByRole("button", { name: "직접 구간 골라 변경 신청" }).click();
      const form = row.locator("form");
      await form.getByRole("button", { name: / ~ / }).first().click();
      await form.getByLabel("희망 시작").fill("10:30");
      await form.getByLabel("희망 종료").fill("11:00");
      await capture(page, 28);
      await form.getByRole("button", { name: "변경 신청 제출" }).click();
      await expect(page.getByText(/변경 신청을 올렸습니다/)).toBeVisible();
      await capture(page, 29);
      await expect.poll(async () => (await detailOf(page)).status).toBe("RESCHEDULE_REQUIRED");
    });

    await test.step("새 출입승인의 승인자가 선택하면 영향 방문이 해소되어 확정 완료로 돌아간다", async () => {
      // 확정된 방문을 바꾸는 변경 신청은 승인자 화면의 확정 일정 탭에 들어온다.
      await selectOnApproverLink(page, newLink, "이중개", "확정 일정");
      await clientNavigate(page, "/coordinations/801");
      await expect(page.getByText("확정 완료").first()).toBeVisible();
      await capture(page, 30);
      const items = (await detailOf(page)).scheduleItems.filter(
        (item) => item.candidatePropertyId === 8011,
      );
      expect(items.map((item) => item.result)).toEqual(["CANCELLED", "SCHEDULED"]);
      expect(items[1]?.state).toBe("VALID");
      expect(items[1]?.scheduledStartAt).toContain("10:30:00");
    });
  });
});
