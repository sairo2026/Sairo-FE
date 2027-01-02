import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { clockOffsetMs } from "./support/env";
import { pageApi, type Member } from "./support/flows";
import { createCustomer, createProperty } from "./support/followup";
import { ensureWorld, loginAs, type JourneyWorld } from "./support/journey-world";
import { prepareOperator } from "./support/operator-setup";
import { addMember } from "./support/office-setup";
import { operatorStepUp, storedOperatorLogin } from "./support/ops";

// 한 사람이 남긴 일이 다른 사람과 다른 화면 폭에 그대로 이어지는지 본다.
// 업무 배정과 완료, 고객지원 답변과 알림, 모바일 폭에서 등록한 자료의 PC 재조회.

test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

const RUN = Date.now().toString(36).slice(-5);
let world: JourneyWorld;
let worker: Member;

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
  // 중개보조원은 업무 담당자로 지정할 수 없고 고객 화면도 열 수 없다. 소속공인중개사 한 명을 이 파일의 시험이 함께 쓴다.
  if (world.agent && !world.agentConsumed) {
    worker = world.agent;
    return;
  }
  const owner = await loginAs(browser, world.a.owner.email);
  try {
    const added = await addMember(owner.page, browser, request, "AGENT", `이어달리기직원${RUN}`);
    worker = added.member;
    await added.close();
  } finally {
    await owner.context.close();
  }
});

function answered(page: Page, method: string, path: string | RegExp) {
  return page.waitForResponse((response: Response) => {
    const { pathname } = new URL(response.url());
    return (
      response.request().method() === method &&
      (typeof path === "string" ? pathname === path : path.test(pathname))
    );
  });
}

test("대표가 만든 업무가 맡은 직원에게 이어지고 직원의 완료가 대표에게 보인다", async ({
  browser,
}) => {
  const title = `이어달리기 업무 ${RUN}`;
  const owner = await loginAs(browser, world.a.owner.email);
  const assistant = await loginAs(browser, worker.email);
  const stranger = await loginAs(browser, world.b.owner.email);
  try {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
      Date.now() + clockOffsetMs(),
    );
    await owner.page.goto("/tasks");
    await owner.page.getByRole("button", { name: "+ 업무 만들기" }).click();
    const dialog = owner.page.getByRole("dialog", { name: "오늘의 업무 생성" });
    await dialog.getByLabel("할 일 제목").fill(title);
    const assignee = dialog.getByLabel(/^담당자/);
    await expect(assignee.locator("option").filter({ hasText: world.deputy.name })).toHaveCount(0);
    const choice = assignee.locator("option").filter({ hasText: worker.name });
    await assignee.selectOption((await choice.first().getAttribute("value")) ?? "");
    await dialog.getByLabel("예정일").fill(today);
    const created = answered(owner.page, "POST", "/api/tasks");
    await dialog.getByRole("button", { name: "업무 생성" }).click();
    const response = await created;
    expect([200, 201]).toContain(response.status());
    const { taskId } = (await response.json()) as { taskId: number };

    await assistant.page.goto("/tasks");
    await assistant.page.getByRole("button", { name: `업무 ${title} 열기` }).click();
    const opened = assistant.page.getByRole("dialog", { name: "업무 수정" });
    const finished = answered(assistant.page, "PATCH", new RegExp(`^/api/tasks/${taskId}(/|$)`));
    await opened.getByRole("button", { name: "완료 처리" }).click();
    expect((await finished).ok()).toBe(true);

    // 단건 조회가 없는 이전 서버에서는 아래 목록 확인만 한다.
    if (process.env.E2E_WORK_FEATURES === "1") {
      const seen = await pageApi<{ status: string }>(owner.page, "GET", `/api/tasks/${taskId}`);
      expect(seen.status).toBe(200);
      expect(seen.body.status).toBe("DONE");
    }
    await owner.page.goto("/tasks");
    await owner.page
      .getByRole("group", { name: "업무 상태" })
      .getByRole("button", { name: "완료", exact: true })
      .click();
    const row = owner.page.getByRole("row").filter({ hasText: title });
    await expect(row.getByText("완료", { exact: true }).first()).toBeVisible();
    if (process.env.E2E_WORK_FEATURES === "1") {
      const other = await pageApi(stranger.page, "GET", `/api/tasks/${taskId}`);
      expect([403, 404]).toContain(other.status);
    }
  } finally {
    await owner.context.close();
    await assistant.context.close();
    await stranger.context.close();
  }
});

