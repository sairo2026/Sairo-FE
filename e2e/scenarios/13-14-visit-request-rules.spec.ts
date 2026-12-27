import { expect, test } from "@playwright/test";
import { useMockOfficeRole } from "../support/app";
import { callMockApi, clientNavigate, expireQueryCache, fixMockClock } from "../support/scenario";
import {
  APPROVER_LINK,
  APPROVER_TOKEN,
  NOTICE_VERSION,
  confirmBothVisits,
  createCoordinationWithTimes,
  detailOf,
  noticesOf,
  requestsOf,
  selectByApi,
  selectOnApproverLink,
  submitBothRequests,
  submitCalculatedRequest,
} from "../support/visit-flow";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
});

// 개발플로우 4장 시나리오 13: 승인자 조건 → 두 중개사 신청 공존 → 승인자 선택 → 재검증 → 시간 마감 알림
// → 조건 위반 신청 422 → 취소된 빈자리 자동 승격 없음
test.describe("시나리오 13 승인자 조건과 신청 선택", () => {
  test("승인자가 여섯 가지 조건을 등록한다", async ({ page }) => {
    await page.goto(APPROVER_LINK);
    await expect(page.getByRole("tab", { name: "조건 등록" })).toBeVisible();
    await page.getByLabel("하루 최대 방문 횟수").fill("2");
    await page.getByLabel("방문 간 최소 간격(분)").fill("30");
    await page.getByLabel("최소 사전 신청 시간(분)").fill("120");
    await page.getByLabel("1회 허용 시간(분)").fill("40");
    await page.getByLabel("적용 종료일").fill("2026-12-31");
    await page.getByRole("button", { name: "목요일 시간대 추가" }).click();
    await page.getByRole("button", { name: "조건 저장" }).click();
    await expect(page.getByText("조건 2번 버전으로 저장했습니다.")).toBeVisible();
  });

  test("겹치는 두 중개사 신청이 함께 보이고 하나를 고르면 다른 신청은 시간 마감되며 처리된 신청은 다시 고를 수 없다", async ({
    page,
  }) => {
    await page.goto(APPROVER_LINK);
    await page.getByRole("tab", { name: "신청 비교·선택" }).click();

    await test.step("같은 매물에 겹치는 두 사무소의 신청이 승인 대기로 함께 보인다", async () => {
      await expect(page.getByText("사이로공인중개사 · 김중개")).toBeVisible();
      await expect(page.getByText("정릉부동산 · 박중개")).toBeVisible();
      await expect(page.getByText(/겹치는 신청은 승인 대기로 함께 보이며/)).toBeVisible();
    });

    await test.step("다른 창에서 김중개 신청이 먼저 선택된 뒤 박중개 신청을 고르면 409로 안내한다", async () => {
      const selected = await callMockApi(
        page,
        "POST",
        "/api/public/approver-property-links/access/visit-requests/9001/select",
        {
          token: "NzAwMToxNzYyNzM2NDAwMDAw.approver-token-primary-0001",
          payload: { comparedRequestIds: [9001, 9002], acknowledgedNoticeVersion: "2026-11" },
        },
        { "If-Match": "1" },
      );
      expect(selected.status).toBe(200);
      await page.getByRole("button", { name: "박중개 신청 선택" }).click();
      await page
        .getByRole("dialog", { name: "이 신청을 선택하시겠습니까" })
        .getByRole("button", { name: "선택하기" })
        .click();
      await expect(
        page.getByText(/이미 처리되었거나 희망 시작 시각이 지난 신청입니다/),
      ).toBeVisible();
      await capture(page, 36);
      const again = await callMockApi(
        page,
        "POST",
        "/api/public/approver-property-links/access/visit-requests/9002/select",
        {
          token: "NzAwMToxNzYyNzM2NDAwMDAw.approver-token-primary-0001",
          payload: { comparedRequestIds: [9002], acknowledgedNoticeVersion: "2026-11" },
        },
        { "If-Match": "1" },
      );
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject({ code: "VISIT_REQUEST_INVALID_STATE" });
    });
  });

  test("조건에 맞지 않는 구간의 신청은 422로 거부되고 자동 승격이 없음을 신청 현황에 안내한다", async ({
    page,
  }) => {
    await page.goto("/coordinations/801");
    await page.getByRole("button", { name: "일정 저장" }).click();
    await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();

    await test.step("계산된 구간 밖 시각으로 신청하면 APPROVER_CONDITION_VIOLATED 422를 받는다", async () => {
      const rejected = await callMockApi(
        page,
        "POST",
        "/api/visit-coordinations/801/visit-requests",
        {
          candidatePropertyId: 8011,
          requestedStartAt: "2026-11-18T20:00:00+09:00",
          requestedEndAt: "2026-11-18T20:30:00+09:00",
          expectedDurationMinutes: 30,
        },
      );
      expect(rejected.status).toBe(422);
      expect(rejected.body).toMatchObject({ code: "APPROVER_CONDITION_VIOLATED" });
    });

    await test.step("신청 현황 화면은 시간 마감 신청이 자동 승격되지 않음을 안내한다", async () => {
      await page.getByRole("link", { name: "신청 현황과 알림" }).click();
      await expect(page.getByText(/자동으로 승격되지 않습니다/).first()).toBeVisible();
      await capture(page, 37);
    });
  });

  test("선택 뒤 재검증 실패와 확정 취소로 생긴 빈자리가 이전 대기자에게 넘어가지 않는다", async ({
    page,
  }) => {
    await page.goto("/coordinations/801");
    await expect(page.getByText("조율 가능").first()).toBeVisible();
    await page.getByRole("button", { name: "일정 저장" }).click();
    await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();
    const first = await submitCalculatedRequest(page, 801, 8011);
    // 다른 고객의 조율 건도 같은 매물의 같은 시간에 신청해 두 신청이 겹친다.
    const otherCoordination = await createCoordinationWithTimes(page, {
      customerId: 302,
      propertyId: 501,
    });
    const otherCandidate = (await detailOf(page, otherCoordination)).candidateProperties[0];
    const second = await submitCalculatedRequest(
      page,
      otherCoordination,
      otherCandidate?.candidatePropertyId ?? 0,
    );

    await test.step("겹치는 첫 신청이 확정되면 두 번째 신청은 시간 마감된다", async () => {
      const selected = await selectByApi(page, first, 1, [first, second]);
      expect(selected.status).toBe(200);
      expect(selected.body).toMatchObject({
        requestStatus: "CONFIRMED",
        timeClosedRequestIds: [second],
      });
      expect((await requestsOf(page, otherCoordination))[0]).toMatchObject({
        status: "TIME_CLOSED",
      });
    });

    await test.step("확정 방문을 취소해도 시간 마감된 신청은 되살아나지 않고 빈자리 알림만 받는다", async () => {
      const detail = await detailOf(page, 801);
      const item = detail.scheduleItems[0];
      if (!item) throw new Error("확정된 방문 일정이 없습니다.");
      const cancelled = await callMockApi(
        page,
        "PATCH",
        `/api/visit-schedule-items/${item.itemId}/result`,
        { result: "CANCELLED", cancelReasonCode: "USER_CANCEL" },
        { "If-Match": String(detail.version) },
      );
      expect(cancelled.status).toBe(200);
      expect((await requestsOf(page, 801))[0]).toMatchObject({
        status: "CANCELLED",
        statusReason: "USER_CANCEL",
      });
      expect((await requestsOf(page, otherCoordination))[0]).toMatchObject({
        status: "TIME_CLOSED",
      });
      expect(await noticesOf(page)).toContainEqual(
        expect.objectContaining({ requestId: second, noticeType: "SLOT_REOPENED" }),
      );
    });

    await test.step("다시 낸 신청은 승인자 조건이 바뀐 뒤 선택하면 재검증에 실패하고 시간 마감 신청은 그대로다", async () => {
      const retry = await submitCalculatedRequest(page, 801, 8011);
      const changed = await callMockApi(
        page,
        "PUT",
        "/api/public/approver-property-links/access/conditions",
        {
          token: APPROVER_TOKEN,
          payload: {
            appliesFrom: "2026-11-10T00:00:00+09:00",
            appliesUntil: "2026-12-31T23:59:59+09:00",
            windows: [
              {
                windowType: "WEEKDAY",
                weekday: 3,
                windowDate: null,
                startsTime: "10:00",
                endsTime: "12:00",
                isException: false,
              },
            ],
            impactAcknowledged: false,
            acknowledgedNoticeVersion: NOTICE_VERSION,
          },
        },
      );
      expect(changed.status).toBe(200);
      const selected = await selectByApi(page, retry, 1, [retry]);
      expect(selected.body).toMatchObject({
        requestStatus: "REVALIDATION_FAILED",
        revalidation: { result: "FAILED", failureCode: "CONDITION_CHANGED" },
      });
      expect((await requestsOf(page, 801))[0]).toMatchObject({
        status: "REVALIDATION_FAILED",
        statusReason: "CONDITION_CHANGED",
      });
      expect((await requestsOf(page, otherCoordination))[0]).toMatchObject({
        status: "TIME_CLOSED",
      });
      expect((await detailOf(page, 801)).status).toBe("FINAL_CONFIRMATION_REQUIRED");
    });

    await test.step("신청 현황은 시간 마감 신청이 자동으로 승격되지 않음을 안내한다", async () => {
      await expireQueryCache(page);
      await clientNavigate(page, `/coordinations/${otherCoordination}/requests`);
      await expect(page.getByText("마감된 신청").first()).toBeVisible();
      await expect(page.getByText(/자동으로 승격되지 않습니다/).first()).toBeVisible();
    });
  });
});

