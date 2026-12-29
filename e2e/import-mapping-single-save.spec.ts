import { expect, test, type Page } from "@playwright/test";
import { useMockOfficeRole } from "./support/app";

// SD-088: 매핑 저장은 서버가 CSV를 다시 읽고 매핑 버전을 새로 만드는 무거운 요청이다.
// 실제 브라우저 입력(더블 클릭, 터치 두 번, Enter 누른 채 유지)에서 같은 저장이 한 번만 나가는지 본다.
// 모의 서버의 저장은 지연 없이 끝나므로 "처리가 빨리 끝난 뒤 들어온 두 번째 입력" 경로를 그대로 지난다.

test.beforeEach(async ({ page }) => {
  await useMockOfficeRole(page, "OWNER");
});

const MAPPING_PATH = /\/api\/import-batches\/302\/mapping$/;
const BATCH_PATH = /\/api\/import-batches\/302$/;

function recordRequests(page: Page) {
  const puts: string[] = [];
  const batchGets: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "PUT" && MAPPING_PATH.test(path)) {
      puts.push(request.headers()["if-match"] ?? "");
    }
    if (request.method() === "GET" && BATCH_PATH.test(path)) batchGets.push(path);
  });
  return { puts, batchGets };
}

async function openMapping(page: Page) {
  await page.goto("/import/302");
  const source = page.getByLabel(/원본 시스템 이름/);
  await expect(source).toBeEnabled();
  await source.fill("양셀-2026");
  return page.getByRole("button", { name: "매핑 확정하고 미리보기" });
}

async function expectPreview(page: Page) {
  await expect(page.getByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.")).toBeVisible();
}

/** 늦게 도착한 요청까지 세도록 잠시 기다린다. */
async function quiet(page: Page) {
  await page.waitForTimeout(800);
}

test("매핑 확정 버튼을 더블 클릭해도 저장 요청은 한 번이다", async ({ page }) => {
  const seen = recordRequests(page);
  const confirm = await openMapping(page);
  await confirm.dblclick();
  await expectPreview(page);
  await quiet(page);
  expect(seen.puts).toEqual(["1"]);
});

test("저장이 끝난 뒤 Enter를 누른 채 두어도 같은 저장은 다시 나가지 않는다", async ({ page }) => {
  const seen = recordRequests(page);
  const confirm = await openMapping(page);
  await confirm.click();
  await expectPreview(page);
  await expect(confirm).not.toHaveAttribute("aria-busy", "true");
  // 첫 Enter는 별도 입력이다. 클릭 직후의 300ms 잠금이 풀린 다음 자동 반복을 시험한다.
  await page.waitForTimeout(350);
  const batchGetsBefore = seen.batchGets.length;

  await confirm.focus();
  const versionCheck = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" &&
      BATCH_PATH.test(new URL(response.url()).pathname) &&
      response.ok(),
  );
  // 같은 키를 떼지 않고 다시 누르면 브라우저는 자동 반복(repeat) 입력으로 보낸다.
  await page.keyboard.down("Enter");
  await versionCheck;
  await page.waitForTimeout(350);
  await page.keyboard.down("Enter");
  await page.waitForTimeout(350);
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(page.getByText("매핑을 저장했습니다. 미리보기를 확인해 주세요.")).toBeVisible();
  await quiet(page);

  // 같은 내용은 서버 버전을 확인만 하고 다시 저장하지 않는다. 미리보기 단계는 그대로다.
  expect(seen.puts).toEqual(["1"]);
  expect(seen.batchGets).toHaveLength(batchGetsBefore + 1);
  await expectPreview(page);
  await expect(page.getByRole("button", { name: "가져오기 실행" })).toBeEnabled();
});

test("저장이 끝난 직후 더블 클릭이 다시 와도 같은 저장은 다시 나가지 않는다", async ({ page }) => {
  const seen = recordRequests(page);
  const confirm = await openMapping(page);
  await confirm.click();
  await expectPreview(page);
  await expect(confirm).not.toHaveAttribute("aria-busy", "true");
  await confirm.dblclick();
  await expect(page.getByText("매핑을 저장했습니다. 미리보기를 확인해 주세요.")).toBeVisible();
  await quiet(page);
  expect(seen.puts).toEqual(["1"]);
});

test("터치 화면에서 매핑 확정을 두 번 빠르게 눌러도 저장 요청은 한 번이다", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "터치 입력은 모바일 프로젝트에서만 확인한다");
  const seen = recordRequests(page);
  const confirm = await openMapping(page);
  await confirm.tap();
  await confirm.tap();
  await expectPreview(page);
  await quiet(page);
  expect(seen.puts).toEqual(["1"]);
});
