import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { ensureWorld, loginAs } from "./support/journey-world";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";

/**
 * 자료 이전에서 연결하지 않은 업무정보 열(비고·급매·주차·수리 상태)이 사라지지 않고 '추가 정보'로 보존되는지,
 * 실제 BE와 실제 화면으로 확인한다. 합성 자료만 쓰고 격리 사무소에서만 돌린다.
 * 서버가 보존 기능(capabilities.extraInfo)을 아직 배포하지 않았다면 안전하게 건너뛴다.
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
const HEADERS = ["매물번호", "매물명", "비고", "급매", "주차", "수리 상태"];
const VALUES = [`P-${STAMP}`, NAME, "집주인과 협의 필요", "예", "2대 가능", "전체 리모델링"];
const PRESERVED = [
  "비고: 집주인과 협의 필요",
  "급매: 예",
  "주차: 2대 가능",
  "수리 상태: 전체 리모델링",
];
const BLOCK = "[이전 자료 원본 열]";

function evidence(name: string, detail: Record<string, unknown> = {}) {
  console.log(`SAIRO-EVIDENCE MIGRATION-PRESERVE ${name} ${JSON.stringify(detail)}`);
}

function csv(): Buffer {
  return Buffer.from([HEADERS.join(","), VALUES.join(",")].join("\r\n"), "utf-8");
}

/** 매물 CSV를 올리고 매핑 화면까지 간다. 서버가 반환한 batchId를 돌려준다. */
async function upload(page: Page, fileName: string) {
  await page.goto("/import");
  await page.getByLabel("이전할 자료").selectOption("PROPERTY");
  await page
    .locator("#import-file")
    .setInputFiles({ name: fileName, mimeType: "text/csv", buffer: csv() });
  const uploaded = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/import-batches",
    { timeout: 60_000 },
  );
  await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
  const response = await uploaded;
  return response;
}

