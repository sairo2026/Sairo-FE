import { expect, test, type Page } from "@playwright/test";
import { settle, useMockOfficeRole } from "./support/app";
import { fixMockClock } from "./support/scenario";

// 컨트롤을 눌러도 스크롤 위치가 바뀌지 않고, 화면 맨 아래 요소가 잘리지 않는지 확인한다.
// 모의 자료가 적어도 문서가 스크롤되도록 뷰포트 높이를 낮춰서 본다.
const SHORT_VIEWPORT_HEIGHT = 320;

for (const [route, tableCount, name = /가로 스크롤$/] of [
  ["/account/withdrawal", 1],
  ["/billing/refunds", 1, "환불 기준 가로 스크롤"],
  // 1.2 게시(2026-12-22 00:00 KST) 뒤의 시행 본문 표 개수다: 처리방침 1.2는 5개, 처리위탁·수탁사 목록 1.1은 3개.
  ["/legal/privacy", 5],
  ["/legal/processing-outsourcing", 3],
  ["/legal/refund-policy", 1],
  ["/ops/integrations/1/contract-copies", 1],
  ["/signup/email", 1],
  ["/signup/kakao", 1],
  ["/signup/verify-email", 1],
  ["/support", 1, "위탁 업체 목록 표 가로 스크롤"],
] as const) {
  test(`${route}: 키보드로 넓은 표를 가로 스크롤한다`, async ({ page }) => {
    await useMockOfficeRole(page, "OWNER");
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(route);
    await settle(page);

    if (route.startsWith("/signup/")) {
      await page.getByText("개인정보 수집·이용 안내 자세히 보기").click();
    }

    const containers = page.getByRole("group", { name, exact: true });
    await expect(containers).toHaveCount(tableCount);
    for (const container of await containers.all()) {
      await expect(container).toHaveAttribute("tabindex", "0");
      await container.focus();
      await page.keyboard.press("ArrowRight");
      await expect
        .poll(() => container.evaluate((element) => element.scrollLeft))
        .toBeGreaterThan(0);
    }
  });
}

async function shrinkViewport(page: Page) {
  const size = page.viewportSize();
  if (!size) throw new Error("뷰포트 크기를 알 수 없습니다.");
  await page.setViewportSize({ width: size.width, height: SHORT_VIEWPORT_HEIGHT });
}

type Center = { x: number; y: number };

/**
 * 선택자에 맞는 첫 번째 요소를 화면 가운데로 가져온 뒤 중심 좌표를 돌려준다.
 * 스크롤 위치를 바꾸지 않고 누르려고 Playwright의 자동 스크롤 대신 마우스 좌표 클릭을 쓴다.
 */