test("운영자의 공개 답변만 문의한 사람에게 보이고 알림에서 바로 열린다", async ({
  browser,
  request,
}) => {
  const question = `이어달리기 문의 ${RUN}`;
  const reply = `공개 답변 ${RUN}`;
  const memo = `내부 메모 ${RUN}`;
  const owner = await loginAs(browser, world.a.owner.email);
  try {
    await owner.page.goto("/support/new");
    await owner.page.getByLabel(/^문의 유형/).selectOption("BUG");
    await owner.page.getByLabel(/^문의 내용/).fill(question);
    const created = answered(owner.page, "POST", "/api/support-inquiries");
    await owner.page.getByRole("button", { name: "문의 접수" }).click();
    expect((await created).status()).toBe(201);
    await expect(owner.page).toHaveURL(/\/support\/\d+/);
    const inquiryId = Number(new URL(owner.page.url()).pathname.split("/").at(-1));

    await prepareOperator(browser, request, "support", ["고객지원"]);
    const operator = await storedOperatorLogin(browser, "support");
    try {
      await operatorStepUp(operator);
      const { page } = operator;
      await page.goto(`/ops/inquiries/${inquiryId}`);
      await expect(page.getByText(question).first()).toBeVisible();
      await page.getByLabel("내부 메모 내용").fill(memo);
      await page.getByRole("button", { name: /^내부 메모/ }).click();
      await expect(page.getByText(/내부 메모를 저장했습니다/)).toBeVisible();
      await page.getByLabel("공개 답변 내용").fill(reply);
      const sent = answered(page, "POST", `/api/ops/support-inquiries/${inquiryId}/answer`);
      await page.getByRole("button", { name: "공개 답변 등록(고객에게 공개)" }).click();
      expect((await sent).ok()).toBe(true);
    } finally {
      await operator.context.close();
    }

    await owner.page.goto(`/support/${inquiryId}`);
    await expect(owner.page.getByText(reply)).toBeVisible();
    await expect(owner.page.getByText(memo)).toHaveCount(0);
    const detail = await pageApi(owner.page, "GET", `/api/support-inquiries/${inquiryId}`);
    expect(detail.status).toBe(200);
    expect(JSON.stringify(detail.body)).not.toContain(memo);
    const notices = await pageApi<{
      items: { targetType: string | null; targetId: number | null }[];
    }>(owner.page, "GET", "/api/notifications?unreadOnly=false&page=0&size=50");
    expect(notices.status).toBe(200);
    expect(
      notices.body.items.some(
        (item) => item.targetType === "SUPPORT_TICKET" && item.targetId === inquiryId,
      ),
    ).toBe(true);
  } finally {
    await owner.context.close();
  }
});