async function openDetail(page: Page) {
  await page.goto(`/properties?keyword=${encodeURIComponent(NAME)}`);
  const link = page.locator("main a[href^='/properties/']", { hasText: NAME }).first();
  await expect(link).toBeVisible({ timeout: 30_000 });
  await link.click();
  await expect(page.getByText("내부 메모 (사무소 안에서만 보임)")).toBeVisible({ timeout: 30_000 });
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
    const uploadResponse = await upload(page, `preserve-${STAMP}.csv`);
    expect(uploadResponse.status()).toBeLessThan(300);
    const { batchId } = (await uploadResponse.json()) as { batchId: number };
    await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`), { timeout: 60_000 });

    const table = page.getByRole("table", { name: "원본 열과 사이로 항목 연결" });
    await expect(table).toBeVisible({ timeout: 60_000 });
    const memoSelect = page.getByLabel("비고 열에 연결할 사이로 항목");
    const supportsPreserve =
      (await memoSelect.locator("option", { hasText: "추가 정보로 보존" }).count()) > 0;
    evidence("서버 보존 기능", { supportsPreserve });
    test.skip(!supportsPreserve, "BE에 보존 기능 없음");

    // 추천 점수는 퍼센트로 보이지 않고, 상태는 말로 보인다.
    await expect(table).not.toContainText(/\d+\s*%/);
    await expect(page.getByText(/자동 추천|직접 확인 필요|연결 완료/).first()).toBeVisible();
    // 서버가 이름으로 알아본 열은 추천 항목이 들어가고, 연결하지 않은 열은 기본으로 '추가 정보로 보존'이다.
    // '비고'는 서버가 메모 후보로 약하게 추천할 수 있어(직접 확인 필요) 기본값을 기록만 하고, 아래에서 보존으로 바꾼다.
    const defaults: Record<string, string> = {};
    for (const column of ["매물번호", "매물명", "비고", "급매", "주차", "수리 상태"]) {
      defaults[column] = await page.getByLabel(`${column} 열에 연결할 사이로 항목`).inputValue();
    }
    evidence("매핑 화면 기본값", defaults);
    for (const column of ["급매", "주차", "수리 상태"]) {
      expect(defaults[column]).toBe("EXTRA_INFO");
    }
    await memoSelect.selectOption("EXTRA_INFO");
    evidence("매핑 화면", { noPercent: true });

    await page.getByLabel("원본 시스템 이름").fill(`preserve-${STAMP}`);
    const mapped = page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        new URL(r.url()).pathname === `/api/import-batches/${batchId}/mapping`,
      { timeout: 60_000 },
    );
    await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
    const mappedResponse = await mapped;
    expect(mappedResponse.status()).toBe(200);
    await expect(page.getByRole("cell", { name: "2행", exact: true })).toBeVisible({
      timeout: 60_000,
    });

    // 미리보기 행이 서버 검사에서 막히면 실행 버튼이 꺼지므로, 막힌 이유를 증거로 남기고 실행 가능 여부를 먼저 확인한다.
    const previewRow = page
      .getByRole("table", { name: "미리보기 행" })
      .getByRole("row", { name: /2행/ });
    evidence("미리보기 행", { text: (await previewRow.innerText()).replace(/\s+/g, " ") });
    await expect(page.getByRole("button", { name: "이전 실행" })).toBeEnabled();
    await page.getByRole("button", { name: "이전 실행" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();

    const result = page.getByRole("region", { name: "추가 정보 보존 현황" });
    await expect(result).toBeVisible({ timeout: 120_000 });
    for (const column of ["비고", "급매", "주차", "수리 상태"]) {
      await expect(result).toContainText(column);
    }
    await expect(result).toContainText("원본의 업무정보를 모두 이전했습니다");
    await expect(page.getByText("성공").first()).toBeVisible();
    evidence("결과 화면", { complete: true });

    await openDetail(page);
    const body = page.locator("main");
    await expect(body).toContainText(BLOCK);
    for (const line of PRESERVED) await expect(body).toContainText(line);
    evidence("매물 상세 메모", { lines: PRESERVED.length });
  } finally {
    await context.close();
  }
});

test("같은 파일을 다시 이전하면 중복으로 처리되고 기존 메모는 그대로다", async ({
  browser,
  request,
}) => {
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    await openDetail(page);
    const before = await page.locator("main").innerText();
    const blocks = before.split(BLOCK).length - 1;
    test.skip(blocks === 0, "앞 시나리오가 보존하지 않았다(BE에 보존 기능 없음)");
    expect(blocks).toBe(1);

    const uploadResponse = await upload(page, `preserve-again-${STAMP}.csv`);
    if (uploadResponse.status() >= 300) {
      // 같은 파일을 서버가 업로드 단계에서 거절하는 규칙이면 화면이 알려 주고 아무것도 바뀌지 않는다.
      await expect(page.getByRole("alert").first()).toBeVisible();
      evidence("재업로드", { rejectedAtUpload: uploadResponse.status() });
    } else {
      const { batchId } = (await uploadResponse.json()) as { batchId: number };
      await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`), { timeout: 60_000 });
      await expect(page.getByRole("table", { name: "원본 열과 사이로 항목 연결" })).toBeVisible({
        timeout: 60_000,
      });
      await page.getByLabel("원본 시스템 이름").fill(`preserve-again-${STAMP}`);
      await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
      await expect(page.getByRole("cell", { name: "2행", exact: true })).toBeVisible({
        timeout: 60_000,
      });
      // 같은 매물은 새로 만들지 않고 중복으로 건너뛴다(기존 메모를 덮어쓰지 않는다).
      await expect(page.getByText(/중복/).first()).toBeVisible();
      evidence("재업로드 미리보기", { duplicateShown: true });
    }

    await openDetail(page);
    const after = await page.locator("main").innerText();
    expect(after.split(BLOCK).length - 1).toBe(1);
    for (const line of PRESERVED) expect(after).toContain(line);
  } finally {
    await context.close();
  }
});