async function bringToCenter(page: Page, selector: string): Promise<Center> {
  const center = await page.evaluate((target) => {
    const element = document.querySelector<HTMLElement>(target);
    if (!element) return null;
    element.scrollIntoView({ block: "center", inline: "nearest" });
    const rect = (element.closest("label") ?? element).getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, selector);
  if (!center) throw new Error(`요소를 찾지 못했습니다: ${selector}`);
  return center;
}

type ScrollSnapshot = { windowY: number; containers: number[] };

async function snapshot(page: Page): Promise<ScrollSnapshot> {
  return page.evaluate(() => {
    const containers = Array.from(document.querySelectorAll<HTMLElement>("*")).filter((element) => {
      const overflowY = getComputedStyle(element).overflowY;
      return (
        (overflowY === "auto" || overflowY === "scroll") &&
        element.scrollHeight > element.clientHeight + 1
      );
    });
    return { windowY: window.scrollY, containers: containers.map((element) => element.scrollTop) };
  });
}

async function expectScrollUnchanged(
  page: Page,
  selector: string,
  options: { comparesContainers: boolean } = { comparesContainers: true },
) {
  const center = await bringToCenter(page, selector);
  await page.waitForTimeout(100);
  const before = await snapshot(page);
  expect(before.windowY, "스크롤이 중간에 있어야 의미 있는 시험입니다").toBeGreaterThan(0);
  await page.mouse.click(center.x, center.y);
  await page.waitForTimeout(400);
  const after = await snapshot(page);
  expect(after.windowY).toBe(before.windowY);
  // 목록 자료가 바뀌는 컨트롤(보관 토글)은 스크롤 컨테이너 자체가 달라질 수 있어 window 위치만 본다.
  if (options.comparesContainers) {
    expect(after.containers.slice(0, before.containers.length)).toEqual(before.containers);
  }
}

test.describe("컨트롤을 눌러도 스크롤 위치가 유지된다", () => {
  test.beforeEach(async ({ page }) => {
    await fixMockClock(page);
    await useMockOfficeRole(page, "OWNER");
    await shrinkViewport(page);
  });

  test("방문 조율 만들기: 고객과 후보 매물 검색 결과", async ({ page }) => {
    await page.goto("/coordinations/new");
    await settle(page);
    await page.getByRole("combobox", { name: "고객 검색" }).fill("김수요");
    await expect(page.getByRole("listbox", { name: "고객 후보" })).toBeVisible();
    await expectScrollUnchanged(page, '[role="listbox"][aria-label="고객 후보"] [role="option"]');
    await page.getByRole("combobox", { name: "매물 검색" }).fill("국민대");
    await expect(page.getByRole("listbox", { name: "매물 후보" })).toBeVisible();
    await expectScrollUnchanged(page, '[role="listbox"][aria-label="매물 후보"] [role="option"]');
  });

  test("고객 목록: 선택 열 체크박스, 보관 토글", async ({ page }) => {
    await page.goto("/customers");
    await settle(page);
    await expectScrollUnchanged(page, 'input[type="checkbox"][aria-label$=" 선택"]');
    await expectScrollUnchanged(page, 'button[role="switch"]', { comparesContainers: false });
  });
});

test.describe("화면 맨 아래 요소가 잘리지 않는다", () => {
  test.beforeEach(async ({ page }) => {
    await fixMockClock(page);
    await useMockOfficeRole(page, "OWNER");
    await shrinkViewport(page);
  });

  async function scrollToEnd(page: Page) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(300);
  }

  async function expectFullyVisible(page: Page, selector: string) {
    const box = await page.evaluate((target) => {
      const element = document.querySelector(target);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, viewport: window.innerHeight };
    }, selector);
    if (!box) throw new Error(`${selector} 요소가 있어야 합니다`);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(box.viewport);
  }

  test("홈: 캘린더 날짜를 선택할 수 있고 문서 끝에서 아래 안내가 사라진다", async ({ page }) => {
    await page.setViewportSize({ width: page.viewportSize()?.width ?? 1280, height: 720 });
    await page.goto("/home");
    await settle(page);
    const hint = page.locator('[data-testid="more-below-hint"].fixed');
    await expect(hint).toHaveAttribute("data-visible", "true");
    const calendar = page.getByRole("region", { name: "캘린더" });
    const day = calendar.getByRole("button", { name: /1일 (방문|일정 없음)/ }).first();
    await day.click();
    const selectedDay = calendar.getByRole("heading", { name: /월 1일 일정$/ });
    await selectedDay.scrollIntoViewIfNeeded();
    await expect(selectedDay).toBeInViewport();
    await day.focus();
    await page.keyboard.press("ArrowRight");
    await expect(calendar.getByRole("button", { name: /^\d+월 2일 / })).toBeFocused();
    await expect(calendar.getByRole("heading", { name: /월 2일 일정$/ })).toBeVisible();
    await scrollToEnd(page);
    await expect(hint).toHaveAttribute("data-visible", "false");
  });

  test("홈: 지원 화면 폭에서 만기 카드의 수치가 카드 안에 남는다", async ({ page }, info) => {
    await page.goto("/home");
    await settle(page);
    const card = page.getByRole("link", { name: /계약 만기 D-90/ });
    for (const width of info.project.use.isMobile ? [390, 320] : [1024]) {
      await page.setViewportSize({ width, height: 768 });
      const cardBox = await card.boundingBox();
      const valueBox = await card.locator("span.text-primary").last().boundingBox();
      if (!cardBox || !valueBox) throw new Error("계약 만기 카드와 수치를 확인할 수 없습니다");
      expect(valueBox.y + valueBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height - 16);
    }
  });

  test("방문 조율 목록: 스크롤 끝에서 페이지 이동 줄 전체가 보인다", async ({ page }) => {
    await page.goto("/coordinations");
    await settle(page);
    await scrollToEnd(page);
    await expectFullyVisible(page, 'nav[aria-label$="페이지 이동"]');
  });

  test("방문 조율 만들기: 후보 목록은 목록 안에서 스크롤되고 고른 후보와 다음 안내가 겹치지 않는다", async ({
    page,
  }) => {
    // 후보가 목록 높이를 넘도록 검색 결과를 25건으로 늘린다(실제 응답의 한 줄을 복제해 모양을 그대로 쓴다).
    await page.route("**/api/properties/slice", async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { items: Array<Record<string, unknown>> };
      const base = body.items[0];
      if (!base) return route.fulfill({ response });
      const items = Array.from({ length: 25 }, (_, index) => ({
        ...base,
        propertyId: 9000 + index,
        name: `검색 후보 ${String(index + 1).padStart(2, "0")}`,
      }));
      return route.fulfill({ response, json: { ...body, items, hasNext: false } });
    });
    await page.goto("/coordinations/new");
    await settle(page);
    await page.getByRole("combobox", { name: "매물 검색" }).fill("아파트");
    const list = page.getByRole("listbox", { name: "매물 후보" });
    await expect(list).toBeVisible();
    await expect(list.getByRole("option")).toHaveCount(25);
    // 후보가 많아도 화면 전체를 늘리지 않고 목록 안에서 실제로 스크롤된다.
    const overflowY = await list.evaluate((element) => getComputedStyle(element).overflowY);
    expect(overflowY).toBe("auto");
    const scrollable = await list.evaluate(
      (element) => element.scrollHeight > element.clientHeight,
    );
    expect(scrollable).toBe(true);
    // 마지막 후보까지 목록 안에서 닿고, 목록 영역에서 잘리지 않는다.
    const last = list.getByRole("option").last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    const insideList = await page.evaluate(() => {
      const box = document.querySelector('[role="listbox"][aria-label="매물 후보"]');
      const options = box?.querySelectorAll('[role="option"]');
      const lastOption = options?.[options.length - 1];
      if (!box || !lastOption) return false;
      const boxRect = box.getBoundingClientRect();
      const rect = lastOption.getBoundingClientRect();
      return rect.top >= boxRect.top - 1 && rect.bottom <= boxRect.bottom + 1;
    });
    expect(insideList).toBe(true);
    await last.click();
    await expect(page.getByRole("list", { name: "선택한 후보 매물" })).toContainText(
      "검색 후보 25",
    );
    await list.getByRole("option").first().click();
    await page.keyboard.press("Escape");
    await expect(list).toBeHidden();
    const gap = await page.evaluate(() => {
      const chosen = document
        .querySelector('ul[aria-label="선택한 후보 매물"]')
        ?.getBoundingClientRect();
      const link = Array.from(document.querySelectorAll("a")).find(
        (element) => element.textContent?.trim() === "매물 등록하기",
      );
      if (!chosen || !link) return null;
      return link.getBoundingClientRect().top - chosen.bottom;
    });
    if (gap === null) throw new Error("고른 후보 목록 또는 매물 등록 안내를 찾지 못했습니다.");
    expect(gap).toBeGreaterThanOrEqual(8);
  });
});

test.describe("방문 가능 기간 입력", () => {
  test("방문 조율 만들기: 종료일 상한(오늘 + 30일)과 안내 문구가 같은 날짜를 가리킨다", async ({
    page,
  }) => {
    await fixMockClock(page);
    await useMockOfficeRole(page, "OWNER");
    await page.goto("/coordinations/new");
    await settle(page);
    const max = await page.getByLabel("방문 가능 종료일").getAttribute("max");
    expect(max).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await expect(
      page.getByText(
        `방문 가능 기간은 오늘부터 30일 안으로 정해 주세요. 종료일은 ${max}까지 고를 수 있습니다.`,
      ),
    ).toBeVisible();
  });
});
