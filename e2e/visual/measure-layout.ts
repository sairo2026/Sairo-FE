import type { Page } from "@playwright/test";

const viewports = [
  { width: 2560, height: 1440 },
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 320, height: 720 },
];

export async function measureLayout(page: Page) {
  const layouts = [];
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    layouts.push(
      await page.evaluate((requested) => {
        const root = document.documentElement;
        const main = document.querySelector("main");
        const heading = main?.querySelector("h1") ?? document.querySelector("h1");
        const content = main?.getBoundingClientRect();
        const title = heading && getComputedStyle(heading);
        let controls = 0;
        let controlsBelow32px = 0;
        let clippedHeadings = 0;

        for (const control of document.querySelectorAll("button, input, select, textarea")) {
          const bounds = control.getBoundingClientRect();
          if (
            bounds.width <= 1 ||
            bounds.height <= 1 ||
            getComputedStyle(control).visibility === "hidden"
          ) {
            continue;
          }
          controls += 1;
          if (Math.min(bounds.width, bounds.height) < 32) controlsBelow32px += 1;
        }

        for (const element of document.querySelectorAll("h1, h2, h3")) {
          // 스크린리더 전용 제목은 화면에 보이는 글자 잘림에 포함하지 않는다.
          const bounds = element.getBoundingClientRect();
          if (bounds.width <= 1 || bounds.height <= 1) continue;
          const style = getComputedStyle(element);
          if (
            /hidden|clip/.test(style.overflowX) &&
            element.scrollWidth > element.clientWidth + 1
          ) {
            clippedHeadings += 1;
          }
        }

        return {
          requested,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          clientWidth: root.clientWidth,
          scrollWidth: root.scrollWidth,
          scrollHeight: root.scrollHeight,
          pathname: window.location.pathname,
          mainWidth: content?.width ?? null,
          mainLeft: content?.left ?? null,
          mainRightGap: content ? root.clientWidth - content.right : null,
          mainBottomGap: content ? root.scrollHeight - (content.bottom + window.scrollY) : null,
          headingType: title
            ? { size: title.fontSize, weight: title.fontWeight, lineHeight: title.lineHeight }
            : null,
          controls,
          controlsBelow32px,
          clippedHeadings,
        };
      }, viewport),
    );
  }
  return layouts;
}