test("목록 열 설정은 본인에게만 적용되고 다른 기기에서도 이어진다", async ({ browser }) => {
  const first = await loginAs(browser, world.a.owner.email);
  const second = await loginAs(browser, world.a.owner.email);
  // 같은 사무소의 다른 구성원과 다른 사무소의 대표. 둘 다 남의 설정을 받으면 안 된다.
  const colleague = await loginAs(browser, worker.email);
  const other = await loginAs(browser, world.b.owner.email);
  try {
    const features = await pageApi<Record<string, unknown>>(
      first.page,
      "GET",
      "/api/work/features",
    );
    expect([200, 404], "기능 조회가 실패하면 지원하지 않는 서버로 보지 않는다").toContain(
      features.status,
    );
    const supported = features.status === 200 && features.body.viewPreferences === true;
    console.log(`SAIRO-EVIDENCE VIEW-PREFERENCES supported=${supported}`);
    const column = (page: Page, name: string) => page.getByRole("columnheader", { name });
    await first.page.goto("/customers");
    await expect(column(first.page, "연락처")).toBeVisible();
    if (!supported) {
      await expect(first.page.getByRole("button", { name: "열 설정" })).toHaveCount(0);
      return;
    }
    const open = async (page: Page) => {
      await page.getByRole("button", { name: "열 설정" }).click();
      return page.getByRole("dialog", { name: "고객 목록 열 설정" });
    };
    const dialog = await open(first.page);
    await dialog.getByText("연락처", { exact: true }).click();
    const saved = answered(first.page, "PUT", "/api/view-preferences/customers.table");
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    expect((await saved).ok()).toBe(true);
    await expect(column(first.page, "연락처")).toHaveCount(0);

    await second.page.goto("/customers");
    await expect(second.page.getByRole("button", { name: "열 설정" })).toBeVisible();
    await expect(column(second.page, "이름")).toBeVisible();
    await expect(column(second.page, "연락처")).toHaveCount(0);
    for (const { page } of [colleague, other]) {
      await page.goto("/customers");
      await expect(page.getByRole("button", { name: "열 설정" })).toBeVisible();
      const theirs = await pageApi<{ value: unknown }>(
        page,
        "GET",
        "/api/view-preferences/customers.table",
      );
      expect(theirs).toMatchObject({ status: 200, body: { value: null } });
    }

    const again = await open(second.page);
    await again.getByRole("button", { name: "처음 상태로 되돌리기" }).click();
    await expect(column(second.page, "연락처")).toBeVisible();
    await first.page.reload();
    await expect(column(first.page, "연락처")).toBeVisible();
  } finally {
    await first.context.close();
    await second.context.close();
    await colleague.context.close();
    await other.context.close();
  }
});

