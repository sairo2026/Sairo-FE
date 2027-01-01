import { expect, test } from "@playwright/test";
import { settle, useMockOfficeRole } from "./support/app";

const desktop = [
  { width: 2560, height: 1440 },
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
  { width: 1280, height: 800 },
  { width: 1200, height: 800 },
  { width: 1024, height: 768 },
];
const narrow = [
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 720 },
];

test("홈은 지원 화면에서 잘림 없이 방문 현황의 실제 9개 필터를 표시한다", async ({
  page,
}, info) => {
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/home");
  await settle(page);
  const region = page.getByRole("region", { name: "방문 조율 현황" });
  const taskLink = page.getByRole("link", { name: "업무 전체 보기" });
  const top = region.getByRole("list", { name: "조율 중" });
  const bottom = region.getByRole("list", { name: "조율 끝" });
  await expect(top.getByRole("link")).toHaveCount(5);
  await expect(bottom.getByRole("link")).toHaveCount(4);
  for (const viewport of info.project.use.isMobile ? narrow : desktop) {
    await page.setViewportSize(viewport);
    const layout = await page.evaluate(() => {
      const box = (selector: string) => {
        const rect = document.querySelector(selector)?.getBoundingClientRect() ?? new DOMRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      };
      const status = document.querySelector('[aria-labelledby="home-status"]') ?? document.body;
      const clipped = [...status.querySelectorAll("a")].filter(
        (link) =>
          link.scrollWidth > link.clientWidth + 1 ||
          link.getBoundingClientRect().right > status.getBoundingClientRect().right + 1,
      ).length;
      return {
        tasks: box('[aria-labelledby="home-tasks"]'),
        status: box('[aria-labelledby="home-status"]'),
        calendar: box('[aria-labelledby="home-calendar"]'),
        clipped,
        bodyWidth: document.documentElement.scrollWidth,
        viewportWidth: document.documentElement.clientWidth,
      };
    });
    const statusWidth = layout.status.right - layout.status.left;
    const calendarWidth = layout.calendar.right - layout.calendar.left;
    // 방문 조율 현황과 캘린더는 같은 열에서 실제 가로 폭이 같고, 현황이 캘린더 위에 있다.
    expect(Math.abs(statusWidth - calendarWidth)).toBeLessThanOrEqual(1);
    expect(Math.abs(layout.status.left - layout.calendar.left)).toBeLessThanOrEqual(1);
    expect(layout.status.bottom).toBeLessThanOrEqual(layout.calendar.top + 1);
    expect(layout.clipped).toBe(0);
    if (viewport.width >= 1200) {
      // 넓은 화면: 왼쪽 오늘 업무, 오른쪽 위 방문 조율 현황과 아래 캘린더.
      expect(layout.tasks.right).toBeLessThanOrEqual(layout.status.left);
      expect(Math.abs(layout.tasks.top - layout.status.top)).toBeLessThanOrEqual(1);
      // 오늘 업무는 기존 같은 폭 분할(1:1)보다 조금 넓다.
      expect(layout.tasks.right - layout.tasks.left).toBeGreaterThan(statusWidth);
      expect(layout.tasks.right - layout.tasks.left).toBeLessThanOrEqual(statusWidth * 1.4);
    } else {
      // 좁은 화면: 세로로 쌓이고 방문 조율 현황이 전체 폭 하단 카드로 떨어지지 않는다.
      expect(layout.tasks.bottom).toBeLessThanOrEqual(layout.status.top + 1);
    }
    expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
    expect(await taskLink.evaluate((link) => link.getBoundingClientRect().height)).toBe(40);
  }
  await taskLink.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/tasks$/);
});

