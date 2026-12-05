import { expect, test } from "@playwright/test";
import { settle, useMockOfficeRole } from "./support/app";

const desktop = [
  { width: 2560, height: 1440 },
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1366, height: 768 },
  { width: 1280, height: 800 },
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
    const layout = await top.evaluate((list) => ({
      columns: getComputedStyle(list).gridTemplateColumns.split(" ").length,
      bodyWidth: document.documentElement.scrollWidth,
      viewportWidth: document.documentElement.clientWidth,
    }));
    expect(layout.columns).toBe(viewport.width >= 1024 ? 5 : 2);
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
      control: page.getByPlaceholder("매물명, 주소 또는 연결 고객명을 입력해 주세요."),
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
