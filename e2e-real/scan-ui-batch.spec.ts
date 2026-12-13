import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { FRONT_ORIGIN } from "./support/env";
import { openPublicPage, pageApi, PASSWORD } from "./support/flows";
import { ensureWorld } from "./support/journey-world";
import { expect, test } from "./support/test";

test("로컬 장부에서 확인한 두 행을 격리 BE에 한 묶음으로 저장한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  const world = await ensureWorld(browser, request);
  const localOrigin = FRONT_ORIGIN.replace("localhost", "127.0.0.1");
  const { context, page } = await openPublicPage(browser, localOrigin);
  const prefix = `합성장부-${randomUUID().slice(0, 8)}`;
  const root = join(process.cwd(), "e2e", "fixtures", "scan");
  const importPath = "/api/import-batches";
  let uploads = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === importPath) uploads++;
  });
  try {
    // Use the exact origin bound by the operator launcher and its own server session.
    await page.goto(`${localOrigin}/coming-soon`);
    expect((await pageApi(page, "GET", "/api/terms?context=SIGNUP")).status).toBe(200);
    const login = await pageApi(page, "POST", "/api/auth/login", {
      email: world.a.owner.email,
      password: PASSWORD,
    });
    expect(login.status).toBe(200);
    const office = await pageApi<{ officeId: number }>(page, "GET", "/api/offices/current");
    expect(office.status).toBe(200);
    expect(office.body.officeId).toBe(world.a.officeId);
    await page.goto(`${localOrigin}/import/scan`);
    const scanFiles = page.getByTestId("scan-files");
    await expect(scanFiles).toBeAttached({ timeout: 60_000 });
    await scanFiles.setInputFiles(join(root, "source", "001.png"));
    await expect(page.getByText("1/1개 파일 확인 완료")).toBeVisible();
    const fixture = join(root, "review-v2", "synthetic-review.jsonl");
    const validLine = (await readFile(fixture, "utf8")).split("\n")[0];
    if (!validLine) throw new Error("Missing synthetic first OCR page");
    const beyondSource = JSON.stringify({ ...JSON.parse(validLine), number: 4 });
    const ocr = page.getByTestId("ocr-result");
    await ocr.setInputFiles({
      name: "inconsistent-synthetic.jsonl",
      mimeType: "application/x-ndjson",
      buffer: Buffer.from([validLine, validLine, beyondSource].join("\n")),
    });
    await expect(page.getByText(/원본과 대조할 수 있는 페이지가 없습니다/)).toBeVisible();
    await expect(page.getByRole("button", { name: "확인한 행 추가" })).toHaveCount(0);
    expect(uploads).toBe(0);
    await ocr.setInputFiles(fixture);
    await expect(page.getByText(/보증금 1200만원/)).toBeVisible();
    const upload = page.getByRole("button", { name: "확인한 묶음 업로드·매핑으로 이동" });
    for (const [index, detail] of ["101동 201호", "102동 202호"].entries()) {
      await page.getByRole("textbox", { name: "매물명 *" }).fill(`${prefix}-${index + 1}`);
      await page.getByRole("textbox", { name: "기본주소 *" }).fill("서울특별시 종로구 시험로 9");
      await page.getByRole("textbox", { name: "상세주소" }).fill(detail);
      await page.getByRole("checkbox", { name: /원본과 입력값을 직접 대조했습니다/ }).check();
      await page.getByRole("button", { name: "확인한 행 추가" }).click();
    }
    await expect(page.getByText("확인한 매물 2행")).toBeVisible();
    await expect(upload).toBeDisabled();
    expect(uploads).toBe(0);
    await page.getByRole("checkbox", { name: /확인한 매물만 한 CSV/ }).check();
    const uploaded = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" && new URL(response.url()).pathname === importPath,
    );
    await upload.click();
    const response = await uploaded;
    expect(response.ok()).toBe(true);
    expect(uploads).toBe(1);
    const { batchId } = (await response.json()) as { batchId: number };
    await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`));
    await page.getByLabel("원본 시스템 이름").fill(prefix);
    await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
    await expect(page.getByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.")).toBeVisible();
    const listPath = `/api/properties?keyword=${encodeURIComponent(prefix)}`;
    expect(
      (await pageApi<{ totalElements: number }>(page, "GET", listPath)).body.totalElements,
    ).toBe(0);
    await page.getByRole("button", { name: "이전 실행" }).click();
    await page
      .getByRole("dialog", { name: "이전을 실행하시겠습니까?" })
      .getByRole("button", { name: "실행", exact: true })
      .click();
    await expect(page.getByText("전체 2건 중 성공 2건, 실패 0건, 제외 0건입니다.")).toBeVisible({
      timeout: 90_000,
    });
    const stored = await pageApi<{ totalElements: number }>(page, "GET", listPath);
    expect(stored.status).toBe(200);
    expect(stored.body.totalElements).toBe(2);
    console.log("SAIRO-EVIDENCE two reviewed synthetic rows uploaded as one batch and saved");
  } finally {
    await context.close();
  }
});