// 개발플로우 4장 시나리오 14: 대리 입력 조건 → 본인 입력 활성 시 409 → 재조율 중 변경 신청 → 만료 배치와 409 → 확정 방문 취소
test.describe("시나리오 14 대리 입력 조건과 신청 상태 전이", () => {
  test("새 대표 승인자에 중개사 대리 입력 조건을 저장하고 본인 입력이 활성인 승인에는 대리 입력이 막힌다", async ({
    page,
  }) => {
    await test.step("정릉 상가에 대표 승인자를 등록하고 승인자 조건 화면으로 간다", async () => {
      await page.goto("/properties/502/access-approvals");
      await page.getByRole("button", { name: "+ 출입승인 등록" }).click();
      const dialog = page.getByRole("dialog", { name: "출입승인 등록" });
      await dialog.getByLabel("승인자 이름").fill("정상가");
      await dialog.getByLabel("승인자 연락처").fill("01055556666");
      await dialog.getByLabel("승인 종료일").fill("2099-12-31");
      await dialog.getByRole("button", { name: "등록", exact: true }).click();
      await expect(dialog).toBeHidden();
      await page.getByRole("link", { name: "승인자 조건" }).first().click();
      await expect(page.getByText("등록된 조건 이력이 없습니다.")).toBeVisible();
      await capture(page, 38);
    });

    await test.step("대리 입력으로 저장하면 출처가 중개사 대리 입력인 1번 버전이 적용된다", async () => {
      await page.getByRole("button", { name: "월요일 시간대 추가" }).click();
      await page.getByRole("button", { name: "대리 입력으로 저장" }).click();
      await expect(page.getByText("조건 1번 버전으로 저장했습니다.")).toBeVisible();
      await expect(page.getByText("1번 버전", { exact: true })).toBeVisible();
      await expect(page.getByText("중개사 대리 입력").first()).toBeVisible();
      await expect(page.getByText("적용 중").first()).toBeVisible();
      await capture(page, 39);
    });

    await test.step("승인자 본인 입력이 적용 중인 7001은 대리 입력을 막고 API도 409를 돌려준다", async () => {
      await clientNavigate(page, "/properties/501/access-approvals/7001/conditions");
      await expect(page.getByText(/승인자 본인이 입력한 조건이 적용 중이라/)).toBeVisible();
      await capture(page, 40);
      await expect(page.getByRole("button", { name: "대리 입력으로 저장" })).toHaveCount(0);
      const result = await callMockApi(
        page,
        "PUT",
        "/api/properties/501/access-approvals/7001/approver-conditions/proxy",
        {
          appliesFrom: "2026-11-12T00:00:00+09:00",
          appliesUntil: "2026-12-31T23:59:59+09:00",
          windows: [
            {
              windowType: "WEEKDAY",
              weekday: 3,
              windowDate: null,
              startsTime: "10:00",
              endsTime: "12:00",
              isException: false,
            },
          ],
          impactAcknowledged: false,
          acknowledgedNoticeVersion: "",
        },
      );
      expect(result.status).toBe(409);
      expect(result.body).toMatchObject({ code: "INVALID_TRANSITION" });
    });
  });

  test("조율 전체 취소 뒤 새 기간으로 복제한다", async ({ page }) => {
    await page.goto("/coordinations/801");
    await page.getByRole("button", { name: "조율 전체 취소" }).click();
    const dialog = page.getByRole("dialog", { name: "조율 전체 취소" });
    await dialog.getByLabel("취소 사유 (선택)").fill("고객 일정 변경");
    await capture(page, 41);
    await dialog.getByRole("button", { name: "전체 취소" }).click();
    await expect(page.getByText("취소", { exact: true }).first()).toBeVisible();
    await capture(page, 42);
    await page.getByRole("button", { name: "새 기간으로 복제" }).click();
    const clone = page.getByRole("dialog", { name: "새 기간으로 복제" });
    await clone.getByLabel("방문 가능 시작일").fill("2026-11-20");
    await clone.getByLabel("방문 가능 종료일").fill("2026-11-27");
    await capture(page, 43);
    await clone.getByRole("button", { name: "복제해서 새 조율 만들기" }).click();
    await expect(page.getByText("새 조율을 만들었습니다.")).toBeVisible();
    await expect(page.getByRole("link", { name: "새 조율 열기" })).toBeVisible();
    await capture(page, 44);
  });

  test("재조율 필요 상태에서 변경 신청을 내도 상태가 유지되고 영향 방문이 해소되면 확정 완료로 돌아간다", async ({
    page,
  }) => {
    const secondApprover = await confirmBothVisits(page);

    await test.step("확정 완료 조율을 재조율 필요로 전환하면 확정 방문이 모두 변경 필요가 된다", async () => {
      await page.getByRole("button", { name: "재조율 필요로 전환" }).click();
      const reschedule = page.getByRole("dialog", { name: "재조율 필요로 전환" });
      await reschedule.getByLabel("재조율이 필요한 이유").fill("고객 사정");
      await reschedule.getByRole("button", { name: "재조율 필요로 전환" }).click();
      await expect(page.getByText(/재조율 필요로 전환했습니다/)).toBeVisible();
      const detail = await detailOf(page);
      expect(detail.status).toBe("RESCHEDULE_REQUIRED");
      expect(detail.scheduleItems.map((item) => item.state)).toEqual([
        "RESCHEDULE_REQUIRED",
        "RESCHEDULE_REQUIRED",
      ]);
    });

    const changeBody = (start: string, end: string) => ({
      requestedStartAt: `2026-11-12T${start}:00+09:00`,
      requestedEndAt: `2026-11-12T${end}:00+09:00`,
      expectedDurationMinutes: 30,
    });

    await test.step("변경 신청을 내도 승인자가 재승인하기 전에는 상태와 기존 확정이 유지된다", async () => {
      const [firstItem] = (await detailOf(page)).scheduleItems;
      if (!firstItem) throw new Error("확정 방문이 없습니다.");
      const submitted = await callMockApi(
        page,
        "POST",
        `/api/visit-schedule-items/${firstItem.itemId}/change-requests`,
        changeBody("10:30", "11:00"),
      );
      expect(submitted.status).toBe(201);
      const detail = await detailOf(page);
      expect(detail.status).toBe("RESCHEDULE_REQUIRED");
      expect(detail.scheduleItems.map((item) => item.result)).toEqual(["SCHEDULED", "SCHEDULED"]);
      expect((await noticesOf(page)).map((notice) => notice.noticeType)).toContain(
        "REAPPROVAL_REQUESTED",
      );
    });

    await test.step("첫 방문의 변경이 재승인돼도 남은 영향 방문이 있으면 재조율 필요가 유지된다", async () => {
      await selectOnApproverLink(page, APPROVER_LINK, "이중개", "확정 일정");
      const detail = await detailOf(page);
      expect(detail.status).toBe("RESCHEDULE_REQUIRED");
      const byCandidate = (id: number) =>
        detail.scheduleItems.filter((item) => item.candidatePropertyId === id);
      expect(byCandidate(8011).map((item) => item.result)).toEqual(["CANCELLED", "SCHEDULED"]);
      expect(byCandidate(8011)[1]?.state).toBe("VALID");
      expect(byCandidate(8012)[0]?.state).toBe("RESCHEDULE_REQUIRED");
    });

    await test.step("마지막 영향 방문까지 재승인되면 확정 완료로 돌아간다", async () => {
      const second = (await detailOf(page)).scheduleItems.find(
        (item) => item.candidatePropertyId === 8012,
      );
      if (!second) throw new Error("정릉 상가 확정 방문이 없습니다.");
      const submitted = await callMockApi(
        page,
        "POST",
        `/api/visit-schedule-items/${second.itemId}/change-requests`,
        changeBody("11:00", "11:30"),
      );
      expect(submitted.status).toBe(201);
      await selectOnApproverLink(page, secondApprover, "이중개", "확정 일정");
      expect((await detailOf(page)).status).toBe("CONFIRMED");
      await clientNavigate(page, "/coordinations/801");
      await expect(page.getByText("확정 완료").first()).toBeVisible();
    });
  });

  test("희망 시작 시각이 지난 신청 대기 신청이 만료 배치로 기간 만료가 되고 그 신청을 고르면 409로 만료 처리된다", async ({
    page,
  }) => {
    await page.goto("/coordinations/801");
    await expect(page.getByText("조율 가능").first()).toBeVisible();
    await page.getByRole("button", { name: "일정 저장" }).click();
    await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();
    const submitted = await submitCalculatedRequest(page, 801, 8011);
    expect((await requestsOf(page))[0]).toMatchObject({ requestId: submitted, status: "PENDING" });
    // 같은 시간에 다른 고객의 조율 건도 신청해 둔다. 이 신청은 만료 배치가 닫는다.
    const otherCoordination = await createCoordinationWithTimes(page, {
      customerId: 302,
      propertyId: 501,
    });
    const otherCandidate = (await detailOf(page, otherCoordination)).candidateProperties[0];
    const swept = await submitCalculatedRequest(
      page,
      otherCoordination,
      otherCandidate?.candidatePropertyId ?? 0,
    );

    await test.step("승인자 화면에 신청이 보이는 동안 희망 시작 시각이 지나면 선택은 409로 거절되고 신청은 기간 만료가 된다", async () => {
      await clientNavigate(page, APPROVER_LINK);
      await page.getByRole("tab", { name: "신청 비교·선택" }).click();
      await expect(page.getByRole("button", { name: "이중개 신청 선택" })).toHaveCount(2);
      await fixMockClock(page, "2026-11-12T10:10:00+09:00");
      await page.getByRole("button", { name: "이중개 신청 선택" }).first().click();
      await page
        .getByRole("dialog", { name: "이 신청을 선택하시겠습니까" })
        .getByRole("button", { name: "선택하기" })
        .click();
      await expect(
        page.getByText(/이미 처리되었거나 희망 시작 시각이 지난 신청입니다/),
      ).toBeVisible();
    });

    await test.step("만료 배치는 희망 시작 시각이 지난 다른 신청 대기 신청을 기간 만료로 닫는다", async () => {
      // 신청 현황을 조회하면 만료 배치가 먼저 돌아 시각이 지난 신청을 닫는다.
      expect((await requestsOf(page, otherCoordination))[0]).toMatchObject({
        requestId: swept,
        status: "EXPIRED",
        statusReason: "START_PASSED",
      });
      expect((await requestsOf(page))[0]).toMatchObject({
        requestId: submitted,
        status: "EXPIRED",
        statusReason: "START_PASSED",
      });
      const stale = await selectByApi(page, swept, 1, [swept]);
      expect(stale.status).toBe(409);
      expect(stale.body).toMatchObject({ code: "VISIT_REQUEST_INVALID_STATE" });
    });

    await test.step("신청 현황은 기간 만료로 표시한다", async () => {
      await expireQueryCache(page);
      await clientNavigate(page, "/coordinations/801/requests");
      await expect(page.getByText("기간 만료").first()).toBeVisible();
      await capture(page, 45);
    });
  });

  test("확정 방문 취소가 신청 취소, 빈자리 재개방 알림, 취소 사유 코드, 조율 상태 재계산을 함께 처리한다", async ({
    page,
  }) => {
    const secondApprover = await submitBothRequests(page);
    // 다른 고객의 조율 건이 같은 매물의 같은 시간에 신청해 두고, 첫 신청이 확정되면 시간 마감된다.
    const otherCoordination = await createCoordinationWithTimes(page, {
      customerId: 302,
      propertyId: 501,
    });
    const otherCandidate = (await detailOf(page, otherCoordination)).candidateProperties[0];
    const neighbor = await submitCalculatedRequest(
      page,
      otherCoordination,
      otherCandidate?.candidatePropertyId ?? 0,
    );
    await selectOnApproverLink(page, APPROVER_LINK, "이중개");
    await selectOnApproverLink(page, secondApprover, "이중개");
    expect((await requestsOf(page, otherCoordination))[0]).toMatchObject({
      requestId: neighbor,
      status: "TIME_CLOSED",
    });
    await clientNavigate(page, "/coordinations/801");
    await expect(page.getByText("확정 완료").first()).toBeVisible();

    async function cancelFirstVisit(reasonLabel: string) {
      await page.getByRole("button", { name: "결과 기록" }).first().click();
      const dialog = page.getByRole("dialog", { name: /결과 기록$/ });
      await dialog.getByLabel("취소 사유").selectOption({ label: reasonLabel });
      await dialog.getByRole("button", { name: "결과 저장" }).click();
      await expect(dialog).toBeHidden();
    }

    await test.step("첫 확정 방문을 승인자 사유로 취소하면 연결된 확정 신청이 취소 사유 코드와 함께 취소된다", async () => {
      await cancelFirstVisit("승인자 사유");
      const requests = await requestsOf(page, 801);
      expect(requests.find((item) => item.candidatePropertyId === 8011)).toMatchObject({
        status: "CANCELLED",
        statusReason: "APPROVER_REASON",
      });
      expect(requests.find((item) => item.candidatePropertyId === 8012)?.status).toBe("CONFIRMED");
    });

    await test.step("빈 시간 때문에 시간 마감됐던 신청에는 빈자리 재개방 알림이 가고 되살아나지는 않는다", async () => {
      expect(await noticesOf(page)).toContainEqual(
        expect.objectContaining({ requestId: neighbor, noticeType: "SLOT_REOPENED" }),
      );
      expect((await requestsOf(page, otherCoordination))[0]).toMatchObject({
        status: "TIME_CLOSED",
      });
    });

    await test.step("남은 예정 방문이 있으면 조율은 확정 완료로 남고 모두 취소되면 미방문 종료가 된다", async () => {
      expect((await detailOf(page)).status).toBe("CONFIRMED");
      await cancelFirstVisit("기타");
      const detail = await detailOf(page);
      expect(detail.status).toBe("VISIT_INCOMPLETE");
      expect(detail.scheduleItems.map((item) => item.result)).toEqual(["CANCELLED", "CANCELLED"]);
      await expect(page.getByText("미방문 종료").first()).toBeVisible();
      await capture(page, 46);
    });
  });
});
async function capture(page: import("@playwright/test").Page, index: number) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(360);
  await page.screenshot({
    path:
      "visit-evidence/" + String(index).padStart(2, "0") + "-" + test.info().project.name + ".png",
    fullPage: !(await page.getByRole("dialog").first().isVisible()),
    maskColor: "#e1e6f2",
    animations: "disabled",
    caret: "hide",
    mask: [
      page.locator(
        'input[autocomplete="one-time-code"],input[inputmode="numeric"],input[type="tel"],input[type="email"],input[type="password"],input[readonly],textarea[readonly]',
      ),
    ],
  });
}

test("승인자 링크를 발급하면 승인자 전용 안내와 주소가 나오고 고객 링크와 섞이지 않는다", async ({
  page,
}) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");

  await page.goto("/coordinations/801");
  await expect(page.getByRole("button", { name: "박점유 승인자 링크 발급" })).toBeVisible();
  await capture(page, 31);

  await page.getByRole("button", { name: "박점유 승인자 링크 발급" }).click();
  const dialog = page.getByRole("dialog", { name: "승인자 링크 · 박점유" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/고객 링크가 아닙니다/)).toBeVisible();
  const url = await dialog.getByLabel("발급된 링크").inputValue();
  expect(url).toContain("/approver/");
  expect(url).not.toContain("/visit-responses/");
  await capture(page, 32);
});
