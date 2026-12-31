import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";

/**
 * 자료 이전에서 연결하지 않은 업무정보 열(비고·급매·주차·수리 상태)이 사라지지 않고 '추가 정보'로 보존되는지,
 * 실제 BE와 실제 화면으로 확인한다. 합성 자료만 쓰고 격리 사무소에서만 돌린다.
 * 이 검증은 E2E_VERIFY_MIGRATION_PRESERVE=1 로 명시했을 때만 돈다. 켠 실행에서는 서버에 보존 기능이 없거나
 * 보존 결과가 비어 있으면 건너뛰지 않고 실패한다.
 */
test.skip(
  process.env.E2E_VERIFY_MIGRATION_PRESERVE !== "1",
  "E2E_VERIFY_MIGRATION_PRESERVE=1 이 필요하다",
);
test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 30_000, navigationTimeout: 60_000 });

// 13자리 숫자(Date.now())는 서버가 주민번호·계좌번호로 보고 값을 가려 행을 막으므로, 짧은 36진수 표식을 쓴다.
const STAMP = Date.now().toString(36);
const NAME = `해든빌 보존시험 ${STAMP}`;
// 같은 매물을 중복으로 알아보려면 사무소·원본 시스템 이름·자료 유형·원본 ID가 모두 같아야 한다.
const SOURCE_SYSTEM = `preserve-${STAMP}`;
const HEADERS = ["매물번호", "매물명", "비고", "급매", "주차", "수리 상태"];
const VALUES = [`P-${STAMP}`, NAME, "집주인과 협의 필요", "예", "2대 가능", "전체 리모델링"];
const PRESERVED = [
  "비고: 집주인과 협의 필요",
  "급매: 예",
  "주차: 2대 가능",
  "수리 상태: 전체 리모델링",
];
const BLOCK = "[이전 자료 원본 열]";
const MAPPING_TABLE = "원본 열과 사이로 항목 연결";

/** 앞 시나리오가 만든 매물. 재이전 시험이 같은 매물의 메모를 전문으로 비교한다. */
const created: { propertyId: number; memo: string } = { propertyId: 0, memo: "" };

function evidence(name: string, detail: Record<string, unknown> = {}) {
  console.log(`SAIRO-EVIDENCE MIGRATION-PRESERVE ${name} ${JSON.stringify(detail)}`);
}

function csv(): Buffer {
  return Buffer.from([HEADERS.join(","), VALUES.join(",")].join("\r\n"), "utf-8");
}

/** 매물 CSV를 올리고 업로드 응답을 돌려준다. */
async function upload(page: Page, fileName: string) {
  await page.goto("/import");
  await page.getByLabel("가져올 자료").selectOption("PROPERTY");
  await page
    .locator("#import-file")
    .setInputFiles({ name: fileName, mimeType: "text/csv", buffer: csv() });
  const uploaded = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/import-batches",
    { timeout: 60_000 },
  );
  await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
  return uploaded;
}

