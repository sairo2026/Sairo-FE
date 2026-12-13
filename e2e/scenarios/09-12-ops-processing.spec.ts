import { expect, test, type Page } from "@playwright/test";
import { useMockOfficeRole } from "../support/app";
import { callMockApi, clientNavigate, fixMockClock } from "../support/scenario";

test.beforeEach(async ({ page }) => {
  await fixMockClock(page);
});

async function passStepUp(page: Page) {
  const dialog = page.getByRole("dialog", { name: "운영자 재인증" });
  await dialog.getByLabel("확인 코드").fill("123456");
  await dialog.getByRole("button", { name: "확인", exact: true }).click();
}

// 개발플로우 4장 시나리오 9: PG 거래자료 대사 → 다섯 분류 → 근거를 남겨 차이 해결
test.describe("시나리오 9 PG 거래 대사", () => {
  test("전일 대사 결과를 분류별로 보고 금액 불일치 항목을 근거와 함께 해결한다", async ({
    page,
  }) => {
    await page.goto("/ops/billing/reconciliation");

    await test.step("일치·금액 불일치·PG에만 존재·내부에만 존재·확인 중 건수가 나온다", async () => {
      const counts = page.getByRole("list", { name: "현재 페이지 대사 결과 건수" });
      for (const text of [
        "일치 1건",
        "금액 불일치 2건",
        "PG에만 존재 1건",
        "내부에만 존재 1건",
        "확인 중 1건",
      ]) {
        await expect(counts).toContainText(text);
      }
    });

    await test.step("금액 불일치이면서 미해결인 항목만 걸러 본다", async () => {
      await page.getByLabel("대사 결과", { exact: true }).selectOption("AMOUNT_MISMATCH");
      await page.getByLabel("미해결 차이만").check({ force: true });
      await page.getByRole("button", { name: "조회" }).click();
      await expect(page.getByRole("button", { name: "항목 2 해결 기록" })).toBeVisible();
    });

    await test.step("차이 원인과 해결 근거를 남기면 항목이 해결된다", async () => {
      await page.getByRole("button", { name: "항목 2 해결 기록" }).click();
      const dialog = page.getByRole("dialog", { name: "대사 차이 해결 2" });
      await dialog.getByLabel("차이 원인").fill("PG 수수료 차감 반영 차이");
      await dialog.getByLabel("해결 근거").fill("PG 정산서와 대조 완료");
      await dialog.getByRole("button", { name: "해결 기록" }).click();
      await expect(page.getByText("대사 항목 2의 해결 내용을 기록했습니다.")).toBeVisible();
      await expect(page.getByRole("button", { name: "항목 2 해결 기록" })).toHaveCount(0);
      await page.getByLabel("미해결 차이만").uncheck({ force: true });
      await page.getByRole("button", { name: "조회" }).click();
      const resolved = page.getByRole("row").filter({ hasText: "PG 정산서와 대조 완료" });
      await expect(resolved.getByText("금액 불일치", { exact: true })).toBeVisible();
    });
  });

  test("대사 화면에서 전일 영업일의 대사 실행 결과를 확인한다", async ({ page }) => {
    await page.goto("/ops/billing/reconciliation");
    await expect(page.getByRole("heading", { name: "대사 실행 현황" })).toBeVisible();
    const run = page.locator("dl").filter({ hasText: "대사 영업일" });
    await expect(run).toContainText("2026-11-09");
    await expect(run).toContainText("성공");
    await expect(run).toContainText("109");
  });

  // PG 전일 거래자료 대사는 영업일마다 자동 실행되는 배치 규칙으로 백엔드 BillingReconciliationServiceIntegrationTest(Sairo-BE #528)가 검증한다.
});

