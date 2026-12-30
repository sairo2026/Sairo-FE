import { expect, test, type Page } from "@playwright/test";
import { PROCESSING_OUTSOURCING_BODY } from "../src/shared/legal/documents/processing-outsourcing";
import { settle, useMockOfficeRole as mockOfficeRole } from "./support/app";

// 게시 원문을 그대로 넣어 좁은 화면과 큰 글자에서 고지가 잘리지 않는지 본다.
const LIST_START = PROCESSING_OUTSOURCING_BODY.lastIndexOf("### 수탁사 목록");
const STATUS = {
  enabled: true,
  open: true,
  customerEmailGateEnforced: false,
  restricted: false,
  canManage: true,
  current: {
    noticeVersion: "1.1",
    noticeBody: PROCESSING_OUTSOURCING_BODY.slice(0, LIST_START),
    noticeEffectiveAt: "2026-12-22T00:00:00+09:00",
    providerListVersion: "1.1",
    providerListBody: PROCESSING_OUTSOURCING_BODY.slice(LIST_START),
    providerListEffectiveAt: "2026-12-22T00:00:00+09:00",
  },
  copy: { version: "C3", status: "INTERNAL_CONFIRMED" },
  purposes: [
    {
      purposeCode: "SERVICE_INFRA",
      requirement: "REQUIRED",
      label: "시험용 필수 동의 문구",
      state: "NOT_CONSENTED",
      effective: false,
    },
  ],
};

/** 가로 스크롤 상자 밖에서 화면 오른쪽으로 넘친 본문 요소. 잘린 글자를 바로 찾도록 내용을 함께 돌려준다. */
function overflowing(page: Page): Promise<string[]> {
  return page.locator("main").evaluate((main) => {
    const isInsideScroller = (element: Element) => {
      for (let node = element.parentElement; node && node !== main; node = node.parentElement) {
        if (/auto|scroll/.test(getComputedStyle(node).overflowX)) return true;
      }
      return false;
    };
    return [
      ...main.querySelectorAll("h1, h2, h3, h4, h5, p, li, dt, dd, summary, label, button, a"),
    ]
      .filter((element) => {
        const box = element.getBoundingClientRect();
        const isVisible = box.width > 1 && box.height > 1;
        const isCut =
          box.right > document.documentElement.clientWidth + 1 ||
          (element.scrollWidth > element.clientWidth + 1 &&
            getComputedStyle(element).display !== "inline");
        return isVisible && isCut && !isInsideScroller(element);
      })
      .map((element) => `${element.tagName} ${(element.textContent ?? "").slice(0, 60)}`);
  });
}

/** 모의 서버의 기본값은 기능이 꺼진 상태라, 첫 화면이 열리기 전에 동의 상태와 이력 응답만 바꿔 둔다. */
async function serveStatus(page: Page, status: object) {
  await page.addInitScript((body) => {
    const original = window.fetch;
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      const path = "/api/offices/current/subprocessing-consent";
      if (url.pathname === path) return Promise.resolve(Response.json(body));
      if (url.pathname === `${path}/events`) return Promise.resolve(Response.json({ items: [] }));
      return original(input, init);
    };
  }, status);
}

async function openConsent(page: Page) {
  await mockOfficeRole(page, "OWNER");
  await serveStatus(page, STATUS);
  await page.goto("/privacy/subprocessing");
  await expect(page.getByRole("region", { name: "처리위탁 안내 본문" })).toBeVisible();
}

for (const [name, open] of [
  ["재위탁 동의", openConsent],
  ["공개 처리위탁 안내", (page: Page) => page.goto("/legal/processing-outsourcing")],
] as const) {
  // 글자 두 배는 1280px 화면을 200%로 키운 것과 같은 640px 폭에서 본다.
  for (const [condition, width, times] of [
    ["320px 화면", 320, 1],
    ["글자 200%", 640, 2],
  ] as const) {
    test(`${name}: ${condition}에서 본문이 잘리지 않는다`, async ({ page }) => {
      await page.setViewportSize({ width, height: 720 });
      await open(page);
      // 화면의 보안 정책이 새 <style>을 막으므로 요소에 직접 글자 크기를 준다. 기본값(125%)을 기준으로 곱한다.
      await page.evaluate((ratio) => {
        const root = document.documentElement;
        const size = parseFloat(getComputedStyle(root).fontSize) * ratio;
        root.style.setProperty("font-size", `${size}px`, "important");
      }, times);
      await settle(page);
      await expect(page.getByText("쉽게 보는 요약")).toBeVisible();
      await expect(page.locator("main")).toContainText("대한민국 밖에서 처리될 수 있습니다");
      // 빈 자리 표시로 바뀐 미완성 고지도 잡도록 실제로 채워진 상호와 목록 주소까지 본다.
      await expect(page.locator("main")).toContainText(
        "개인정보 처리 업무를 사이로(SAIRO)에 위탁합니다.",
      );
      await expect(page.locator("main")).toContainText("/legal/processing-outsourcing");
      await expect(page.locator("main")).not.toContainText(
        /\{[^}]*\}|확인 필요\]|현재 표시할 수 없음|시행일 미정/,
      );
      expect(await overflowing(page)).toEqual([]);
    });
  }
}

test("재위탁 동의: 좁은 화면의 표는 잘리는 열 없이 열 이름과 함께 세로로 보인다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openConsent(page);
  await settle(page);
  for (const name of ["처리위탁 안내", "수탁사 목록"]) {
    const region = page.getByRole("region", { name: `${name} 본문` });
    const hidden = await region.evaluate((element) => element.scrollHeight - element.clientHeight);
    expect(hidden, name).toBeLessThanOrEqual(1);
    const table = region.getByRole("table").first();
    await expect(table).toBeVisible();
    const overflow = await table.evaluate((element) => {
      const frame = element.parentElement as HTMLElement;
      return frame.scrollWidth - frame.clientWidth;
    });
    expect(overflow, name).toBeLessThanOrEqual(1);
    await expect(table.getByRole("columnheader")).not.toHaveCount(0);
    await expect(table.getByRole("rowheader", { name: "Cloudflare", exact: true })).toBeVisible();
  }
  await expect(
    page.getByText("처리 국가", { exact: true }).locator("visible=true").first(),
  ).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "시험용 필수 동의 문구" })).toBeEnabled();
});

test("홈: 제한 중에도 쓸 수 있는 업무 목록이 첫 화면을 다 차지하지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await mockOfficeRole(page, "OWNER");
  await serveStatus(page, { ...STATUS, restricted: true });
  await page.goto("/home");
  const notice = page.locator("[data-restricted='true']");
  await expect(notice.getByText("기존 링크로 받은 고객·승인자 응답")).toBeVisible();
  await settle(page);
  // 한 줄에 하나씩 세우면 열한 줄(220px 이상)이 된다.
  const height = await notice.getByRole("list").evaluate((list) => list.clientHeight);
  expect(height).toBeLessThanOrEqual(160);
  await expect(page.getByRole("link", { name: "동의 화면으로" })).toBeInViewport();
});