test("입력창과 검색창의 안쪽 위를 눌러도 바로 입력할 수 있다", async ({ page }, info) => {
  await useMockOfficeRole(page, "OWNER");
  const fields = [
    { path: "/properties/new", control: page.getByRole("textbox", { name: /^매물명/ }) },
    {
      path: "/properties",
      control: page.getByRole("searchbox", { name: "매물 검색" }),
    },
    { path: "/contracts", control: page.getByPlaceholder("당사자 이름") },
  ];

  for (const { path, control } of fields) {
    await page.goto(path);
    await settle(page);
    const frame = control.locator("..");
    const viewports = info.project.use.isMobile ? narrow.slice(1) : [{ width: 1440, height: 900 }];
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      await frame.scrollIntoViewIfNeeded();
      const fieldBox = await control.boundingBox();
      const frameBox = await frame.boundingBox();
      expect(fieldBox).not.toBeNull();
      expect(frameBox).not.toBeNull();
      if (!fieldBox || !frameBox) throw new Error(`입력창 위치를 확인할 수 없음: ${path}`);
      expect(fieldBox.height).toBeGreaterThanOrEqual(32);
      await control.blur();
      await page.mouse.click(fieldBox.x + fieldBox.width / 2, frameBox.y + 4);
      await expect(control).toBeFocused();
    }
  }
});

test("매물 등록의 사진과 등록 확인은 큰 화면에서 따라오며 좁은 화면에서는 폼 아래에 놓인다", async ({
  page,
}, info) => {
  await useMockOfficeRole(page, "OWNER");
  await page.setViewportSize(
    info.project.use.isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  );
  await page.goto("/properties/new");
  await settle(page);
  const controls = page.getByRole("complementary", { name: "사진 및 등록 전 확인" });
  await expect(controls.getByLabel("사진 파일 선택")).toBeAttached();
  await expect(controls.getByRole("button", { name: "활성 등록", exact: true })).toBeVisible();
  const mobile = Boolean(info.project.use.isMobile);
  const input = page.getByRole("textbox", { name: /^매물명/ });
  const initial = await controls.evaluate((element) => ({
    top: element.getBoundingClientRect().top,
    position: getComputedStyle(element).position,
  }));
  expect(initial.position).toBe(mobile ? "static" : "sticky");
  if (mobile) {
    const firstField = await input.boundingBox();
    expect(initial.top).toBeGreaterThan(firstField?.y ?? 0);
  } else {
    await page.evaluate(() => window.scrollTo(0, 520));
    await expect
      .poll(() => controls.evaluate((el) => Math.round(el.getBoundingClientRect().top)))
      .toBe(96);
    await expect(controls.getByRole("heading", { name: "등록 전 확인" })).toBeInViewport();
  }
});

test("작은 화면에서도 고객과 매물 검색 안내와 검색 버튼이 한 줄에 보인다", async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
  await page.setViewportSize({ width: 320, height: 720 });
  for (const [url, name, hint] of [
    ["/customers", "고객 검색", "이름·연락처"],
    ["/properties", "매물 검색", "매물·건물·주소·고객"],
  ] as const) {
    await page.goto(url);
    await settle(page);
    const input = page.getByRole("searchbox", { name });
    await expect(input).toHaveAttribute("placeholder", hint);
    const box = await input.evaluate(async (element: HTMLInputElement) => {
      await document.fonts.ready;
      const font = getComputedStyle(element, "::placeholder");
      const span = document.createElement("span");
      span.style.position = "absolute";
      span.style.whiteSpace = "pre";
      span.style.fontFamily = font.fontFamily;
      span.style.fontSize = font.fontSize;
      span.style.fontWeight = font.fontWeight;
      span.style.letterSpacing = font.letterSpacing;
      span.textContent = element.placeholder;
      document.body.append(span);
      const width = span.getBoundingClientRect().width;
      span.remove();
      const button = element.form?.querySelector("button")?.getBoundingClientRect();
      if (!button) throw new Error("검색 버튼이 없습니다.");
      const rect = element.getBoundingClientRect();
      return {
        width,
        space: element.clientWidth,
        left: rect.left,
        right: button.right,
        viewport: document.documentElement.clientWidth,
        sameLine: button.top < rect.bottom && button.bottom > rect.top,
      };
    });
    expect(box.width).toBeGreaterThan(0);
    expect(box.width).toBeLessThanOrEqual(box.space);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(box.viewport);
    expect(box.sameLine).toBe(true);
  }
});
