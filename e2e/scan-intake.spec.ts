import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { settle, useMockOfficeRole } from "./support/app";

test("합성 스캔 원본 확인부터 SHA 일치 OCR 대조까지 서버 저장 없이 진행한다", async ({
  page,
}, testInfo) => {
  await useMockOfficeRole(page, "OWNER");
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && new URL(request.url()).origin === new URL(page.url()).origin)
      writes.push(request.url());
  });
  await page.goto("/import");
  await settle(page);
  await page.getByRole("link", { name: "스캔 자료 로컬 준비" }).click();
  await settle(page);
  await expect(page).toHaveURL(/\/import\/scan$/);
  await expect(page.getByRole("heading", { name: "종이 장부 자료 준비" })).toBeVisible();
  writes.length = 0;

  const pdf = await PDFDocument.create();
  pdf.addPage([1200, 800]);
  const bytes = Buffer.from(await pdf.save());
  const digest = createHash("sha256").update(bytes).digest("hex");
  await page
    .getByTestId("scan-files")
    .setInputFiles({ name: "001.pdf", mimeType: "application/pdf", buffer: bytes });
  await expect(page.getByText("1/1개 파일 확인 완료")).toBeVisible();
  await expect(page.getByText("1쪽 ·")).toBeVisible();

  const review = Buffer.from(
    JSON.stringify({
      name: "001.pdf",
      document_digest: digest,
      number: 1,
      state: "REVIEW_REQUIRED",
      flags: [],
      content: { engine: "pdf-text", text: "합성 매물 주소" },
    }),
    "utf8",
  );
  await page
    .getByTestId("ocr-result")
    .setInputFiles({ name: "review.jsonl", mimeType: "application/x-ndjson", buffer: review });
  await expect(page.getByText("합성 매물 주소")).toBeVisible();
  await expect(page.getByRole("link", { name: "원본 PDF 1쪽 열기" })).toHaveAttribute(
    "href",
    /^blob:.*#page=1$/,
  );
  await expect(page.getByRole("link", { name: "원본 PDF 내려받기" })).toBeVisible();
  await page.getByRole("textbox", { name: /검수 메모/ }).fill("원본 대조 필요");
  await expect(page.getByRole("textbox", { name: /검수 메모/ })).toHaveValue("원본 대조 필요");
  expect(writes).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("scan-intake-review.png"), fullPage: true });
});

test("BE 로컬 OCR 합성 JSONL을 같은 원본 SHA로 대조한다", async ({ page }) => {
  const root =
    process.env.SAIRO_SCAN_FIXTURE_ROOT ?? join(process.cwd(), "e2e", "fixtures", "scan");
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/import/scan");
  await settle(page);
  await page.getByTestId("scan-files").setInputFiles(join(root, "source", "001.png"));
  await expect(page.getByText("1/1개 파일 확인 완료")).toBeVisible();
  await page
    .getByTestId("ocr-result")
    .setInputFiles(join(root, "review-v2", "synthetic-review.jsonl"));
  await expect(page.getByText("windows-ko")).toBeVisible();
  await expect(page.getByAltText("001.png 원본")).toBeVisible();
  const source = page.getByRole("region", { name: "원본 이미지 이동" });
  await page.getByRole("button", { name: "원본 확대" }).click();
  await expect(page.getByText("150%", { exact: true })).toBeVisible();
  await expect
    .poll(() => source.evaluate((element) => element.scrollWidth > element.clientWidth))
    .toBe(true);
  await source.focus();
  await expect(source).toBeFocused();
  await expect(page.getByText(/원본 이름·SHA-256이 달라 제외/)).toBeVisible();
});