/** 업로드가 성공해야 하고, 서버가 준 batchId의 매핑 화면까지 가야 한다. */
async function uploadToMapping(page: Page, fileName: string) {
  const response = await upload(page, fileName);
  expect(response.status()).toBeLessThan(300);
  const { batchId } = (await response.json()) as { batchId: number };
  await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`), { timeout: 60_000 });
  const table = page.getByRole("table", { name: MAPPING_TABLE });
  await expect(table).toBeVisible({ timeout: 60_000 });
  return { batchId, table };
}

/** 매핑을 확정하고 미리보기의 2행(CSV 첫 데이터 줄)이 보일 때까지 기다린다. */
async function confirmMapping(page: Page, batchId: number) {
  await page.getByLabel("원본 시스템 이름").fill(SOURCE_SYSTEM);
  const mapped = page.waitForResponse(
    (r) =>
      r.request().method() === "PUT" &&
      new URL(r.url()).pathname === `/api/import-batches/${batchId}/mapping`,
    { timeout: 60_000 },
  );
  await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
  expect((await mapped).status()).toBe(200);
  const row = page.getByRole("table", { name: "미리보기 행" }).getByRole("row", { name: /2행/ });
  await expect(row).toBeVisible({ timeout: 60_000 });
  return row;
}

/** 미리보기 요약 칸(dt 이름 → dd 숫자)의 값. */
async function summaryCount(page: Page, label: string): Promise<number> {
  const value = page
    .locator("dt")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator("xpath=following-sibling::dd");
  await expect(value).toHaveCount(1);
  return Number((await value.innerText()).trim());
}

async function openDetail(page: Page) {
  await page.goto(`/properties?keyword=${encodeURIComponent(NAME)}`);
  const links = page.locator("main a[href^='/properties/']", { hasText: NAME });
  await expect(links.first()).toBeVisible({ timeout: 30_000 });
  // 같은 이름의 매물이 하나만 있어야 한다(재이전이 새 매물을 만들지 않았다).
  await expect(links).toHaveCount(1);
  await links.first().click();
  await expect(page.getByText("내부 메모 (사무소 안에서만 보임)")).toBeVisible({ timeout: 30_000 });
  const id = Number(new URL(page.url()).pathname.split("/").pop());
  expect(Number.isInteger(id) && id > 0).toBe(true);
  return id;
}

/** 서버가 저장한 메모 전문. */
async function readMemo(page: Page, propertyId: number): Promise<string> {
  const result = await pageApi<{ memo: string | null }>(
    page,
    "GET",
    `/api/properties/${propertyId}`,
  );
  expect(result.status).toBe(200);
  return result.body.memo ?? "";
}

test("연결하지 않은 열은 추가 정보로 보존되고 결과·매물 상세에서 원본 열 이름과 함께 보인다", async ({
  browser,
  request,
}) => {
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    await ensureSubprocessingConsent(
      page,
      browser,
      request,
      `P${STAMP.slice(-5)}`,
      (step, status) => evidence(`consent ${step}`, { status }),
    );
    await page.goto("/import");
    const simple = page.getByRole("link", { name: /고객·매물 간편 양식/ });
    await expect(simple).toBeVisible();
    const [blank] = await Promise.all([page.waitForEvent("download"), simple.click()]);
    expect(blank.suggestedFilename()).toBe("SAIRO_고객_매물_간편.xlsx");
    expect(
      (await readFile(await blank.path())).equals(await readFile("public/import-simple.xlsx")),
    ).toBe(true);
    await expect(simple).toBeInViewport();
    const downloaded = page.waitForEvent("download");
    await page.getByRole("link", { name: /고객·매물 빈 양식/ }).click();
    const file = await downloaded;
    expect(file.suggestedFilename()).toBe("SAIRO_고객_매물_입력양식.xlsx");
    const bytes = await readFile(await file.path());
    expect(bytes.equals(await readFile("public/import-template.xlsx"))).toBe(true);
    evidence("두 시트 입력 양식 다운로드", { sameBytes: true });
    const { batchId, table } = await uploadToMapping(page, `preserve-${STAMP}.csv`);

    // 보존 기능이 없는 서버라면 이 시험은 실패해야 한다(건너뛰지 않는다).
    const memoSelect = page.getByLabel("비고 열에 연결할 사이로 항목");
    await expect(memoSelect.locator("option", { hasText: "추가 정보로 보존" })).toHaveCount(1);
    evidence("서버 보존 기능", { supportsPreserve: true });

    // 추천 점수는 퍼센트로 보이지 않고, 상태는 말로 보인다.
    await expect(table).not.toContainText(/\d+\s*%/);
    // 서버가 이름으로 알아본 열은 추천 항목이 들어가고, 연결하지 않은 열은 기본으로 '추가 정보로 보존'이다.
    // '비고'는 서버가 메모 후보로 약하게 추천할 수 있어(직접 확인 필요) 기본값을 기록만 하고, 아래에서 보존으로 바꾼다.
    const defaults: Record<string, string> = {};
    for (const column of HEADERS) {
      defaults[column] = await page.getByLabel(`${column} 열에 연결할 사이로 항목`).inputValue();
    }
    evidence("매핑 화면 기본값", defaults);
    expect(defaults["매물번호"]).toBe("propertySourceId");
    expect(defaults["매물명"]).toBe("propertyName");
    for (const column of ["급매", "주차", "수리 상태"]) {
      expect(defaults[column]).toBe("EXTRA_INFO");
      await expect(table.getByRole("row", { name: new RegExp(column) })).toContainText(
        "추가 정보로 보존",
      );
    }
    await memoSelect.selectOption("EXTRA_INFO");
    await expect(table.getByRole("row", { name: /비고/ })).toContainText("추가 정보로 보존");

    const row = await confirmMapping(page, batchId);
    await expect(row).toContainText("새로 만듦");
    await expect(row).toContainText("문제 없음");
    for (const line of PRESERVED) await expect(row).toContainText(line);
    expect(await summaryCount(page, "행 수")).toBe(1);
    expect(await summaryCount(page, "오류 행")).toBe(0);
    expect(await summaryCount(page, "새로 만들 행")).toBe(1);
    expect(await summaryCount(page, "중복 제외")).toBe(0);
    evidence("미리보기", { rows: 1, newRows: 1 });

    await expect(page.getByRole("button", { name: "가져오기 실행" })).toBeEnabled();
    await page.getByRole("button", { name: "가져오기 실행" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();

    const result = page.getByRole("region", { name: "추가 정보 보존 현황" });
    await expect(result).toBeVisible({ timeout: 120_000 });
    await expect(page.getByText(/전체 1건 중 성공 1건, 실패 0건/)).toBeVisible({ timeout: 60_000 });
    for (const column of HEADERS) {
      await expect(
        result.locator("li").filter({ hasText: new RegExp(`^${column}:`) }),
      ).toContainText("값이 있는 1행 중 1행 보존");
    }
    await expect(result).toContainText("원본의 업무정보를 모두 가져왔습니다");
    evidence("결과 화면", { complete: true });

    created.propertyId = await openDetail(page);
    created.memo = await readMemo(page, created.propertyId);
    // 보존 블록이 정확히 하나이고, 원본 열 이름과 값이 모두 들어 있어야 한다.
    expect(created.memo.split(BLOCK).length - 1).toBe(1);
    for (const line of PRESERVED) expect(created.memo).toContain(line);
    const body = page.locator("main");
    await expect(body).toContainText(BLOCK);
    for (const line of PRESERVED) await expect(body).toContainText(line);
    evidence("매물 상세 메모", { lines: PRESERVED.length, propertyId: created.propertyId });
  } finally {
    await context.close();
  }
});

test("같은 파일을 같은 원본 시스템 이름으로 다시 가져오면 이미 가져옴으로 제외되고 기존 메모는 그대로다", async ({
  browser,
  request,
}) => {
  // 앞 시나리오가 실패했다면 직렬 실행이 이 시험을 건너뛰고, 여기까지 왔는데 매물이 없으면 실패다.
  expect(created.propertyId).toBeGreaterThan(0);
  expect(created.memo.split(BLOCK).length - 1).toBe(1);
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    const { batchId } = await uploadToMapping(page, `preserve-again-${STAMP}.csv`);
    await page.getByLabel("비고 열에 연결할 사이로 항목").selectOption("EXTRA_INFO");
    const row = await confirmMapping(page, batchId);

    // 원본 ID가 이미 가져온 매물과 같으므로 서버가 '이미 가져옴'으로 판정해야 한다.
    await expect(row).toContainText("이미 가져옴");
    expect(await summaryCount(page, "행 수")).toBe(1);
    expect(await summaryCount(page, "오류 행")).toBe(0);
    expect(await summaryCount(page, "새로 만들 행")).toBe(0);
    expect(await summaryCount(page, "중복 제외")).toBe(1);
    // 새로 가져올 행이 없으면 실행할 수 없다.
    await expect(page.getByRole("button", { name: "가져오기 실행" })).toBeDisabled();
    await expect(page.getByText(/새로 가져올 행이 없어 실행할 수 없습니다/)).toBeVisible();
    evidence("재이전 미리보기", { alreadyImported: 1, newRows: 0 });

    // 같은 매물이 그대로 하나이고 메모 전문이 처음과 같다.
    const propertyId = await openDetail(page);
    expect(propertyId).toBe(created.propertyId);
    expect(await readMemo(page, propertyId)).toBe(created.memo);
    evidence("재이전 후 메모", { unchanged: true, propertyId });
  } finally {
    await context.close();
  }
});