test("모바일 폭에서 등록한 고객과 매물이 PC 폭에서도 같은 값으로 보인다", async ({ browser }) => {
  const property = `모바일등록매물${RUN}`;
  const customer = `모바일등록고객${RUN}`;
  const phone = await loginAs(browser, world.a.owner.email);
  const desktop = await loginAs(browser, world.a.owner.email);
  try {
    await phone.page.setViewportSize({ width: 360, height: 780 });
    const propertyPath = await createProperty(phone.page, property, world.a.owner.name);
    const customerPath = await createCustomer(
      phone.page,
      customer,
      `mobile${RUN}@example.com`,
      world.a.owner.name,
      "01044443333",
    );
    await desktop.page.setViewportSize({ width: 1440, height: 900 });
    for (const [path, name] of [
      [propertyPath, property],
      [customerPath, customer],
    ] as const) {
      const values = await pageApi(phone.page, "GET", `/api${path}`);
      const again = await pageApi(desktop.page, "GET", `/api${path}`);
      expect([values.status, again.status], path).toEqual([200, 200]);
      expect(again.body, path).toEqual(values.body);
      for (const { page } of [phone, desktop]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { name, exact: true }).first()).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${path} 가로 넘침`).toBeLessThanOrEqual(0);
      }
    }
  } finally {
    await phone.context.close();
    await desktop.context.close();
  }
});

test("사무소가 만든 카테고리와 입력 항목은 소속공인중개사 화면에 반영되고, 보관해도 적어 둔 값은 남는다", async ({
  browser,
}) => {
  type Categories = { items: { categoryId: number; name: string; active: boolean }[] };
  const category = `합성 창고 ${RUN}`;
  const field = `층고 ${RUN}`;
  const name = `합성 카테고리 매물 ${RUN}`;
  const owner = await loginAs(browser, world.a.owner.email);
  const page = owner.page;
  const categoryOption = (target: Page) =>
    target
      .getByRole("combobox", { name: "건물 카테고리" })
      .locator("option", { hasText: category });
  try {
    await page.goto("/properties/categories");
    await page.getByLabel("새 카테고리 이름").fill(category);
    await page.getByRole("button", { name: "카테고리 만들기" }).click();
    await expect(page.getByText("카테고리를 만들었습니다.")).toBeVisible();
    await page.getByRole("button", { name: category, exact: true }).click();
    await page.getByLabel("새 입력 항목 이름").fill(field);
    await page.getByLabel("입력 항목 형식").selectOption("NUMBER");
    await page.getByRole("button", { name: "입력 항목 추가" }).click();
    await expect(page.getByText("입력 항목을 추가했습니다.")).toBeVisible();

    const list = await pageApi<Categories>(page, "GET", "/api/property-categories");
    const categoryId = list.body.items.find((item) => item.name === category)?.categoryId;
    expect(categoryId).toBeTruthy();

    await page.goto("/properties/new");
    await page.getByLabel(/^매물명/).fill(name);
    await page.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: category });
    await page.getByLabel("매물 주소").fill(`서울특별시 종로구 창고로 ${Date.now() % 1_000_000}`);
    await page.getByLabel("담당자").selectOption({ label: world.a.owner.name });
    await page.getByLabel(field).fill("7.5");
    await page.getByRole("button", { name: "활성 등록" }).click();
    await expect(page).toHaveURL(/\/properties\/\d+$/, { timeout: 20_000 });
    const propertyPath = new URL(page.url()).pathname;
    await page.getByText(`카테고리 전용 정보 · ${category}`).click();
    await expect(page.getByText(field, { exact: true })).toBeVisible();
    await expect(page.getByText("7.5", { exact: true })).toBeVisible();

    await test.step("소속공인중개사의 등록 화면에 나오고, 중개보조원은 카테고리를 읽거나 바꿀 수 없다", async () => {
      const staff = await loginAs(browser, worker.email);
      try {
        await staff.page.goto("/properties/new");
        await expect(categoryOption(staff.page)).toHaveCount(1);
        await staff.page
          .getByRole("combobox", { name: "건물 카테고리" })
          .selectOption({ label: category });
        await expect(staff.page.getByLabel(field)).toBeVisible();
        await staff.page.goto(propertyPath);
        await staff.page.getByText(`카테고리 전용 정보 · ${category}`).click();
        await expect(staff.page.getByText("7.5", { exact: true })).toBeVisible();
      } finally {
        await staff.context.close();
      }
      const deputy = await loginAs(browser, world.deputy.email);
      try {
        const categories = "/api/property-categories";
        const path = `${categories}/${categoryId}`;
        for (const [method, target, body] of [
          ["GET", categories, undefined],
          ["POST", categories, { name: `보조원 ${RUN}` }],
          ["PATCH", path, { active: false }],
        ] as const) {
          const denied = await pageApi<{ code: string }>(deputy.page, method, target, body);
          expect([denied.status, denied.body.code]).toEqual([403, "FORBIDDEN"]);
        }
      } finally {
        await deputy.context.close();
      }
    });

    await test.step("다른 사무소에는 보이지 않고 바꿀 수도 없다", async () => {
      const other = await loginAs(browser, world.b.owner.email);
      try {
        const visible = await pageApi<Categories>(other.page, "GET", "/api/property-categories");
        expect(visible.status).toBe(200);
        expect(visible.body.items.map((item) => item.name)).not.toContain(category);
        const path = `/api/property-categories/${categoryId}`;
        expect((await pageApi(other.page, "GET", `${path}/fields`)).status).toBe(404);
        expect((await pageApi(other.page, "PATCH", path, { active: false })).status).toBe(404);
      } finally {
        await other.context.close();
      }
    });

    await test.step("보관과 비활성화 뒤에는 새 등록에서 빠지고 기존 매물의 값은 남는다", async () => {
      await page.goto("/properties/categories");
      await page.getByRole("button", { name: category, exact: true }).click();
      await page
        .getByRole("listitem")
        .filter({ hasText: field })
        .getByRole("button", { name: "보관", exact: true })
        .click();
      await expect(page.getByText("입력 항목을 보관했습니다.")).toBeVisible();
      await page
        .getByRole("listitem")
        .filter({ has: page.getByRole("button", { name: category, exact: true }) })
        .getByRole("button", { name: "비활성화" })
        .click();
      await expect(page.getByText("카테고리를 비활성화했습니다.")).toBeVisible();

      await page.goto("/properties/new");
      await expect(
        page
          .getByRole("combobox", { name: "건물 카테고리" })
          .locator("option", { hasText: "아파트" }),
      ).toHaveCount(1);
      await expect(categoryOption(page)).toHaveCount(0);

      await page.goto(propertyPath);
      await page.getByText(`카테고리 전용 정보 · ${category}`).click();
      await expect(page.getByText(field, { exact: true })).toBeVisible();
      await expect(page.getByText("7.5", { exact: true })).toBeVisible();
    });
    console.log(
      "SAIRO-EVIDENCE custom category and field stored, agent form, assistant and other office denied, archived value kept",
    );
  } finally {
    await owner.context.close();
  }
});
