import type { Locator, Page, Response } from "@playwright/test";
import {
  forceCheck,
  openPublicPage,
  pageApi,
  pickVisitCandidate,
  pickVisitCustomer,
} from "./support/flows";
import { createCustomer, createProperty, issueApproval, phoneOf } from "./support/followup";
import { clockOffsetMs } from "./support/env";
import { ensureWorld, loginAs } from "./support/journey-world";
import { expect, test } from "./support/test";

test.use({ actionTimeout: 30_000, navigationTimeout: 60_000 });

const step = (name: string, detail: Record<string, unknown> = {}) =>
  console.log(`SAIRO-EVIDENCE BULK-DEFERRED ${name} ${JSON.stringify(detail)}`);

/** 시험 서버와 브라우저가 함께 쓰는 시각 기준의 서울 날짜. */
function seoulDate(offsetDays: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
    new Date(Date.now() + clockOffsetMs() + offsetDays * 86_400_000),
  );
}

function dateChip(offsetDays: number): string {
  const [year = 0, month = 1, day = 1] = seoulDate(offsetDays).split("-").map(Number);
  const weekday = ["일", "월", "화", "수", "목", "금", "토"][
    new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  ];
  return `${month}월 ${day}일 (${weekday})`;
}

/** 비회원 화면의 필수 동의. 체크하기 전에는 저장·제출 버튼이 눌리지 않아야 한다. */
async function agree(page: Page | Locator, submit: string) {
  const button = page.getByRole("button", { name: submit });
  await expect(button).toBeDisabled();
  const box = page.getByRole("region", { name: "개인정보 수집·이용 동의" });
  await forceCheck(box.getByRole("checkbox"));
  await expect(button).toBeEnabled();
}

/** 저장 응답의 상태와 오류 코드·필드 이름만 남긴다. 입력값과 토큰은 남기지 않는다. */
async function expectSaved(name: string, response: Response) {
  const status = response.status();
  const body = (await response.json().catch(() => ({}))) as {
    code?: string;
    fieldErrors?: { field?: string; code?: string }[];
  };
  step(`${name} 응답`, {
    status,
    code: body.code,
    fields: body.fieldErrors?.map((item) => `${item.field}:${item.code}`),
  });
  expect(status, `${name} 응답 상태`).toBe(200);
}

