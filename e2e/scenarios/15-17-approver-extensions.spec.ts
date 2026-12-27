import { expect, test } from "@playwright/test";
import { useMockOfficeRole } from "../support/app";
import { callMockApi, clientNavigate, fixMockClock } from "../support/scenario";
import {
  APPROVER_LINK,
  APPROVER_TOKEN,
  NOTICE_VERSION,
  actAsOffice,
  createAccountFromLink,
  createCoordinationWithTimes,
  detailOf,
  detailSlot,
  enableApproverPhoneAccount,
  grantOffice,
  noticesOf,
  registerApprovalWithPhone,
  requestsOf,
  selectByApi,
  selectOnApproverLink,
  submitCalculatedRequest,
} from "../support/visit-flow";

const CO_APPROVER_LINK = "/approver/approver-token-coapprover-0001";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
});

// 개발플로우 4장 시나리오 15: 다른 사무소 신청 허용 → 허용받은 사무소의 신청 → 공존과 선택 → 허용 회수
test.describe("시나리오 15 다른 사무소 신청 허용", () => {
  test("매물을 가진 사무소가 다른 사무소에 신청을 허용하고 회수한다", async ({ page }) => {
    await test.step("국민대 앞 아파트 대표 승인자 출입승인의 신청 허용 화면으로 간다", async () => {
      await page.goto("/properties/501/access-approvals");
      await page.getByRole("link", { name: "신청 허용" }).first().click();
      await expect(page.getByRole("heading", { name: "신청 허용 관리" })).toBeVisible();
      await expect(page.getByText("허용한 사무소가 없습니다.")).toBeVisible();
    });

    await test.step("사무소를 검색해 신청 허용을 추가한다", async () => {
      await page.getByRole("button", { name: "허용 추가" }).click();
      const dialog = page.getByRole("dialog", { name: "신청 허용 추가" });
      await dialog.getByLabel("사무소명").fill("땡땡");
      await dialog
        .getByRole("listbox", { name: "사무소 후보" })
        .getByRole("option", { name: /땡땡사무소/ })
        .filter({ hasText: "성북구" })
        .click();
      await dialog.getByRole("button", { name: "허용 추가" }).click();
      await expect(page.getByText("신청 허용을 추가했습니다.")).toBeVisible();
      await expect(page.getByText("사무소 5").first()).toBeVisible();
      await expect(page.getByText("적용 중").first()).toBeVisible();
      await capture(page, 47);
    });

    await test.step("허용을 회수하면 신청 대기 신청은 기간 만료로 종결되고 확정 방문은 유지된다고 안내한다", async () => {
      await page.getByRole("button", { name: "사무소 5 허용 회수" }).click();
      const dialog = page.getByRole("dialog", { name: "신청 허용 회수" });
      await dialog.getByLabel("회수 사유").fill("계약 종료");
      await dialog.getByRole("button", { name: "회수", exact: true }).click();
      await expect(page.getByText(/허용을 회수했습니다/)).toBeVisible();
      await expect(page.getByText(/기간 만료로 종결/)).toBeVisible();
      await capture(page, 48);
      await expect(page.getByRole("listitem").filter({ hasText: "사무소 5" })).toContainText(
        "회수 사유 계약 종료",
      );
    });
  });

  test("허용이 없는 다른 사무소 매물을 후보로 담으면 422 CANDIDATE_NOT_ALLOWED를 받는다", async ({
    page,
  }) => {
    await page.goto("/coordinations/801");
    await expect(page.getByText("조율 가능").first()).toBeVisible();
    const result = await callMockApi(
      page,
      "POST",
      "/api/visit-coordinations/801/candidate-properties",
      { propertyId: 999 },
    );
    expect(result.status).toBe(422);
    expect(result.body).toMatchObject({ code: "CANDIDATE_NOT_ALLOWED" });
  });

  test("승인자가 두 사무소의 겹치는 신청 중 허용받은 사무소의 신청을 선택한다", async ({
    page,
  }) => {
    await page.goto(APPROVER_LINK);
    await page.getByRole("tab", { name: "신청 비교·선택" }).click();
    await expect(page.getByText("사이로공인중개사 · 김중개")).toBeVisible();
    await expect(page.getByText("정릉부동산 · 박중개")).toBeVisible();
    await page.getByRole("button", { name: "박중개 신청 선택" }).click();
    await page
      .getByRole("dialog", { name: "이 신청을 선택하시겠습니까" })
      .getByRole("button", { name: "선택하기" })
      .click();
    await expect(
      page.getByText(/시간이 겹치는 다른 신청 1건은 ‘마감된 신청’으로 표시됩니다/),
    ).toBeVisible();
  });

  test("매물을 가진 사무소의 다른 사무소 신청 현황은 고객·인원·요청사항을 보여주지 않는다", async ({
    page,
  }) => {
    await page.goto("/properties/501");
    await page.getByRole("link", { name: "다른 사무소 신청" }).click();
    await expect(page.getByRole("heading", { name: "다른 사무소 신청 현황" })).toBeVisible();
    await expect(
      page.getByText(/고객 이름, 연락처, 인원, 요청사항은 보이지 않습니다/),
    ).toBeVisible();
    await expect(page.getByRole("tab", { name: "신청" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "확정 방문" })).toBeVisible();
    await capture(page, 49);
  });

  test("허용받은 사무소가 허용받은 매물을 자기 조율 건 후보로 담고 신청한다", async ({ page }) => {
    await page.goto("/properties/501/access-approvals");
    await expect(page.getByText("박점유").first()).toBeVisible();

    await test.step("매물을 가진 사무소가 땡땡사무소에 신청을 허용한다", async () => {
      await grantOffice(page, 5);
      await actAsOffice(page, 5);
    });

    await test.step("허용받은 사무소의 허용받은 매물 목록에 그 매물이 나타난다", async () => {
      await clientNavigate(page, "/granted-properties");
      await expect(page.getByText("국민대 앞 아파트").first()).toBeVisible();
      await expect(page.getByText(/사이로 공인중개사사무소/).first()).toBeVisible();
      await expect(
        page.getByRole("button", { name: "국민대 앞 아파트 후보로 담기" }),
      ).toBeVisible();
    });

    let coordinationId = 0;
    await test.step("허용받은 매물을 자기 조율 건 후보로 담으면 매물을 가진 사무소 표시가 붙는다", async () => {
      coordinationId = await createCoordinationWithTimes(page, {
        customerId: 301,
        propertyId: 501,
      });
      const detail = await detailOf(page, coordinationId);
      expect(detail.candidateProperties[0]).toMatchObject({
        propertyId: 501,
        crossOffice: true,
        grantState: "ACTIVE",
      });
      await clientNavigate(page, `/coordinations/${coordinationId}`);
      await expect(page.getByText("사이로 공인중개사사무소의 매물").first()).toBeVisible();
    });

    await test.step("허용받은 사무소는 계산된 구간으로 신청하고 승인자가 허용받은 사무소의 신청으로 보고 선택한다", async () => {
      const candidate = (await detailOf(page, coordinationId)).candidateProperties[0];
      const requestId = await submitCalculatedRequest(
        page,
        coordinationId,
        candidate?.candidatePropertyId ?? 0,
      );
      const [row] = await requestsOf(page, coordinationId);
      expect(row).toMatchObject({ requestId, crossOffice: true, status: "PENDING" });
      expect(row?.accessGrantId).not.toBeNull();
      await clientNavigate(page, APPROVER_LINK);
      await page.getByRole("tab", { name: "신청 비교·선택" }).click();
      const own = page.getByRole("listitem").filter({ hasText: "땡땡사무소 · 최중개" });
      await expect(own).toHaveCount(1);
      await expect(own.getByText("허용받은 사무소의 신청")).toBeVisible();
      await selectOnApproverLink(page, APPROVER_LINK, "최중개");
      expect((await detailOf(page, coordinationId)).status).toBe("CONFIRMED");
      expect((await requestsOf(page, coordinationId))[0]?.status).toBe("CONFIRMED");
    });
  });

  test("허용 회수 뒤 허용 근거 신청이 GRANT_REVOKED 알림과 함께 기간 만료되고 다시 신청하면 403 APPLY_GRANT_INACTIVE가 된다", async ({
    page,
  }) => {
    await page.goto("/properties/501/access-approvals");
    await expect(page.getByText("박점유").first()).toBeVisible();
    const grantId = await grantOffice(page, 5);
    await actAsOffice(page, 5);
    const coordinationId = await createCoordinationWithTimes(page, {
      customerId: 301,
      propertyId: 501,
    });
    const candidateId = (await detailOf(page, coordinationId)).candidateProperties[0]
      ?.candidatePropertyId;
    if (candidateId === undefined) throw new Error("후보 매물이 없습니다.");
    const requestId = await submitCalculatedRequest(page, coordinationId, candidateId);

    await test.step("매물을 가진 사무소가 허용을 회수한다", async () => {
      await actAsOffice(page, 12);
      const revoked = await callMockApi(
        page,
        "POST",
        `/api/properties/501/access-approvals/7001/apply-grants/${grantId}/revoke`,
        { reason: "계약 종료" },
      );
      expect(revoked.status).toBe(200);
      expect(revoked.body).toMatchObject({ closedRequestIds: [requestId] });
    });

    await test.step("허용 근거 신청은 GRANT_REVOKED 알림과 함께 기간 만료로 종결되고 조율은 신청 대기가 아니다", async () => {
      await actAsOffice(page, 5);
      expect((await requestsOf(page, coordinationId))[0]).toMatchObject({
        requestId,
        status: "EXPIRED",
        statusReason: "GRANT_REVOKED",
      });
      expect(await noticesOf(page)).toContainEqual(
        expect.objectContaining({ requestId, noticeType: "GRANT_REVOKED" }),
      );
      const detail = await detailOf(page, coordinationId);
      expect(detail.status).toBe("FINAL_CONFIRMATION_REQUIRED");
      expect(detail.candidateProperties[0]).toMatchObject({ grantState: "REVOKED" });
    });

    await test.step("다시 신청하면 403 APPLY_GRANT_INACTIVE로 거절되고 화면은 허용이 끝났다고 안내한다", async () => {
      const slot = detailSlot(await detailOf(page, coordinationId));
      const again = await callMockApi(
        page,
        "POST",
        `/api/visit-coordinations/${coordinationId}/visit-requests`,
        {
          candidatePropertyId: candidateId,
          requestedStartAt: slot.startsAt,
          requestedEndAt: slot.endsAt,
          expectedDurationMinutes: 30,
        },
      );
      expect(again.status).toBe(403);
      expect(again.body).toMatchObject({ code: "APPLY_GRANT_INACTIVE" });
      await clientNavigate(page, `/coordinations/${coordinationId}`);
      await expect(page.getByText(/허용이 회수되었거나 만료되어 신청할 수 없습니다/)).toBeVisible();
    });
  });

  // 두 사무소가 같은 매물에 동시에 확정을 시도해도 한 건만 확정되는 규칙은 백엔드 VisitConcurrencyIntegrationTest(Sairo-BE #526)가 검증한다.
});