// 개발플로우 4장 시나리오 10: 개인정보 권리 요청 접수 → 본인확인·책임 사무소·법정 기한 → 처리 이력 → 증빙과 함께 완료
test.describe("시나리오 10 개인정보 권리 요청", () => {
  test("사무소 이용자가 권리 요청을 접수한다", async ({ page }) => {
    await page.goto("/privacy-requests");
    await page.getByLabel("요청 유형").selectOption("ACCESS");
    await page.getByLabel("요청 내용").fill("저장된 내 개인정보 열람을 요청합니다.");
    await page.getByRole("button", { name: "요청 접수" }).click();
    await expect(page).toHaveURL(/\/privacy-requests\/\d+\?received=1/);
    await expect(page.getByText(/요청을 접수했습니다/)).toBeVisible();
  });

  test("운영자가 비회원 접수를 본인확인하고 결과 기한을 서버에 맡기고 권리 요청으로 전환한다", async ({
    page,
  }) => {
    await page.goto("/ops/guest-privacy-intakes/41");
    await page.getByRole("radio", { name: "본인 확인됨" }).check({ force: true });
    await page.getByRole("radio", { name: "권리 요청으로 전환" }).check({ force: true });
    await page.getByLabel("적용 법적 근거").fill("개인정보 보호법 제35조");
    await page.getByLabel("요청 범위").fill("방문 조건 열람");
    const resolution = page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        new URL(request.url()).pathname === "/api/ops/guest-privacy-intakes/41/resolve",
    );
    await page.getByRole("button", { name: "권리 요청으로 전환" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "전환", exact: true }).click();
    await expect(page.getByText("전환 완료").first()).toBeVisible();
    const body = (await resolution).postDataJSON();
    expect(body).not.toHaveProperty("legalDueAt");
    expect(body).toHaveProperty("internalDueAt", null);
  });

  test("운영자가 전달·보완·결정·실행 이력을 남기고 증빙과 함께 완료한다", async ({ page }) => {
    await page.goto("/ops/privacy-requests/502");
    const info = page.locator("dl").filter({ hasText: "법정 기한" }).first();
    await expect(info).toContainText(/본인확인\s*확인 완료/);
    await expect(info).toContainText(/책임 사무소\s*42/);
    await expect(info).toContainText(/법정 기한\s*2026-11-13/);

    const record = async (value: string) => {
      await page.getByLabel("처리 단계").selectOption(value);
      await page.getByRole("button", { name: "처리 기록" }).click();
      await expect(page.getByText(/기록했습니다/).last()).toBeVisible();
    };
    await test.step("책임 사무소 전달과 보완 요청, 협조 요청을 기록한다", async () => {
      await record("FORWARD");
      await record("REQUEST_SUPPLEMENT");
      await record("REQUEST_COOPERATION");
    });
    await test.step("승인 결정과 실행을 기록한다", async () => {
      await record("APPROVE");
      await record("EXECUTE");
    });
    await test.step("완료 증빙 위치를 넣고 완료하면 더 처리할 수 없다", async () => {
      await page.getByLabel("처리 단계").selectOption("COMPLETE");
      await page.getByLabel(/완료 증빙 위치/).fill("증빙 보관함 2026-11 / 502");
      await page.getByRole("button", { name: "처리 기록" }).click();
      await page
        .getByRole("dialog", { name: "완료 처리 확인" })
        .getByRole("button", { name: "기록", exact: true })
        .click();
      await expect(page.getByText("완료하거나 거절한 요청은 더 처리할 수 없습니다.")).toBeVisible();
    });
  });

  test("사무소가 접수한 요청과 전환된 비회원 요청이 운영 권리 요청 목록에 이어진다", async ({
    page,
  }) => {
    type Row = {
      requestId: number;
      status: string;
      identityStatus: string;
      officeId: number | null;
    };
    const listed = async () =>
      (
        (await callMockApi(page, "GET", "/api/ops/privacy-requests?size=100")).body as {
          items: Row[];
        }
      ).items;

    await page.goto("/privacy-requests");
    await page.getByLabel("요청 유형").selectOption("ACCESS");
    await page.getByLabel("요청 내용").fill("저장된 내 개인정보 열람을 요청합니다.");
    await page.getByRole("button", { name: "요청 접수" }).click();
    await expect(page).toHaveURL(/\/privacy-requests\/\d+\?received=1/);
    const receivedId = Number(new URL(page.url()).pathname.split("/").pop());

    await test.step("사무소가 접수한 요청이 같은 번호로 운영 권리 요청 목록에 나온다", async () => {
      expect(await listed()).toContainEqual(
        expect.objectContaining({
          requestId: receivedId,
          status: "RECEIVED",
          identityStatus: "PENDING",
          officeId: 12,
        }),
      );
      await clientNavigate(page, "/ops/privacy-requests");
      await expect(page.getByRole("link", { name: String(receivedId), exact: true })).toBeVisible();
    });

    await test.step("운영자가 본인확인을 마치고 승인·완료하면 요청자 화면의 상태도 따라 바뀐다", async () => {
      const process = (body: Record<string, unknown>) =>
        callMockApi(page, "POST", `/api/ops/privacy-requests/${receivedId}/process`, body);
      expect(
        (
          await process({
            action: "APPROVE",
            note: "열람 요청을 승인합니다.",
            identityStatus: "VERIFIED",
          })
        ).status,
      ).toBe(200);
      expect((await process({ action: "EXECUTE" })).status).toBe(200);
      expect(
        (await process({ action: "COMPLETE", evidenceReference: "증빙 보관함 2026-11 / 열람" }))
          .status,
      ).toBe(200);
      const mine = await callMockApi(page, "GET", `/api/privacy-requests/${receivedId}`);
      expect(mine.body).toMatchObject({
        status: "COMPLETED",
        identityStatus: "VERIFIED",
        decisionReason: "열람 요청을 승인합니다.",
      });
      expect((mine.body as { completedAt: string | null }).completedAt).not.toBeNull();
    });

    await test.step("운영자가 비회원 접수를 권리 요청으로 전환하면 전환된 번호로 운영 목록에 이어진다", async () => {
      await clientNavigate(page, "/ops/guest-privacy-intakes/41");
      await page.getByRole("radio", { name: "본인 확인됨" }).check({ force: true });
      await page.getByRole("radio", { name: "권리 요청으로 전환" }).check({ force: true });
      await page.getByLabel("적용 법적 근거").fill("개인정보 보호법 제35조");
      await page.getByLabel("요청 범위").fill("방문 조건 열람");
      const resolution = page.waitForRequest(
        (request) =>
          request.method() === "POST" &&
          new URL(request.url()).pathname === "/api/ops/guest-privacy-intakes/41/resolve",
      );
      await page.getByRole("button", { name: "권리 요청으로 전환" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "전환", exact: true }).click();
      await expect(page.getByText("전환 완료").first()).toBeVisible();
      const body = (await resolution).postDataJSON();
      expect(body).not.toHaveProperty("legalDueAt");
      expect(body).toHaveProperty("internalDueAt", null);
      const intake = await callMockApi(page, "GET", "/api/ops/guest-privacy-intakes/41");
      const convertedId = (intake.body as { privacyRequestId: number }).privacyRequestId;
      expect(convertedId).toBeGreaterThan(0);
      expect(await listed()).toContainEqual(
        expect.objectContaining({
          requestId: convertedId,
          status: "RECEIVED",
          identityStatus: "VERIFIED",
          officeId: 12,
        }),
      );
      const detail = await callMockApi(page, "GET", `/api/ops/privacy-requests/${convertedId}`);
      expect(detail.body).toMatchObject({
        legalBasis: "개인정보 보호법 제35조",
        requestScope: "방문 조건 열람",
        requestType: "ACCESS",
      });
      await clientNavigate(page, `/ops/privacy-requests/${convertedId}`);
      await expect(page.getByText("방문 조건 열람").first()).toBeVisible();
    });
  });
});