for (const deferred of [false, true]) {
  test(
    deferred
      ? "고객 없이 만든 조율에 나중에 고객을 연결해 방문 신청까지 잇는다"
      : "고객이 있는 조율을 승인자 조건·고객 시간·방문 신청까지 잇는다",
    async ({ browser, request }) => {
      test.skip(
        deferred && process.env.E2E_VERIFY_DEFERRED_CUSTOMER !== "1",
        "고객 나중 연결을 지원하는 BE에서만 돌린다.",
      );
      const STAMP = `${Date.now().toString(36)}${deferred ? "d" : "n"}`;
      step(deferred ? "시작: 고객 나중 연결" : "시작: 일반 조율");
      test.setTimeout(300_000);
      const world = await ensureWorld(browser, request);
      const owner = world.a.owner;
      const { context, page } = await loginAs(browser, owner.email);
      try {
        const listed = await pageApi<{ deferredCustomerEnabled?: boolean }>(
          page,
          "GET",
          "/api/visit-coordinations?page=0&size=25",
        );
        expect(listed.status).toBe(200);
        if (deferred) expect(listed.body.deferredCustomerEnabled).toBe(true);

        const property = `나중연결 매물 ${STAMP}`;
        const customer = `나중연결 고객 ${STAMP}`;
        const propertyPath = await createProperty(page, property, owner.name);
        await createCustomer(
          page,
          customer,
          `deferred-${STAMP}@launch-e2e.example.invalid`,
          owner.name,
          phoneOf(deferred ? "71" : "73"),
        );
        const approver = await issueApproval(
          page,
          propertyPath,
          "나중연결 승인자",
          phoneOf(deferred ? "72" : "74"),
          seoulDate(-1),
        );
        step("매물·고객·승인자 준비");

        await page.goto("/coordinations/new");
        if (deferred)
          await expect(page.getByText("고객은 나중에 연결할 수 있습니다.")).toBeVisible();
        else await pickVisitCustomer(page, customer);
        await pickVisitCandidate(page, property);
        await page.getByRole("button", { name: "조율 만들기" }).click();
        await expect(page).toHaveURL(/\/coordinations\/\d+$/);
        const path = new URL(page.url()).pathname;
        const id = path.split("/").at(-1);
        const read = async () => {
          const found = await pageApi<{ customerId: number | null }>(
            page,
            "GET",
            `/api/visit-coordinations/${id}`,
          );
          expect(found.status).toBe(200);
          return found.body.customerId ?? null;
        };
        if (deferred) {
          expect(await read()).toBeNull();
          await expect(page.getByRole("button", { name: "고객 링크 발급" })).toHaveCount(0);
        } else expect(await read()).not.toBeNull();
        step("조율 저장");

        const guest = await openPublicPage(browser);
        await guest.page.goto(`/approver/${approver}`);
        for (const day of ["월", "화", "수", "목", "금", "토", "일"]) {
          await guest.page.getByRole("button", { name: `${day}요일 시간대 추가` }).click();
        }
        await agree(guest.page, "조건 저장");
        const saved = guest.page.waitForResponse(
          (r) => r.request().method() === "PUT" && /\/conditions$/.test(r.url()),
        );
        await guest.page.getByRole("button", { name: "조건 저장" }).click();
        await expectSaved("승인자 조건 저장", await saved);
        await guest.context.close();
        step("승인자 가능 시간 등록");

        await page.goto(path);
        if (deferred) {
          await pickVisitCustomer(page, customer);
          const connected = page.waitForResponse(
            (r) => r.request().method() !== "GET" && /\/customer$/.test(new URL(r.url()).pathname),
          );
          await page.getByRole("button", { name: "선택한 고객 연결" }).click();
          await expectSaved("고객 연결", await connected);
          expect(await read()).not.toBeNull();
          step("상세 화면에서 고객 연결");
        }

        await page.getByRole("button", { name: "고객 링크 발급" }).click();
        const link = new URL(await page.getByLabel("발급된 링크").inputValue()).pathname;
        const visitor = await openPublicPage(browser);
        await visitor.page.goto(link);
        await visitor.page.getByRole("button", { name: dateChip(2) }).click();
        for (let minutes = 10 * 60; minutes < 18 * 60; minutes += 30) {
          const time = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
          await visitor.page.getByRole("button", { name: time, exact: true }).click();
        }
        await agree(visitor.page, "가능한 시간 제출");
        await visitor.page.getByRole("button", { name: "가능한 시간 제출" }).click();
        await expect(visitor.page.getByText("가능한 시간을 제출했습니다.")).toBeVisible();
        await visitor.context.close();
        step("고객 링크에서 가능한 시간 제출");

        await page.goto(path);
        await page.getByRole("button", { name: "일정 저장" }).click();
        await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();
        await page.getByRole("button", { name: "방문 신청", exact: true }).first().click();
        const form = page.locator("form").filter({ hasText: "신청 가능 구간" });
        await form.getByRole("button", { name: / ~ / }).first().click();
        await form.getByRole("button", { name: "방문 신청 제출" }).click();
        await expect(page.getByText(/방문 신청을 제출했습니다/)).toBeVisible();
        step("방문 신청 제출");

        const status = async (coordinationId: string | undefined) => {
          const found = await pageApi<{ status: string }>(
            page,
            "GET",
            `/api/visit-coordinations/${coordinationId}`,
          );
          expect(found.status).toBe(200);
          return found.body.status;
        };
        const chooser = await openPublicPage(browser);
        await chooser.page.goto(`/approver/${approver}`);
        await chooser.page.getByRole("tab", { name: "신청 비교·선택" }).click();
        await chooser.page.getByRole("button", { name: `${owner.name} 신청 선택` }).click();
        const choose = chooser.page.getByRole("dialog", { name: "이 신청을 선택하시겠습니까" });
        await agree(choose, "선택하기");
        const selected = chooser.page.waitForResponse(
          (r) => r.request().method() === "POST" && /\/select$/.test(new URL(r.url()).pathname),
        );
        await choose.getByRole("button", { name: "선택하기" }).click();
        await expectSaved("승인자 신청 선택", await selected);
        await expect(chooser.page.getByText(/선택한 신청이 확정되었습니다/)).toBeVisible();
        await chooser.context.close();
        expect(await status(id)).toBe("CONFIRMED");
        await page.goto(path);
        await expect(page.getByText("확정 완료").first()).toBeVisible();
        step("승인자 선택으로 방문 확정");

        if (deferred) {
          await page.goto("/coordinations/new");
          await pickVisitCandidate(page, property);
          await page.getByRole("button", { name: "조율 만들기" }).click();
          await expect(page).toHaveURL(/\/coordinations\/\d+$/);
          const unlinked = new URL(page.url()).pathname.split("/").at(-1);
          await page.getByRole("button", { name: "조율 전체 취소" }).click();
          await page
            .getByRole("dialog", { name: "조율 전체 취소" })
            .getByRole("button", { name: "전체 취소", exact: true })
            .click();
          await expect.poll(() => status(unlinked)).toBe("CANCELLED");
          await page.reload();
          await expect(page.getByText("미지정").first()).toBeVisible();
          await page.goto("/coordinations");
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          await expect(page.getByText(/불러오지 못했/)).toHaveCount(0);
          step("고객이 없는 조율 취소");
        }
      } finally {
        await context.close();
      }
    },
  );
}