// 개발플로우 4장 시나리오 16: 승인자 번호 인증 계정 → 연결 제안 → 일괄 적용 → 공동 승인자 403 → 해지
test.describe("시나리오 16 승인자 계정", () => {
  test.beforeEach(async ({ page }) => {
    await enableApproverPhoneAccount(page);
  });

  test("승인자 링크에서 번호 인증으로 계정을 만들고 다시 인증해 해지한다", async ({ page }) => {
    await test.step("승인자 링크에서 번호 인증 계정 만들기로 계정을 만든다", async () => {
      await page.goto(APPROVER_LINK);
      await expect(page.getByRole("heading", { name: "방문 조건과 신청" })).toBeVisible();
      await page.getByRole("link", { name: "번호 인증 계정 만들기·로그인" }).click();
      await expect(page.getByRole("heading", { name: "번호 인증으로 계정 만들기" })).toBeVisible();
      await page.getByLabel("휴대폰 번호").fill("010-1234-5678");
      await page.getByRole("button", { name: "인증번호 받기" }).click();
      await page.getByLabel("인증번호 6자리").fill("123456");
      await page.getByRole("button", { name: "인증하고 계정 만들기" }).click();
      await expect(page.getByRole("heading", { name: "내 매물 모아보기" })).toBeVisible();
      await expect(page.getByText(/010-\*\*\*\*-5678 계정/)).toBeVisible();
    });

    await test.step("계정을 해지하려면 번호로 다시 인증해야 하고 해지 뒤 로그인 화면으로 돌아간다", async () => {
      await page.getByLabel("위 내용을 확인했고 계정을 해지합니다").check({ force: true });
      await page.getByRole("button", { name: "계정 해지" }).click();
      await expect(page.getByText(/10분 안에 번호 인증으로 다시 확인해야 합니다/)).toBeVisible();
      await page.getByLabel("휴대폰 번호").fill("010-1234-5678");
      await page.getByRole("button", { name: "인증번호 받기" }).click();
      await page.getByLabel("인증번호 6자리").fill("123456");
      await page.getByRole("button", { name: "다시 인증하고 해지" }).click();
      await expect(page).toHaveURL(/\/approver\/account\/login/);
      await expect(page.getByRole("heading", { name: "번호 인증 로그인" })).toBeVisible();
    });

    await test.step("계정을 해지해도 승인자 링크 접근은 유지된다", async () => {
      await clientNavigate(page, APPROVER_LINK);
      await expect(page.getByRole("heading", { name: "방문 조건과 신청" })).toBeVisible();
    });
  });

  test("공동 승인자 링크는 읽기 전용이고 조건 입력과 신청 선택이 403 APPROVER_READ_ONLY로 막힌다", async ({
    page,
  }) => {
    await page.goto(CO_APPROVER_LINK);
    await expect(page.getByText(/공동 승인자는 조건을 입력할 수 없고/)).toBeVisible();
    await expect(page.getByRole("button", { name: "조건 저장" })).toHaveCount(0);
    await page.getByRole("tab", { name: "신청 비교·선택" }).click();
    await expect(page.getByText(/이 링크는 읽기 전용입니다/)).toBeVisible();
    const select = await callMockApi(
      page,
      "POST",
      "/api/public/approver-property-links/access/visit-requests/9001/select",
      {
        token: "approver-token-coapprover-0001",
        payload: { comparedRequestIds: [9001], acknowledgedNoticeVersion: "2026-11" },
      },
    );
    expect(select.status).toBe(403);
    expect(select.body).toMatchObject({ code: "APPROVER_READ_ONLY" });
  });

  test("같은 번호로 등록된 다른 출입승인이 연결 제안으로 나오고 수락한 것만 연결된다", async ({
    page,
  }) => {
    await page.goto("/properties/502/access-approvals");
    await expect(page.getByText("등록된 출입승인이 없습니다.")).toBeVisible();
    // 제안은 출입승인을 늦게 등록한 순서로 나열되므로 수락할 신규 상가가 첫째, 거절할 정릉 상가가 둘째다.
    const declined = await registerApprovalWithPhone(page, { propertyId: 502 });
    const accepted = await registerApprovalWithPhone(page, { propertyName: "신규 상가" });
    // 다른 번호의 출입승인은 제안에 오르지 않는다.
    const other = await callMockApi(page, "POST", "/api/properties/501/access-approvals", {
      approverType: "OWNER",
      approverName: "다른사람",
      approverPhone: "010-9999-0000",
      validFrom: "2026-11-01T09:00:00+09:00",
      validUntil: "2026-12-31T18:00:00+09:00",
      source: "DIRECT",
      approvalRole: "CO_APPROVER",
    });
    expect(other.status).toBe(201);

    await createAccountFromLink(page);

    await test.step("같은 번호의 출입승인 두 건만 연결 제안으로 나온다", async () => {
      const proposals = page.getByRole("region", { name: "연결 제안" });
      await expect(proposals.getByRole("listitem")).toHaveCount(2);
      const listed = await callMockApi(page, "GET", "/api/approver-portal/approvals");
      const items = (listed.body as { items: Array<{ approvalId: number; linkState: string }> })
        .items;
      expect(
        items
          .filter((item) => item.linkState === "PENDING_CONFIRM")
          .map((item) => item.approvalId)
          .sort(),
      ).toEqual([accepted, declined].sort());
      expect(items.find((item) => item.approvalId === 7001)?.linkState).toBe("LINKED");
    });

    await test.step("수락한 출입승인만 연결되고 거절한 출입승인은 연결되지 않는다", async () => {
      const proposals = page.getByRole("region", { name: "연결 제안" });
      await proposals
        .getByRole("button", { name: /연결 거절/ })
        .last()
        .click();
      await expect(proposals.getByRole("listitem")).toHaveCount(1);
      await proposals.getByRole("button", { name: /연결 수락/ }).click();
      await expect(page.getByRole("heading", { name: "연결된 매물 2개" })).toBeVisible();
      const listed = await callMockApi(page, "GET", "/api/approver-portal/approvals");
      const items = (listed.body as { items: Array<{ approvalId: number; linkState: string }> })
        .items;
      expect(items.map((item) => item.approvalId).sort()).toEqual([7001, accepted].sort());
      expect(items.every((item) => item.linkState === "LINKED")).toBe(true);
    });
  });

  test("내 매물 모아보기에서 여러 매물을 골라 조건을 일괄 적용하고 영향 확인이 필요한 출입승인은 적용되지 않는다", async ({
    page,
  }) => {
    // 7001은 11월 12일 목요일 오전 방문이 확정되어 있고, 정릉 상가의 출입승인에는 확정 방문이 없다.
    await page.goto("/coordinations/801");
    await expect(page.getByText("조율 가능").first()).toBeVisible();
    await page.getByRole("button", { name: "일정 저장" }).click();
    await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();
    const requestId = await submitCalculatedRequest(page, 801, 8011);
    expect((await selectByApi(page, requestId, 1, [requestId])).status).toBe(200);
    const second = await registerApprovalWithPhone(page, { propertyId: 502 });

    await createAccountFromLink(page);
    await page
      .getByRole("region", { name: "연결 제안" })
      .getByRole("button", { name: /연결 수락/ })
      .click();
    await expect(page.getByRole("heading", { name: "연결된 매물 2개" })).toBeVisible();

    await test.step("연결된 두 매물을 골라 일괄 적용 화면으로 간다", async () => {
      await page.getByLabel("국민대 앞 아파트 일괄 적용 선택").check({ force: true });
      await page.getByLabel("정릉 상가 일괄 적용 선택").check({ force: true });
      await expect(page.getByRole("link", { name: "선택한 2개에 조건 일괄 적용" })).toBeVisible();
    });

    // 수요일 오전만 가능한 조건으로 바꾸면 목요일 확정 방문이 있는 7001만 영향을 받는다.
    const condition = {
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
    };

    await test.step("미리보기는 확정 방문과 어긋나는 출입승인만 영향이 있다고 알려준다", async () => {
      const preview = await callMockApi(
        page,
        "POST",
        "/api/approver-portal/condition-bulk/preview",
        {
          approvalIds: [7001, second],
          condition,
        },
      );
      expect(preview.status).toBe(200);
      const items = (
        preview.body as {
          items: Array<{ approvalId: number; eligible: boolean; hasImpact: boolean }>;
        }
      ).items;
      expect(items.find((item) => item.approvalId === 7001)).toMatchObject({
        eligible: true,
        hasImpact: true,
      });
      expect(items.find((item) => item.approvalId === second)).toMatchObject({
        eligible: true,
        hasImpact: false,
      });
    });

    await test.step("영향을 확인하지 않으면 영향 있는 출입승인은 적용되지 않고 나머지만 적용된다", async () => {
      const applied = await callMockApi(page, "POST", "/api/approver-portal/condition-bulk", {
        approvalIds: [7001, second],
        condition,
        acknowledgedNoticeVersion: NOTICE_VERSION,
      });
      expect(applied.status).toBe(200);
      expect(applied.body).toMatchObject({
        requestedCount: 2,
        appliedCount: 1,
        needsImpactAckCount: 1,
      });
      const results = (applied.body as { items: Array<{ approvalId: number; result: string }> })
        .items;
      expect(results.find((item) => item.approvalId === 7001)?.result).toBe("NEEDS_IMPACT_ACK");
      expect(results.find((item) => item.approvalId === second)?.result).toBe("APPLIED");
      const conditions = await callMockApi(
        page,
        "GET",
        `/api/properties/501/access-approvals/7001/approver-conditions`,
      );
      expect((conditions.body as { items: unknown[] }).items).toHaveLength(1);
    });

    await test.step("영향을 확인하고 다시 적용하면 7001에도 새 버전이 적용된다", async () => {
      const applied = await callMockApi(page, "POST", "/api/approver-portal/condition-bulk", {
        approvalIds: [7001],
        condition,
        impactAcknowledgedApprovalIds: [7001],
        acknowledgedNoticeVersion: NOTICE_VERSION,
      });
      expect(applied.body).toMatchObject({ appliedCount: 1, needsImpactAckCount: 0 });
      expect((applied.body as { items: Array<{ versionNo: number }> }).items[0]?.versionNo).toBe(2);
    });

    await test.step("일괄 적용 한도를 넘기면 422로 막힌다", async () => {
      const tooMany = await callMockApi(page, "POST", "/api/approver-portal/condition-bulk", {
        approvalIds: Array.from({ length: 21 }, (_, index) => 7000 + index),
        condition,
        acknowledgedNoticeVersion: NOTICE_VERSION,
      });
      expect(tooMany.status).toBe(422);
      expect(tooMany.body).toMatchObject({ code: "BULK_LIMIT_EXCEEDED" });
    });
  });
});