// 개발플로우 4장 시나리오 11: 정책 새 버전 검토·게시, 가격 인상 30일 사전 안내와 새 금액 동의, 회사 정보 게시와 문의 수신 시험
test.describe("시나리오 11 출시 활성화 전 준비", () => {
  test("정책 문서 새 버전을 검토 단계로 올리고 시행일에 맞춰 게시한다", async ({ page }) => {
    await page.goto("/ops/policy-documents");
    await page.getByRole("button", { name: "이용약관 1.1 검토 요청" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "검토 요청" }).click();
    await expect(page.getByText(/1\.1 문서를 검토 단계로 올렸습니다/)).toBeVisible();
    await page.getByRole("button", { name: "이용약관 1.1 게시" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "게시", exact: true }).click();
    await expect(page.getByText(/1\.1 문서를 시행일에 맞춰 예약했습니다/)).toBeVisible();
  });

  test("가격 인상 안내는 30일 전보다 늦으면 422로 막히고 30일 정각이면 만들어진다", async ({
    page,
  }) => {
    await page.goto("/ops/price-changes");
    const create = async (version: RegExp) => {
      await page
        .getByLabel("새 가격 버전")
        .selectOption({ label: await optionLabel(page, version) });
      await page.getByRole("button", { name: "안내 생성" }).click();
      await page
        .getByRole("dialog", { name: "가격 변경 안내 생성" })
        .getByRole("button", { name: "안내 생성" })
        .click();
    };
    await create(/^2027-02-STD/);
    await expect(page.getByText(/30일 뒤보다 앞서 안내를 만들 수 없습니다/)).toBeVisible();
    await page.keyboard.press("Escape");
    await create(/^2027-03-STD/);
    await expect(page.getByText(/안내 4건을 만들고 2곳을 건너뛰었습니다/)).toBeVisible();
    await expect(page.getByRole("list", { name: "건너뛴 사무소" })).toContainText(
      "시작 고객 가격 보장 기간 안",
    );
  });

  test("회사 정보를 새 버전으로 게시하고 실제 문의 수신 시험을 기록하면 출시 준비 완료가 된다", async ({
    page,
  }) => {
    await page.goto("/ops/company-info");
    await expect(page.getByText("출시 활성화 차단").first()).toBeVisible();
    const fields: Array<[string, string]> = [
      ["상호", "주식회사 사이로"],
      ["대표자", "김대표"],
      ["사업자등록번호", "123-45-67890"],
      ["주소", "서울특별시 성북구 시험로 1"],
      ["연락처(전화)", "02-000-0000"],
      ["지원 이메일", "support@example.com"],
      ["운영시간", "평일 10:00~18:00"],
      ["긴급 연락 경로", "지원 이메일"],
      ["개인정보 책임자", "김책임"],
      ["개인정보 담당 연락처", "privacy@example.com"],
      ["권리 요청 접수 경로", "설정 > 개인정보 권리 요청"],
      ["구독 해지 경로", "구독·결제 > 해지"],
    ];
    for (const [label, value] of fields) {
      await page.getByLabel(label, { exact: true }).fill(value);
    }
    await page.getByRole("button", { name: "새 버전으로 게시" }).click();
    await expect(page.getByText(/회사 정보 \d+판을 등록했습니다/)).toBeVisible();
    await page.getByRole("button", { name: "수신 시험 성공 기록" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "기록", exact: true }).click();
    await expect(page.getByText("실제 문의 수신 시험 성공을 기록했습니다.")).toBeVisible();
    await expect(page.getByText("출시 준비 완료").first()).toBeVisible();
  });

  test("사무소 이용자가 서비스 문의를 접수한다", async ({ page }) => {
    await page.goto("/support/new");
    await page.getByLabel("문의 유형").selectOption({ index: 1 });
    await page.getByLabel("문의 내용").fill("문의 수신 시험입니다.");
    await page.getByRole("button", { name: "문의 접수" }).click();
    await expect(page).toHaveURL(/\/support\/\d+\?received=1/);
  });

  test("사무소 대표가 가격 인상 안내에 새 금액으로 동의하고 운영 콘솔의 결정별 건수에 반영된다", async ({
    page,
  }) => {
    await useMockOfficeRole(page, "OWNER");
    await page.goto("/ops/price-changes");
    await expect(page.getByLabel("새 가격 버전")).toBeVisible();

    type Summary = { pending: number; agreed: number; declined: number };
    const summaryOf = async (scheduleId: number): Promise<Summary> =>
      (
        (
          await callMockApi(
            page,
            "GET",
            `/api/ops/price-change-notices?priceScheduleId=${scheduleId}`,
          )
        ).body as { summary: Summary }
      ).summary;

    const schedules = await callMockApi(page, "GET", "/api/ops/price-schedules?size=100");
    const schedule = (
      schedules.body as {
        items: Array<{ scheduleId: number; version: string; status: string; audience: string }>;
      }
    ).items.find((item) => item.version === "2027-03-STD");
    if (!schedule) throw new Error("2027-03-STD 가격 버전이 없습니다.");

    const before = await summaryOf(schedule.scheduleId);

    await test.step("운영자가 이 사무소에 가격 인상 안내를 만든다", async () => {
      const created = await callMockApi(
        page,
        "POST",
        `/api/ops/price-schedules/${schedule.scheduleId}/notices`,
        { officeIds: [12] },
      );
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({ createdCount: 1, skippedCount: 0 });
      expect(await summaryOf(schedule.scheduleId)).toMatchObject({
        pending: before.pending + 1,
        agreed: before.agreed,
      });
    });

    await test.step("사무소 대표는 가격 변경 안내에서 새 금액을 확인하고 동의한다", async () => {
      await clientNavigate(page, "/billing/price-changes");
      await expect(page.getByText("2027-03-STD").first()).toBeVisible();
      await expect(page.getByText(/64,900원/).first()).toBeVisible();
      await page.getByRole("link", { name: "새 금액 확인하고 동의" }).click();
      await expect(page.getByText(/가격 변경 안내에 대한 동의입니다/)).toBeVisible();
      await page
        .getByRole("checkbox", { name: /월 선불 자동결제에 동의합니다/ })
        .check({ force: true });
      await page
        .getByRole("checkbox", { name: /해지와 환불 조건을 확인했습니다/ })
        .check({ force: true });
      await page.getByRole("button", { name: "동의하고 확인 완료" }).click();
      await expect(page.getByText(/구독 조건 확인이 기록됐습니다/)).toBeVisible();
    });

    await test.step("운영 콘솔의 결정별 건수에 동의가 반영되고 같은 안내에는 다시 결정할 수 없다", async () => {
      expect(await summaryOf(schedule.scheduleId)).toMatchObject({
        pending: before.pending,
        agreed: before.agreed + 1,
        declined: before.declined,
      });
      const [notice] = (
        (await callMockApi(page, "GET", "/api/subscriptions/price-change-notices")).body as {
          items: Array<{ noticeId: number; decision: string }>;
        }
      ).items.filter((item) => item.decision === "AGREED");
      expect(notice).toBeDefined();
      const again = await callMockApi(
        page,
        "POST",
        `/api/subscriptions/price-change-notices/${notice?.noticeId}/decline`,
        {},
      );
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject({ code: "PRICE_CHANGE_NOTICE_CLOSED" });
    });
  });

  test("회사 정보 수신 시험을 마치기 전에는 운영 환경 연동을 활성화할 수 없고 마친 뒤 조건을 채운 연동을 활성화한다", async ({
    page,
  }) => {
    await test.step("/ops/launch는 회사 정보가 준비되기 전 모든 비활성 연동을 막는다", async () => {
      await page.goto("/ops/launch");
      await expect(page.getByText("출시 활성화 차단").first()).toBeVisible();
      const table = page.getByRole("table", { name: "운영 환경 연동 목록" });
      await expect(table.getByRole("row").filter({ hasText: "NICE_SMS" })).toContainText(
        "남은 조건",
      );
      await expect(page.getByRole("button", { name: "연동 6 활성화" })).toHaveCount(0);
    });

    await test.step("/ops/company-info에서 실제 문의 수신 시험 성공을 기록한다", async () => {
      await clientNavigate(page, "/ops/company-info");
      await page.getByRole("button", { name: "수신 시험 성공 기록" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "기록", exact: true }).click();
      await expect(page.getByText("실제 문의 수신 시험 성공을 기록했습니다.")).toBeVisible();
    });

    await test.step("/ops/launch에서 조건을 채운 연동을 확인 뒤 활성화한다", async () => {
      await clientNavigate(page, "/ops/launch");
      await expect(page.getByText("출시 준비 완료").first()).toBeVisible();
      await page.getByRole("button", { name: "연동 6 활성화" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "활성화", exact: true }).click();
      await expect(page.getByText("연동 6을 운영 환경에서 활성화했습니다.")).toBeVisible();
      await expect(page.getByRole("button", { name: "연동 6 활성화" })).toHaveCount(0);
    });
  });

  // 운영 연동 활성화는 회사 정보 게시와 문의 수신 시험, 연동의 계약·동의·점검만 판정하며 백엔드 LaunchScenarioOpsIntegrationTest와 OpsContentIntegrationTest가 검증한다. 화면 표시는 위 시나리오가 본다.
});