test("같은 파일명은 SHA로 구별하고 다쪽 PDF 원본을 내려받는다", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    const urls = new Map<string, Blob | MediaSource>();
    (window as Window & { __scanBlobUrls?: Map<string, Blob | MediaSource> }).__scanBlobUrls = urls;
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const url = create(blob);
      urls.set(url, blob);
      return url;
    };
  });
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/import/scan");
  await settle(page);
  const first = await PDFDocument.create();
  first.addPage([400, 400]);
  const firstBytes = Buffer.from(await first.save());
  const second = await PDFDocument.create();
  second.addPage([500, 500]);
  second.addPage([600, 600]);
  const secondBytes = Buffer.from(await second.save());
  const digest = createHash("sha256").update(secondBytes).digest("hex");
  await page.getByTestId("scan-files").setInputFiles([
    { name: "same.pdf", mimeType: "application/pdf", buffer: firstBytes },
    { name: "same.pdf", mimeType: "application/pdf", buffer: secondBytes },
  ]);
  await expect(page.getByText("2/2개 파일 확인 완료")).toBeVisible();
  await expect(page.getByText(/같은 파일명이 여러 개입니다/)).toHaveCount(2);
  const review = Buffer.from(
    [1, 2]
      .map((number) =>
        JSON.stringify({
          name: "same.pdf",
          document_digest: digest,
          number,
          state: "REVIEW_REQUIRED",
          flags: [],
          content: { engine: "pdf-text", text: `장부 ${number}쪽의 인식 결과` },
        }),
      )
      .join("\n"),
    "utf8",
  );
  await page
    .getByTestId("ocr-result")
    .setInputFiles({ name: "review.jsonl", mimeType: "application/x-ndjson", buffer: review });
  await expect(page.getByRole("link", { name: "원본 PDF 1쪽 열기" })).toBeVisible();
  const navigation = page.getByRole("group", { name: "원본 페이지 이동" });
  const nextPage = navigation.getByRole("button", { name: "다음 원본 페이지" });
  await nextPage.focus();
  await nextPage.press("Enter");
  await expect(page.getByText("장부 2쪽의 인식 결과")).toBeVisible();
  await expect(page.getByRole("link", { name: "원본 PDF 2쪽 열기" })).toHaveAttribute(
    "href",
    /^blob:.*#page=2$/,
  );
  const link = page.getByRole("link", { name: "원본 PDF 내려받기" });
  const href = await link.getAttribute("href");
  if (!href) throw new Error("PDF 원본 링크가 없습니다.");
  expect(href).toMatch(/^blob:/);
  const original = await page.evaluate(async (url) => {
    const base = url.split("#")[0];
    if (!base) throw new Error("PDF 주소가 없습니다.");
    const urls = (window as Window & { __scanBlobUrls?: Map<string, Blob | MediaSource> })
      .__scanBlobUrls;
    const blob = urls?.get(base);
    if (!(blob instanceof Blob)) throw new Error("PDF Blob이 없습니다.");
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, href);
  expect(createHash("sha256").update(Buffer.from(original)).digest("hex")).toBe(digest);
  await expect(page.getByText(/PDF 뷰어에서 2쪽을 선택해 주세요/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toBe("same.pdf");
  const downloadedPath = await download.path();
  if (!downloadedPath) throw new Error("내려받은 PDF 경로가 없습니다.");
  expect(createHash("sha256").update(readFileSync(downloadedPath)).digest("hex")).toBe(digest);
  await page.screenshot({ path: testInfo.outputPath("scan-pdf-page-2.png") });
});

test("확정한 정형 매물 1행만 기존 가져오기에 올리고 별도 매핑·미리보기로 이동한다", async ({
  page,
}) => {
  const captured: Array<{ targetType: string; name: string; csv: string }> = [];
  await page.exposeFunction(
    "captureReviewedCsv",
    (value: { targetType: string; name: string; csv: string }) => {
      captured.push(value);
    },
  );
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    let releaseUpload: (() => void) | undefined;
    const uploadGate = new Promise<void>((resolve) => {
      releaseUpload = resolve;
    });
    (window as Window & { releaseReviewedUpload?: () => void }).releaseReviewedUpload = () =>
      releaseUpload?.();
    window.fetch = (input, init) => {
      const path = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        location.href,
      ).pathname;
      if (
        path === "/api/import-batches" &&
        init?.method === "POST" &&
        init.body instanceof FormData
      ) {
        const file = init.body.get("file");
        const targetType = String(init.body.get("targetType") ?? "");
        if (file instanceof File) {
          void file.text().then((csv) =>
            (
              window as Window & {
                captureReviewedCsv?: (value: {
                  targetType: string;
                  name: string;
                  csv: string;
                }) => void;
              }
            ).captureReviewedCsv?.({ targetType, name: file.name, csv }),
          );
        }
        return uploadGate.then(() => originalFetch(input, init));
      }
      return originalFetch(input, init);
    };
  });
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/import/scan");
  await settle(page);
  const root =
    process.env.SAIRO_SCAN_FIXTURE_ROOT ?? join(process.cwd(), "e2e", "fixtures", "scan");
  await page.getByTestId("scan-files").setInputFiles(join(root, "source", "001.png"));
  await expect(page.getByText("1/1개 파일 확인 완료")).toBeVisible();
  const ocrMarker = "보증금 1200만원";
  await page
    .getByTestId("ocr-result")
    .setInputFiles(join(root, "review-v2", "synthetic-review.jsonl"));
  await page.getByRole("textbox", { name: "매물명 *" }).fill("합성 매물 장부");
  await page.getByRole("textbox", { name: "기본주소 *" }).fill("가람로 123");
  await page.getByRole("textbox", { name: "상세주소" }).fill("101동 202호");
  await page.getByRole("textbox", { name: /검수 메모/ }).fill("전송하면 안 되는 메모");
  const upload = page.getByRole("button", { name: "확인한 묶음 업로드·매핑으로 이동" });
  const posts: string[] = [];
  page.on("request", (item) => {
    if (item.method() === "POST" && new URL(item.url()).pathname === "/api/import-batches")
      posts.push(item.url());
  });
  await expect(upload).toBeDisabled();
  await page.getByRole("checkbox", { name: /원본과 입력값을 직접 대조했습니다/ }).check();
  await page.getByRole("button", { name: "확인한 행 추가" }).click();
  await page.getByRole("textbox", { name: "매물명 *" }).fill("합성 두 번째 매물");
  await page.getByRole("textbox", { name: "기본주소 *" }).fill("가람로 456");
  await page.getByRole("checkbox", { name: /원본과 입력값을 직접 대조했습니다/ }).check();
  await page.getByRole("button", { name: "확인한 행 추가" }).click();
  await expect(page.getByText("확인한 매물 2행")).toBeVisible();
  page.once("dialog", async (dialog) => {
    expect(dialog.message()).toContain("확인한 매물 행이 없어집니다");
    await dialog.dismiss();
  });
  await page.getByTestId("scan-files").setInputFiles(join(root, "source", "001.png"));
  await expect(page.getByText("확인한 매물 2행")).toBeVisible();
  await expect(upload).toBeDisabled();
  expect(posts).toHaveLength(0);
  await page.getByRole("checkbox", { name: /확인한 매물만 한 CSV/ }).check();
  const request = page.waitForRequest(
    (item) => item.method() === "POST" && new URL(item.url()).pathname === "/api/import-batches",
  );
  await upload.click();
  await expect(upload).toBeDisabled();
  await expect(page.getByTestId("scan-files")).toBeDisabled();
  await expect(page.getByTestId("ocr-result")).toBeDisabled();
  await expect(page.locator('[aria-label="검수 페이지"] button').first()).toBeDisabled();
  await page.evaluate(() => {
    const release = (window as Window & { releaseReviewedUpload?: () => void })
      .releaseReviewedUpload;
    if (!release) throw new Error("검수 업로드 대기 게이트가 없습니다.");
    release();
  });
  await request;
  await expect.poll(() => captured.length).toBe(1);
  expect(posts).toHaveLength(1);
  const sent = captured[0];
  expect(sent?.targetType).toBe("PROPERTY");
  expect(sent?.name).toBe("scanned-property-reviewed.csv");
  expect(sent?.csv).toContain("매물명,주소,상세주소");
  expect(sent?.csv).toContain("합성 매물 장부");
  expect(sent?.csv).toContain("가람로 123");
  expect(sent?.csv).toContain("101동 202호");
  expect(sent?.csv).toContain('"합성 두 번째 매물","가람로 456",""');
  expect(sent?.csv.trim().split(/\r?\n/)).toHaveLength(3);
  expect(sent?.csv).not.toContain(ocrMarker);
  expect(sent?.csv).not.toContain("전송하면 안 되는 메모");
  expect(sent?.csv).not.toContain("PNG");
  await expect(page).toHaveURL(/\/import\/\d+$/);
  await page.getByRole("textbox", { name: "원본 시스템 이름" }).fill("수기장부 합성 검수");
  await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
  await expect(page.getByText("이 단계에서는 아무 데이터도 만들어지지 않습니다.")).toBeVisible();
  await expect(page.getByRole("button", { name: "이전 실행" })).toBeVisible();
});