// 개발플로우 4장 시나리오 17: 날짜별 필수 조건
test.describe("시나리오 17 날짜별 조건", () => {
  test("특정 날짜의 하루 최대 횟수를 따로 정하고 다른 날짜는 제한 없음으로 저장한다", async ({
    page,
  }) => {
    await page.goto(APPROVER_LINK);
    await expect(page.getByLabel("하루 최대 방문 횟수", { exact: true })).toHaveValue("3");
    await page.getByRole("button", { name: "날짜별 조건 추가" }).click();
    await page.getByRole("button", { name: "날짜별 조건 추가" }).click();
    await page.getByLabel("날짜별 조건 1 날짜").fill("2026-11-18");
    await page
      .getByLabel("하루 최대 방문 횟수 (날짜별 조건 1)", { exact: true })
      .selectOption({ label: "값 지정" });
    await page.getByLabel("하루 최대 방문 횟수 값 (날짜별 조건 1)").fill("1");
    await page.getByLabel("날짜별 조건 2 날짜").fill("2026-11-25");
    await page
      .getByLabel("하루 최대 방문 횟수 (날짜별 조건 2)", { exact: true })
      .selectOption({ label: "그 날짜는 제한 없음" });
    await page.getByRole("button", { name: "조건 저장" }).click();
    await expect(page.getByText("조건 2번 버전으로 저장했습니다.")).toBeVisible();
    await capture(page, 50);

    await page.getByRole("tab", { name: "신청 비교·선택" }).click();
    await page.getByRole("tab", { name: "조건 등록" }).click();
    await expect(page.getByLabel("날짜별 조건 1 날짜")).toHaveValue("2026-11-18");
    await expect(page.getByLabel("하루 최대 방문 횟수 값 (날짜별 조건 1)")).toHaveValue("1");
    await expect(page.getByLabel("날짜별 조건 2 날짜")).toHaveValue("2026-11-25");
  });

  test("날짜별 유효 값이 신청 가능 구간, 신청 제출 검증, 선택 재검증, 최소 간격과 사전 신청 시간 판정에 쓰인다", async ({
    page,
  }) => {
    const DAY = "2026-11-12";
    const value = (amount: number) => ({ kind: "VALUE", value: amount });
    const unlimited = { kind: "UNLIMITED", value: null };
    const putCondition = async (
      base: Record<string, number | null>,
      rule: Record<string, unknown> | null,
    ) => {
      const saved = await callMockApi(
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
                weekday: 4,
                windowDate: null,
                startsTime: "10:00",
                endsTime: "12:00",
                isException: false,
              },
            ],
            dateRules: rule ? [{ ruleDate: DAY, ...rule }] : [],
            impactAcknowledged: true,
            acknowledgedNoticeVersion: NOTICE_VERSION,
            ...base,
          },
        },
      );
      expect(saved.status).toBe(200);
    };
    const submit = (
      coordinationId: number,
      candidatePropertyId: number,
      start: string,
      end: string,
    ) =>
      callMockApi(page, "POST", `/api/visit-coordinations/${coordinationId}/visit-requests`, {
        candidatePropertyId,
        requestedStartAt: `${DAY}T${start}:00+09:00`,
        requestedEndAt: `${DAY}T${end}:00+09:00`,
        expectedDurationMinutes: 30,
      });
    const violated = (result: { body: unknown }) =>
      (result.body as { violatedRules?: string[] }).violatedRules ?? [];

    await page.goto("/coordinations/801");
    await expect(page.getByText("조율 가능").first()).toBeVisible();

    await test.step("그날만 1회 허용 시간이 20분이면 30분 방문의 신청 가능 구간이 사라지고 제한 없음이면 되살아난다", async () => {
      await putCondition({ singleVisitMaxMinutes: 20 }, { singleVisitMaxMinutes: unlimited });
      await page.getByRole("button", { name: "일정 저장" }).click();
      await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();
      await expect
        .poll(async () => (await detailOf(page)).candidateProperties[0]?.applicableSlots.length)
        .toBe(1);

      await putCondition({ singleVisitMaxMinutes: null }, { singleVisitMaxMinutes: value(20) });
      await page.getByRole("button", { name: "일정 저장" }).click();
      await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();
      // 앞선 저장의 안내 문구가 남아 있으므로 저장 결과는 API로 기다린다.
      await expect
        .poll(async () => (await detailOf(page)).candidateProperties[0]?.applicableSlots.length)
        .toBe(0);
      await expect(page.getByText(/신청 가능 구간 0개/).first()).toBeVisible();
      const refused = await submit(801, 8011, "10:00", "10:30");
      expect(refused.status).toBe(422);
      expect(violated(refused)).toContain("SINGLE_VISIT_MAX");

      await putCondition({ singleVisitMaxMinutes: 20 }, { singleVisitMaxMinutes: unlimited });
      await page.getByRole("button", { name: "일정 저장" }).click();
      await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();
      await expect
        .poll(async () => (await detailOf(page)).candidateProperties[0]?.applicableSlots.length)
        .toBe(1);
    });

    await test.step("그날만 사전 신청 시간이 3일이면 이틀 뒤 방문 신청이 거절되고 제한 없음이면 접수된다", async () => {
      await putCondition({ minLeadMinutes: 60 }, { minLeadMinutes: value(4320) });
      const refused = await submit(801, 8011, "10:00", "10:30");
      expect(refused.status).toBe(422);
      expect(violated(refused)).toEqual(["MIN_LEAD"]);
      await putCondition({ minLeadMinutes: 4320 }, { minLeadMinutes: unlimited });
      const accepted = await submit(801, 8011, "10:00", "10:30");
      expect(accepted.status).toBe(201);
    });

    await test.step("접수된 신청은 선택 순간 날짜별 조건이 바뀌어 있으면 재검증에 실패한다", async () => {
      await putCondition({}, { singleVisitMaxMinutes: value(20) });
      const [pending] = await requestsOf(page);
      if (!pending) throw new Error("신청이 없습니다.");
      const selected = await selectByApi(page, pending.requestId, 1, [pending.requestId]);
      expect(selected.body).toMatchObject({
        requestStatus: "REVALIDATION_FAILED",
        revalidation: { failureCode: "CONDITION_CHANGED" },
      });
      expect(
        (selected.body as { revalidation: { failureDetail: string } }).revalidation.failureDetail,
      ).toContain("SINGLE_VISIT_MAX");
      expect((await requestsOf(page))[0]).toMatchObject({ status: "REVALIDATION_FAILED" });
    });

    await test.step("그날 확정 방문이 있으면 날짜별 하루 최대 횟수와 최소 간격이 다음 신청에 적용된다", async () => {
      await putCondition({ maxVisitsPerDay: 3, minGapMinutes: 30 }, null);
      const confirmedRequest = (await submit(801, 8011, "10:00", "10:30")).body as {
        requestId: number;
      };
      expect(
        (await selectByApi(page, confirmedRequest.requestId, 1, [confirmedRequest.requestId]))
          .status,
      ).toBe(200);
      const other = await createCoordinationWithTimes(page, {
        customerId: 302,
        propertyId: 501,
        times: { startsAt: `${DAY}T11:30:00+09:00`, endsAt: `${DAY}T14:00:00+09:00` },
      });
      const candidate =
        (await detailOf(page, other)).candidateProperties[0]?.candidatePropertyId ?? 0;

      await putCondition({ maxVisitsPerDay: 3, minGapMinutes: 30 }, { maxVisitsPerDay: value(1) });
      const tooMany = await submit(other, candidate, "11:30", "12:00");
      expect(tooMany.status).toBe(422);
      expect(violated(tooMany)).toEqual(["MAX_VISITS_PER_DAY"]);

      await putCondition(
        { maxVisitsPerDay: 3, minGapMinutes: 30 },
        { maxVisitsPerDay: unlimited, minGapMinutes: value(90) },
      );
      const tooClose = await submit(other, candidate, "11:30", "12:00");
      expect(tooClose.status).toBe(422);
      expect(violated(tooClose)).toEqual(["MIN_GAP"]);

      await putCondition({ maxVisitsPerDay: 3, minGapMinutes: 90 }, { minGapMinutes: value(30) });
      expect((await submit(other, candidate, "11:30", "12:00")).status).toBe(201);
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