// 개발플로우 4장 시나리오 12: 파기 대상·제외분 미리보기 → 저장소별 실행 → 다른 운영자 검증 → 완료
test.describe("시나리오 12 파기 실행과 검증", () => {
  test("파기 대상과 제외분을 미리 보고 보존 예외를 등록한 뒤 재인증을 거쳐 파기를 실행한다", async ({
    page,
  }) => {
    await page.goto("/ops/deletion-queue/701");
    await page.getByRole("button", { name: "미리보기 조회" }).click();
    for (const text of [
      "파기 대상 건수",
      "보존 제외 건수",
      "검색 색인 대상",
      "파일 대상",
      "임시 내보내기 대상",
    ]) {
      await expect(page.getByText(text).first()).toBeVisible();
    }
    await page.getByRole("button", { name: "파기 실행" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
    await passStepUp(page);
    await expect(page.getByText(/파기를 실행했습니다/)).toBeVisible();
    await expect(page.getByText("검증 대기").first()).toBeVisible();
  });

  test("다른 운영자가 실행한 파기를 저장소별 결과로 검증하면 완료된다", async ({ page }) => {
    await page.goto("/ops/deletion-queue/704");
    for (const label of ["운영 저장소 결과", "검색 색인 결과", "파일 결과", "임시 내보내기 결과"]) {
      await page.getByLabel(label).selectOption("SUCCESS");
    }
    await page.getByLabel("검증 증빙").fill("저장소별 삭제 로그 확인");
    await page.getByRole("button", { name: "검증 기록" }).click();
    await passStepUp(page);
    await expect(page.getByText(/검증을 마쳤습니다/)).toBeVisible();
  });

  test("저장소별 실행 결과를 남기고 검증에서 실패한 건만 계획 전체를 다시 실행한다", async ({
    page,
  }) => {
    type Item = {
      storageResult: string | null;
      searchIndexResult: string | null;
      fileResult: string | null;
      temporaryExportResult: string | null;
      retryCount: number;
      result: string | null;
      verifiedAt: string | null;
    };
    const itemOf = async (queueId: number) =>
      (await callMockApi(page, "GET", `/api/ops/deletion-queue/${queueId}`)).body as Item;

    await page.goto("/ops/deletion-queue/701");
    await page.getByRole("button", { name: "미리보기 조회" }).click();
    await expect(page.getByText("파일 대상").first()).toBeVisible();
    // 파일 저장소가 이번 실행에서만 장애라고 가정한다.
    await callMockApi(page, "POST", "/api/mock-control/deletion-store-failure", {
      queueId: 701,
      store: "fileResult",
    });

    await test.step("실행하면 저장소마다 따로 결과가 기록되어 파일만 실패하고 나머지는 성공한다", async () => {
      await page.getByRole("button", { name: "파기 실행" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
      await passStepUp(page);
      await expect(page.getByText(/파기를 실행했습니다/)).toBeVisible();
      expect(await itemOf(701)).toMatchObject({
        storageResult: "SUCCESS",
        searchIndexResult: "SUCCESS",
        fileResult: "FAILED",
        temporaryExportResult: "SUCCESS",
        retryCount: 0,
        result: null,
      });
      await expect(page.getByText("검증 대기").first()).toBeVisible();
    });

    await test.step("실행 직후에는 검증 전이라 다시 실행할 수 없고 실행자는 같은 건을 검증할 수 없다", async () => {
      const verify = await callMockApi(page, "POST", "/api/ops/deletion-queue/701/verify", {
        storageResult: "SUCCESS",
        searchIndexResult: "SUCCESS",
        fileResult: "SUCCESS",
        temporaryExportResult: "SUCCESS",
        evidence: "시험",
      });
      expect(verify.status).toBe(403);
      const again = await callMockApi(page, "POST", "/api/ops/deletion-queue/701/execute");
      expect(again.status).toBe(409);
      expect(await itemOf(701)).toMatchObject({ retryCount: 0, result: null });
      await expect(page.getByRole("button", { name: "파기 다시 실행" })).toHaveCount(0);
    });

    await test.step("다른 운영자가 실행한 건을 검증에서 실패로 기록하면 검증 실패가 되고 다시 실행할 수 있다", async () => {
      await page.goto("/ops/deletion-queue/704");
      for (const label of ["운영 저장소 결과", "검색 색인 결과", "임시 내보내기 결과"]) {
        await page.getByLabel(label).selectOption("SUCCESS");
      }
      await page.getByLabel("파일 결과").selectOption("FAILED");
      await page.getByLabel("검증 증빙").fill("파일 저장소 삭제 실패 확인");
      await page.getByRole("button", { name: "검증 기록" }).click();
      await passStepUp(page);
      await expect(page.getByText(/실패한 저장소가 있어 완료로 표시되지 않습니다/)).toBeVisible();
      expect(await itemOf(704)).toMatchObject({ result: "FAILED", verifiedAt: null });
      await expect(page.getByText("검증 실패").first()).toBeVisible();
      await expect(page.getByText("파기 결과 검증")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "파기 다시 실행" })).toBeVisible();
    });

    await test.step("다시 실행하면 성공했던 저장소까지 계획 전체를 다시 실행하고 검증 대기로 돌아간다", async () => {
      // 이전 실행에서 성공한 운영 저장소가 이번 실행에서만 장애라고 가정한다. 다시 실행이 성공한 저장소도 다시 실행했는지 결과로 드러난다.
      await callMockApi(page, "POST", "/api/mock-control/deletion-store-failure", {
        queueId: 704,
        store: "storageResult",
      });
      await page.getByRole("button", { name: "파기 다시 실행" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
      // 방금 검증하면서 재인증했다. 같은 화면에서 유효 시간 안에는 재인증을 다시 요청하지 않는다.
      await expect(page.getByText(/파기를 처음부터 다시 실행했습니다/)).toBeVisible();
      await expect(page.getByRole("dialog", { name: "운영자 재인증" })).toHaveCount(0);
      expect(await itemOf(704)).toMatchObject({
        storageResult: "FAILED",
        searchIndexResult: "SUCCESS",
        fileResult: "SUCCESS",
        temporaryExportResult: "SUCCESS",
        retryCount: 1,
        result: null,
        verifiedAt: null,
      });
      await expect(page.getByText("검증 대기").first()).toBeVisible();
      await expect(page.getByRole("button", { name: "파기 다시 실행" })).toHaveCount(0);
    });
  });
});

async function optionLabel(page: Page, pattern: RegExp): Promise<string> {
  await expect(page.getByLabel("새 가격 버전").locator("option", { hasText: pattern })).toHaveCount(
    1,
  );
  const labels = await page.getByLabel("새 가격 버전").locator("option").allTextContents();
  const found = labels.find((label) => pattern.test(label.trim()));
  if (!found) throw new Error(`가격 버전 ${pattern} 을 찾을 수 없습니다.`);
  return found.trim();
}
