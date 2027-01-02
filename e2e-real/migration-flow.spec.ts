import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { clockOffsetMs } from "./support/env";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs, type JourneyWorld } from "./support/journey-world";
import {
  CP949_CSV,
  EMAIL_FIX,
  EMAIL_MESSAGE,
  PHONE_FIX,
  PHONE_MESSAGE,
  SHEETS_HEADERS,
  XLSX_DATA_SHEET,
  XLSX_HEADERS,
  bulkCsv,
  googleSheetsCustomers,
  googleSheetsXlsx,
  lettersOnly,
  manySheetsXlsx,
  wideCsv,
} from "./support/migration-fixtures";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";
import workbook from "../src/features/migration/model/workbook.json";
import { DB_CONTAINER, DB_NAME, sqlRows, sqlValue } from "./support/tenancy-db";
import { buildXlsx, parseCsv } from "./support/tabular-files";

/**
 * 자료 이전 전체 흐름을 실제 BE와 실제 화면으로 확인한다. 합성 자료만 쓰고 격리 사무소(B)에서만 돈다.
 * 올릴 수 있는 파일(구글 시트 CSV·xlsx·엑셀 CP949 CSV·제품 샘플), 올릴 수 없는 파일, 자동·직접 매핑, 미리보기, 실행,
 * 건수 대사, 실패한 줄 내려받기(응답 헤더·BOM·한글·행별 사유), 실패 줄 수정·재처리, 새로고침 뒤 조회, 고객·매물 상세 이동을 본다.
 * 사무소 B에서 기존 3회와 표준 양식 3회, 간편 양식 2회를 실행한다. 재업로드 시험을 켜면 총 10회다.
 * E2E_VERIFY_MIGRATION_PRESERVE=1 로 명시했을 때만 돈다.
 */
test.skip(
  process.env.E2E_VERIFY_MIGRATION_PRESERVE !== "1",
  "E2E_VERIFY_MIGRATION_PRESERVE=1 이 필요하다",
);
test.describe.configure({ timeout: 300_000 });
test.use({ actionTimeout: 30_000, navigationTimeout: 60_000 });

const RUN = Date.now().toString(36).slice(-5);
const TAG = lettersOnly(RUN);
/** 앞 시험이 가져온 자료다. 계약 시험이 화면에서 새로 만들지 않고 가져온 자료만 쓰는지 확인하기 위해 넘긴다. */
let importedPropertyId: number | null = null;
const MAPPING_TABLE = "원본 열과 사이로 항목 연결";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const EXTENSION_MESSAGE = "엑셀(XLS, XLSX) 또는 CSV 파일만 올릴 수 있습니다.";
const EMPTY_FILE_MESSAGE =
  "내용이 없는 파일입니다. 고객 또는 매물 자료가 들어 있는 파일을 올려 주세요.";
const TOO_LARGE_MESSAGE =
  "이 화면은 4MB 이하 파일만 올릴 수 있습니다. 더 큰 파일은 줄을 나누어 여러 파일로 저장해 올리거나, 원본을 보관하고 이전 지원을 요청해 주세요.";
const hasLimitField = process.env.E2E_IMPORT_LIMIT_FIELD === "1";
const withoutMonthlyLimit = process.env.E2E_UNLIMITED_MONTH === "1";
const afterRun = (before: number) => (withoutMonthlyLimit ? before : before - 1);
const LIMIT_MESSAGE =
  "파일의 행·열·시트 수나 내용 크기가 올릴 수 있는 범위를 넘었습니다. 파일당 50개 시트, 시트당 자료 1만 행과 100열, 칸당 32,767자까지 가능합니다. 원본을 보관하고 이전 지원을 요청해 주세요.";
const FAILED_ROWS_BUTTON = "실패한 줄 내려받기 (CSV)";
const FAILED_ROWS_FILE = "failed-rows.csv";
const SERVER_FAILED_ROWS_FILE = "이전_실패한_줄.csv";

let world: JourneyWorld;

function evidence(name: string, detail: Record<string, unknown> = {}) {
  console.log(`SAIRO-EVIDENCE MIGRATION-FLOW ${name} ${JSON.stringify(detail)}`);
}

/** 있어야 하는 값이 없으면 어느 값인지 밝혀 시험을 실패시킨다. */
function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what}이(가) 없습니다.`);
  return value;
}

function six<T>(items: T[]): [T, T, T, T, T, T] {
  expect(items).toHaveLength(6);
  return [
    must(items[0], "1번"),
    must(items[1], "2번"),
    must(items[2], "3번"),
    must(items[3], "4번"),
    must(items[4], "5번"),
    must(items[5], "6번"),
  ];
}

function three<T>(items: T[]): [T, T, T] {
  expect(items).toHaveLength(3);
  return [must(items[0], "1번"), must(items[1], "2번"), must(items[2], "3번")];
}

type UploadFile = { name: string; mimeType: string; buffer: Buffer };
type Target = "CUSTOMER" | "PROPERTY" | "CONTRACT";
type Issue = { code: string; message: string; fix: string; field: string | null };
type ApiRow = {
  rowNumber: number;
  label: string | null;
  sourceId: string | null;
  targetId: number | null;
  issues: Issue[];
  fields: { field: string; value: string | null; corrected: boolean }[];
  readyToRetry: boolean;
};
type RowsBody = { rows: ApiRow[]; totalElements: number };
type BatchBody = {
  status: string;
  rowCount: number | null;
  counts: {
    total: number;
    succeeded: number;
    failed: number;
    skippedDuplicate: number;
    unprocessed: number;
  } | null;
  sheets: { name: string; rowCount: number; columnCount: number }[];
  selectedSheetName: string;
  version: number;
};

const isUploadPost = (r: Response) =>
  r.request().method() === "POST" && new URL(r.url()).pathname === "/api/import-batches";

async function readQuota(page: Page): Promise<number> {
  const quota = await pageApi<{
    remainingThisMonth: number;
    monthlyLimitUnlimited?: boolean;
    items: unknown[];
  }>(page, "GET", "/api/import-batches");
  expect(quota.status).toBe(200);
  if (withoutMonthlyLimit) {
    expect(quota.body.monthlyLimitUnlimited).toBe(true);
    expect(quota.body.remainingThisMonth, "이전 화면을 위한 호환값").toBe(1000);
  } else {
    expect(quota.body.monthlyLimitUnlimited ?? false).toBe(false);
  }
  return quota.body.remainingThisMonth;
}

async function readBatch(page: Page, batchId: number): Promise<BatchBody> {
  const detail = await pageApi<BatchBody>(page, "GET", `/api/import-batches/${batchId}`);
  expect(detail.status).toBe(200);
  return detail.body;
}

async function readRows(
  page: Page,
  batchId: number,
  outcome: "SUCCEEDED" | "FAILED" | "SKIPPED",
): Promise<RowsBody> {
  const rows = await pageApi<RowsBody>(
    page,
    "GET",
    `/api/import-batches/${batchId}/rows?outcome=${outcome}&page=0&size=25`,
  );
  expect(rows.status).toBe(200);
  return rows.body;
}

async function findCustomers(page: Page, name: string) {
  const found = await pageApi<{ items: { customerId: number; name: string }[] }>(
    page,
    "GET",
    `/api/customers?keyword=${encodeURIComponent(name)}`,
  );
  expect(found.status).toBe(200);
  return found.body.items.filter((item) => item.name === name);
}

/** 업로드 화면에서 자료 종류와 파일을 고른다. 올리기 버튼은 누르지 않는다. */
async function chooseFile(page: Page, target: Target, file: UploadFile | string) {
  await page.goto("/import");
  await page.getByLabel("가져올 자료").selectOption(target);
  await page.locator("#import-file").setInputFiles(file);
}

async function submitUpload(page: Page): Promise<Response> {
  const uploaded = page.waitForResponse(isUploadPost, { timeout: 60_000 });
  await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
  return uploaded;
}

/** 업로드가 성공해야 하고, 서버가 준 batchId의 매핑 화면까지 가야 한다. */
async function uploadToMapping(page: Page, target: Target, file: UploadFile | string) {
  await chooseFile(page, target, file);
  const response = await submitUpload(page);
  expect(response.status(), "업로드 응답").toBeLessThan(300);
  const body = (await response.json()) as {
    batchId: number;
    sheets?: { name: string; rowCount: number }[];
    selectedSheetName?: string;
  };
  await expect(page).toHaveURL(new RegExp(`/import/${body.batchId}$`), { timeout: 60_000 });
  const table = page.getByRole("table", { name: MAPPING_TABLE });
  await expect(table).toBeVisible({ timeout: 60_000 });
  return { batchId: body.batchId, body, table };
}

type StoredCustomer = {
  name?: string;
  phone?: string | null;
  secondaryPhone?: string | null;
  isCorporation?: boolean;
  email?: string | null;
  memo?: string | null;
};

/** 고객 상세 API로 실제 저장된 값을 읽어 기대값과 맞춘다. 비어 있는 값은 ''로 본다(null·누락 모두). */
async function expectStoredCustomer(
  page: Page,
  customerId: number,
  expected: { name: string; phone: string; email: string; memo: string },
) {
  const detail = await pageApi<StoredCustomer>(page, "GET", `/api/customers/${customerId}`);
  expect(detail.status, `${expected.name} 상세 조회`).toBe(200);
  const stored = {
    name: detail.body.name ?? "",
    phone: detail.body.phone ?? "",
    email: detail.body.email ?? "",
    memo: detail.body.memo ?? "",
  };
  expect(stored, `${expected.name} 저장된 값`).toEqual(expected);
}

function mappingSelect(page: Page, column: string) {
  return page.getByLabel(`${column} 열에 연결할 사이로 항목`, { exact: true });
}

/** 서버가 정한 기본 연결을 그대로 읽는다. 열 이름 → 사이로 항목 값. */
async function readMapping(
  page: Page,
  columns: readonly string[],
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const column of columns) result[column] = await mappingSelect(page, column).inputValue();
  return result;
}

/** 매핑을 확정하고 미리보기 표가 보일 때까지 기다린다. */
async function confirmMapping(page: Page, batchId: number, sourceSystem: string) {
  await page.getByLabel("원본 시스템 이름").fill(sourceSystem);
  const mapped = page.waitForResponse(
    (r) =>
      r.request().method() === "PUT" &&
      new URL(r.url()).pathname === `/api/import-batches/${batchId}/mapping`,
    { timeout: 60_000 },
  );
  await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
  expect((await mapped).status()).toBe(200);
  await expect(page.getByRole("table", { name: "미리보기 행" })).toBeVisible({ timeout: 60_000 });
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

/** 실행 결과 칸(전체·성공·실패·중복 제외·미처리)의 글자. */
async function resultCell(page: Page, label: string): Promise<string> {
  const value = page
    .locator("dt")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .locator("xpath=following-sibling::dd");
  await expect(value).toHaveCount(1);
  return (await value.innerText()).trim();
}

type PreviewBody = {
  rows: { sourceRowNumber: number; warnings: { code: string; severity: string }[] }[];
};

async function readPreviewErrors(page: Page, batchId: number): Promise<Record<number, string[]>> {
  const preview = await pageApi<PreviewBody>(
    page,
    "GET",
    `/api/import-batches/${batchId}/preview?page=0&size=25`,
  );
  expect(preview.status).toBe(200);
  const result: Record<number, string[]> = {};
  for (const row of preview.body.rows) {
    result[row.sourceRowNumber] = row.warnings
      .filter((w) => w.severity === "ERROR")
      .map((w) => w.code)
      .sort();
  }
  return result;
}

/** 가져오기 실행을 누르고 확인한 뒤 서버가 완료(또는 실패)로 끝낼 때까지 상태를 읽는다. 지나간 상태 순서를 돌려준다. */
async function executeAndWait(page: Page, batchId: number) {
  await expect(page.getByRole("button", { name: "가져오기 실행" })).toBeEnabled();
  await page.getByRole("button", { name: "가져오기 실행" }).click();
  const executed = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === `/api/import-batches/${batchId}/execute`,
    { timeout: 60_000 },
  );
  await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
  const response = await executed;
  expect(response.status(), "실행 응답").toBeLessThan(300);
  const started = (await response.json()) as { status: string };
  const seen: string[] = [started.status];
  await expect
    .poll(
      async () => {
        const status = (await readBatch(page, batchId)).status;
        if (seen.at(-1) !== status) seen.push(status);
        return status;
      },
      { timeout: 120_000, intervals: [200, 500, 1000] },
    )
    .toMatch(/^(COMPLETED|FAILED)$/);
  evidence("진행 상태", { batchId, statuses: seen });
  // 관측하는 것은 실행 요청 응답의 상태(EXECUTING)와 폴링으로 본 끝 상태(COMPLETED)다. 폴링이 중간 진행률까지
  // 잡는다고 보장하지 않으며, 실행 응답이 이미 COMPLETED로 오면(서버가 동기로 끝냄) 진행 중 상태는 관측하지 못한 것이다.
  expect(seen[0], "실행 요청 응답의 상태").toBe("EXECUTING");
  expect(seen.at(-1)).toBe("COMPLETED");
  for (const status of seen) expect(["EXECUTING", "COMPLETED"]).toContain(status);
  return seen;
}

/** 결과 문장과 건수 칸이 서버 건수와 같은지 확인한다(건수 대사). */
async function expectCounts(
  page: Page,
  batchId: number,
  expected: { total: number; succeeded: number; failed: number; skipped: number },
) {
  await expect(
    page.getByText(
      `전체 ${expected.total}건 중 성공 ${expected.succeeded}건, 실패 ${expected.failed}건, 제외 ${expected.skipped}건입니다.`,
    ),
  ).toBeVisible({ timeout: 60_000 });
  expect(await resultCell(page, "전체")).toBe(`${expected.total}건`);
  expect(await resultCell(page, "성공")).toBe(`${expected.succeeded}건`);
  expect(await resultCell(page, "실패")).toBe(`${expected.failed}건`);
  expect(await resultCell(page, "중복 제외")).toBe(`${expected.skipped}건`);
  expect(await resultCell(page, "미처리")).toBe("0건");
  const batch = await readBatch(page, batchId);
  expect(batch.status).toBe("COMPLETED");
  expect(batch.counts).toMatchObject({
    total: expected.total,
    succeeded: expected.succeeded,
    failed: expected.failed,
    skippedDuplicate: expected.skipped,
    unprocessed: 0,
  });
  const counts = must(batch.counts, "건수");
  expect(counts.succeeded + counts.failed + counts.skippedDuplicate + counts.unprocessed).toBe(
    counts.total,
  );
  expect((await readRows(page, batchId, "SUCCEEDED")).totalElements).toBe(expected.succeeded);
  expect((await readRows(page, batchId, "FAILED")).totalElements).toBe(expected.failed);
  expect((await readRows(page, batchId, "SKIPPED")).totalElements).toBe(expected.skipped);
}

function failedItems(page: Page) {
  return page.getByRole("list", { name: "실패한 줄" }).locator(":scope > li");
}

/** 실패한 줄 파일을 서버에서 있는 그대로(바이트) 받는다. 화면과 같은 주소·같은 로그인으로 받는다. */
async function rawFailedRows(page: Page, batchId: number, retry = false) {
  const response = await page
    .context()
    .request.get(`/api/import-batches/${batchId}/failed-rows.csv${retry ? "?retry=true" : ""}`);
  return { status: response.status(), headers: response.headers(), bytes: await response.body() };
}

function dispositionFileName(disposition: string): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (encoded) return decodeURIComponent(must(encoded[1], "파일 이름"));
  const plain = /filename="([^"]*)"/i.exec(disposition);
  return plain ? must(plain[1], "파일 이름") : "";
}

/** 응답 헤더와 파일 바이트가 '파일로 저장할 CSV'의 조건을 지키는지 본다. 어긋나도 다음 단계는 이어서 본다. */
function expectCsvDownload(
  raw: Awaited<ReturnType<typeof rawFailedRows>>,
  expectedName = SERVER_FAILED_ROWS_FILE,
) {
  expect.soft(raw.status, "failed-rows.csv 응답 상태").toBe(200);
  const [media, ...params] = (raw.headers["content-type"] ?? "")
    .split(";")
    .map((part) => part.trim().toLowerCase());
  expect.soft(media, "Content-Type").toBe("text/csv");
  expect.soft(params, "Content-Type 문자 집합").toContain("charset=utf-8");
  const disposition = raw.headers["content-disposition"] ?? "";
  expect
    .soft(disposition.startsWith("attachment"), `Content-Disposition ${disposition}`)
    .toBe(true);
  expect.soft(dispositionFileName(disposition), "Content-Disposition 파일 이름").toBe(expectedName);
  expect.soft(raw.headers["cache-control"] ?? "", "Cache-Control").toContain("no-store");
  evidence("failed-rows.csv 응답 헤더", {
    contentType: raw.headers["content-type"],
    contentDisposition: disposition,
    bytes: raw.bytes.length,
  });
}

/** 서버의 한글 이름과 확장자를 브라우저에서도 유지한다. */
function expectSavedCsvName(name: string) {
  expect(name, "브라우저가 저장하는 파일 이름").toBe(SERVER_FAILED_ROWS_FILE);
}

/** UTF-8 BOM으로 시작하고, 글자가 깨지지 않으며(엄격 해석), HTML이 아닌 CSV를 표로 읽는다. */
function decodeFailedRows(bytes: Buffer): string[][] {
  expect.soft(bytes.subarray(0, 3), "UTF-8 BOM").toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  expect.soft(bytes.subarray(0, 1).toString("latin1"), "HTML이 아니어야 한다").not.toBe("<");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(3));
  expect.soft(text.includes("�"), "깨진 글자(U+FFFD)").toBe(false);
  return parseCsv(text);
}

/** 줄 번호로 찾되, Map으로 바꾸기 전에 같은 줄 번호의 중복 출력과 칸 수가 다른 줄을 먼저 잡는다. */
function byRowNumber(table: string[][]): Map<number, string[]> {
  const width = table[0]?.length ?? 0;
  const body = table.slice(1);
  const numbers = body.map((row) => Number(row[0]));
  expect
    .soft(new Set(numbers).size, `같은 줄 번호가 두 번 나옴 ${numbers.join(",")}`)
    .toBe(numbers.length);
  for (const row of body) {
    expect.soft(row.length, `${row[0]}번 줄의 칸 수`).toBe(width);
  }
  return new Map(body.map((row) => [Number(row[0]), row]));
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    await ensureSubprocessingConsent(page, browser, request, `M${TAG}`, (step, status) =>
      evidence(`consent ${step}`, { status }),
    );
    // 가져오기 실행 횟수는 실행하는 시험이 각자 시작할 때 점검한다. 시험이 실패하면 Playwright가 새 작업자로 이 훅을
    // 다시 돌리므로, 여기서 횟수를 요구하면 실행이 필요 없는 시험까지 가려진다.
  } finally {
    await context.close();
  }
});

test("올릴 수 없는 파일: 확장자·빈 파일·용량은 보내기 전에 막고, 손상·형식·한도는 서버가 거절해 안내한다", async ({
  browser,
}) => {
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    const history = await pageApi<{
      items: unknown[];
      sessions?: boolean;
      largeUpload?: { maxBytes: number; extensions: string[] };
    }>(page, "GET", "/api/import-batches");
    expect(history.status).toBe(200);
    const historyBefore = history.body.items.length;
    const { sessions, largeUpload } = history.body;
    const csvParts =
      sessions === true &&
      !!largeUpload &&
      largeUpload.maxBytes >= 4_000_001 &&
      largeUpload.extensions.some((ext) => ext.toLowerCase().replace(/^\./, "") === "csv");
    expect(csvParts, "이 시험 가지의 서버는 큰 파일 기능이 늘 켜져 있다").toBe(true);
    const quota = await readQuota(page);

    // 1) 화면이 보내기 전에 막는다: 요청이 한 건도 나가지 않아야 한다.
    const blocked: { label: string; file: UploadFile; message: string }[] = [
      ...["고객목록.pdf", "고객목록.txt", "고객목록.xlsm", "고객목록.csv.exe"].map((name) => ({
        label: `지원하지 않는 확장자 ${name}`,
        file: { name, mimeType: "application/octet-stream", buffer: Buffer.from("a,b\n1,2\n") },
        message: EXTENSION_MESSAGE,
      })),
      {
        label: "빈 CSV",
        file: { name: "빈파일.csv", mimeType: "text/csv", buffer: Buffer.alloc(0) },
        message: EMPTY_FILE_MESSAGE,
      },
      {
        label: "4MB 초과 CSV",
        file: {
          name: "너무큼.csv",
          mimeType: "text/csv",
          buffer: Buffer.alloc(4_000_001, "a"),
        },
        message: csvParts
          ? "4MB가 넘는 파일은 여러 파일 묶음에서 올릴 수 있습니다. 아래에서 새 묶음을 만든 뒤 그 화면에서 선택해 주세요."
          : TOO_LARGE_MESSAGE,
      },
    ];
    for (const item of blocked) {
      const posts: string[] = [];
      const onRequest = (request: { method(): string; url(): string }) => {
        if (
          request.method() === "POST" &&
          new URL(request.url()).pathname === "/api/import-batches"
        )
          posts.push(request.url());
      };
      page.on("request", onRequest);
      await chooseFile(page, "CUSTOMER", item.file);
      if (withoutMonthlyLimit) {
        await expect(page.getByText(/이번 달 직접 실행 [0-9,]+회 남음/)).toHaveCount(0);
      } else {
        await expect(
          page
            .getByText("이번 달 직접 실행 " + quota.toLocaleString("ko-KR") + "회 남음", {
              exact: true,
            })
            .first(),
        ).toBeVisible();
      }
      await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
      await expect(
        page.getByRole("alert").filter({ hasText: item.message }),
        item.label,
      ).toBeVisible();
      expect(posts, `${item.label}: 서버로 보낸 요청`).toHaveLength(0);
      page.off("request", onRequest);
      evidence("보내기 전 차단", { label: item.label });
    }

    // 2) 화면을 통과하지만 서버가 읽을 수 없다고 거절한다: 코드와 화면 문구를 함께 본다.
    const xlsxBytes = googleSheetsXlsx(TAG).xlsx;
    const rejected: {
      label: string;
      file: UploadFile;
      code: string;
      message?: string;
      limit?: string;
    }[] = [
      {
        label: "엑셀이 아니라 글자만 든 .xlsx",
        file: {
          name: "손상파일.xlsx",
          mimeType: XLSX_MIME,
          buffer: Buffer.from("엑셀이 아니라 글자만 들어 있는 파일입니다."),
        },
        code: "UNSUPPORTED_FILE_TYPE",
        message: EXTENSION_MESSAGE,
      },
      {
        label: "압축 머리만 있고 내용이 잘린 .xlsx",
        file: {
          name: "잘린파일.xlsx",
          mimeType: XLSX_MIME,
          buffer: Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("잘린 파일")]),
        },
        code: "UNSUPPORTED_FILE_TYPE",
        message: EXTENSION_MESSAGE,
      },
      {
        label: "엑셀 파일 이름만 .csv로 바꾼 파일",
        file: { name: "이름만바꿈.csv", mimeType: "text/csv", buffer: xlsxBytes },
        code: "UNSUPPORTED_FILE_TYPE",
        message: EXTENSION_MESSAGE,
      },
      {
        label: "NUL 바이트가 든 CSV",
        file: {
          name: "이진파일.csv",
          mimeType: "text/csv",
          buffer: Buffer.from([0x61, 0x2c, 0x62, 0x0a, 0x00, 0x00, 0x01]),
        },
        code: "UNSUPPORTED_FILE_TYPE",
        message: EXTENSION_MESSAGE,
      },
      {
        label: "UTF-8도 한글 엑셀(CP949)도 아닌 CSV",
        file: {
          name: "알수없는인코딩.csv",
          mimeType: "text/csv",
          buffer: Buffer.from([0x61, 0x2c, 0x62, 0x0a, 0x63, 0x2c, 0xff]),
        },
        code: "UNSUPPORTED_FILE_TYPE",
        message: EXTENSION_MESSAGE,
      },
      {
        label: "자료 줄이 1만 행을 넘는 CSV",
        file: { name: "만행초과.csv", mimeType: "text/csv", buffer: bulkCsv(10_001, TAG) },
        code: "IMPORT_LIMIT_EXCEEDED",
        limit: "rows",
        message: hasLimitField
          ? "시트 하나에 자료를 1만 줄까지 올릴 수 있습니다. 원본을 보관하고 이전 지원을 요청해 주세요."
          : LIMIT_MESSAGE,
      },
      {
        label: "열이 100개를 넘는 CSV",
        file: { name: "백열초과.csv", mimeType: "text/csv", buffer: wideCsv(101) },
        code: "IMPORT_LIMIT_EXCEEDED",
        limit: "columns",
        message: hasLimitField
          ? "열은 100개까지 올릴 수 있습니다. 필요 없는 열을 지운 뒤 다시 선택해 주세요."
          : LIMIT_MESSAGE,
      },
      {
        label: "시트가 50개를 넘는 xlsx",
        file: { name: "시트오십초과.xlsx", mimeType: XLSX_MIME, buffer: manySheetsXlsx(51) },
        code: "IMPORT_LIMIT_EXCEEDED",
        limit: "sheets",
        message: hasLimitField
          ? "시트는 50개까지 올릴 수 있습니다. 원본을 보관하고 이전 지원을 요청해 주세요."
          : LIMIT_MESSAGE,
      },
      {
        label: "공백 줄뿐이라 읽을 자료가 없는 CSV",
        file: { name: "공백뿐.csv", mimeType: "text/csv", buffer: Buffer.from(" \n\n  \n") },
        code: "INVALID_REQUEST",
      },
    ];
    for (const item of rejected) {
      await chooseFile(page, "CUSTOMER", item.file);
      const response = await submitUpload(page);
      const body = (await response.json()) as {
        code?: string;
        fieldErrors?: { field: string; code: string }[];
      };
      if (item.limit && hasLimitField)
        expect(body.fieldErrors?.[0]).toMatchObject({ field: item.limit, code: "OUT_OF_RANGE" });
      evidence("서버 거절", { label: item.label, status: response.status(), code: body.code });
      expect(response.status(), `${item.label}: 응답 상태`).toBe(400);
      expect(body.code, `${item.label}: 오류 코드`).toBe(item.code);
      const alert = page.getByRole("alert");
      if (item.message) {
        await expect(alert.filter({ hasText: item.message }), item.label).toBeVisible();
      } else {
        // 서버가 필드 오류로만 알리는 경우 화면이 어떤 안내를 주는지 기록한다(빈 안내여서는 안 된다).
        await expect(alert.first(), item.label).toBeVisible();
        expect((await alert.first().innerText()).trim().length).toBeGreaterThan(0);
        evidence("서버 거절 화면 문구", {
          label: item.label,
          text: await alert.first().innerText(),
        });
      }
      await expect(page).toHaveURL(/\/import$/);
    }

    // 거절된 파일은 가져오기 이력에 남지 않는다.
    const historyAfter = (await pageApi<{ items: unknown[] }>(page, "GET", "/api/import-batches"))
      .body.items.length;
    expect(historyAfter, "거절한 파일이 이력에 남음").toBe(historyBefore);
  } finally {
    await context.close();
  }
});

test("한도 경계: 자료 1만 행과 100열 CSV는 받아 준다", async ({ browser }) => {
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    const quotaBefore = await readQuota(page);
    const { batchId } = await uploadToMapping(page, "CUSTOMER", {
      name: `만행경계-${TAG}.csv`,
      mimeType: "text/csv",
      buffer: bulkCsv(10_000, TAG),
    });
    const tall = await readBatch(page, batchId);
    evidence("1만 행 업로드", { batchId, sheets: tall.sheets });
    expect(tall.sheets).toEqual([expect.objectContaining({ rowCount: 10_000, columnCount: 2 })]);
    const wide = await uploadToMapping(page, "CUSTOMER", {
      name: `백열경계-${TAG}.csv`,
      mimeType: "text/csv",
      buffer: wideCsv(100),
    });
    const wideBatch = await readBatch(page, wide.batchId);
    expect(wideBatch.sheets).toEqual([expect.objectContaining({ rowCount: 1, columnCount: 100 })]);
    // 열이 잘리지 않고 100개 모두 매핑 표에 나온다(첫 열과 마지막 열 포함).
    await expect(wide.table.locator("tbody tr")).toHaveCount(100);
    await expect(mappingSelect(page, "열1")).toBeVisible();
    await expect(mappingSelect(page, "열100")).toBeVisible();
    // 올리기만 하고 실행하지 않았으므로 이번 달 횟수는 줄지 않는다.
    expect(await readQuota(page)).toBe(quotaBefore);
  } finally {
    await context.close();
  }
});

test("한글 엑셀 CSV(CP949)와 제품 샘플 고객 CSV: 한글이 깨지지 않고 자동 매핑·미리보기까지 간다", async ({
  browser,
}) => {
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    // 한글 엑셀의 'CSV(쉼표로 분리)'는 CP949로 저장된다.
    const cp949 = await uploadToMapping(page, "CUSTOMER", {
      name: `한글엑셀-${TAG}.csv`,
      mimeType: "text/csv",
      buffer: CP949_CSV.bytes,
    });
    const defaults = await readMapping(page, ["고객번호", "고객명", "연락처"]);
    expect(defaults).toEqual({
      고객번호: "customerSourceId",
      고객명: "customerName",
      연락처: "customerPhone",
    });
    await confirmMapping(page, cp949.batchId, `cp949-${TAG}`);
    const previewTable = page.getByRole("table", { name: "미리보기 행" });
    for (const name of CP949_CSV.names) await expect(previewTable).toContainText(name);
    expect(await summaryCount(page, "행 수")).toBe(2);
    expect(await summaryCount(page, "오류 행")).toBe(0);
    expect(await summaryCount(page, "새로 만들 행")).toBe(2);
    evidence("CP949 CSV", { batchId: cp949.batchId });

    // 제품이 내려 주는 샘플 CSV를 그대로 올린다.
    await page.goto("/import");
    await page.getByLabel("가져올 자료").selectOption("CUSTOMER");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: "샘플 파일 내려받기 (CSV)" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("사이로_고객_이전_샘플.csv");
    const sample = readFileSync(await download.path());
    expect(sample.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const sampleRows = parseCsv(
      new TextDecoder("utf-8", { fatal: true }).decode(sample.subarray(3)),
    );
    expect(sampleRows[0]).toEqual(["고객번호", "고객명", "연락처", "이메일", "메모"]);
    expect(sampleRows).toHaveLength(4);
    const sampleUpload = await uploadToMapping(page, "CUSTOMER", {
      name: "사이로_고객_이전_샘플.csv",
      mimeType: "text/csv",
      buffer: sample,
    });
    const sampleDefaults = await readMapping(page, must(sampleRows[0], "제목 줄"));
    evidence("샘플 고객 CSV 자동 매핑", sampleDefaults);
    expect(sampleDefaults["고객번호"]).toBe("customerSourceId");
    expect(sampleDefaults["고객명"]).toBe("customerName");
    expect(sampleDefaults["연락처"]).toBe("customerPhone");
    expect(sampleDefaults["이메일"]).toBe("customerEmail");
    await confirmMapping(page, sampleUpload.batchId, `sample-${TAG}`);
    expect(await summaryCount(page, "행 수")).toBe(3);
    expect(await summaryCount(page, "오류 행")).toBe(0);
    expect(await summaryCount(page, "새로 만들 행")).toBe(3);
  } finally {
    await context.close();
  }
});

test("구글 시트 CSV: 자동 매핑 → 실행 → 건수 대사 → 실패한 줄 내려받기·수정·재처리 → 새로고침 뒤 조회 → 고객 상세 이동", async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    const { csv, rows } = googleSheetsCustomers(TAG);
    const [first, second, third, fourth, fifth, sixth] = six(rows);
    const fileName = `구글시트-${TAG}.csv`;
    const sourceSystem = `google-sheets-${TAG}`;
    const quotaBefore = await readQuota(page);
    expect(quotaBefore, "사무소 B의 이번 달 가져오기 실행 횟수가 없습니다").toBeGreaterThanOrEqual(
      1,
    );

    // 업로드와 자동 매핑: 서버가 이름으로 알아본 연결을 사람이 건드리지 않고 그대로 쓴다.
    const { batchId, table } = await uploadToMapping(page, "CUSTOMER", {
      name: fileName,
      mimeType: "text/csv",
      buffer: csv,
    });
    await expect(table).not.toContainText(/\d+\s*%/);
    expect(await readMapping(page, SHEETS_HEADERS)).toEqual({
      고객번호: "customerSourceId",
      고객명: "customerName",
      연락처: "customerPhone",
      이메일: "customerEmail",
      고객메모: "customerMemo",
    });
    await confirmMapping(page, batchId, sourceSystem);

    // 미리보기: 줄 번호는 따옴표 안의 줄바꿈이 아니라 레코드 순서를 따른다(2~7행).
    expect(await summaryCount(page, "행 수")).toBe(6);
    expect(await summaryCount(page, "오류 행")).toBe(3);
    expect(await summaryCount(page, "새로 만들 행")).toBe(3);
    expect(await summaryCount(page, "중복 제외")).toBe(0);
    expect(await readPreviewErrors(page, batchId)).toEqual({
      2: [],
      3: ["INVALID_EMAIL_FORMAT"],
      4: ["INVALID_PHONE_FORMAT"],
      5: ["INVALID_EMAIL_FORMAT", "INVALID_PHONE_FORMAT"],
      6: [],
      7: [],
    });

    // 실행과 진행 상태, 건수 대사.
    await executeAndWait(page, batchId);
    await expectCounts(page, batchId, { total: 6, succeeded: 3, failed: 3, skipped: 0 });
    expect(
      await readQuota(page),
      withoutMonthlyLimit
        ? "월 제한 해제 중 호환용 값은 차감하지 않는다"
        : "직접 실행은 이번 달 횟수를 1회 쓴다",
    ).toBe(afterRun(quotaBefore));
    const succeededRows = await readRows(page, batchId, "SUCCEEDED");
    expect(succeededRows.rows.map((r) => r.rowNumber).sort((a, b) => a - b)).toEqual([2, 6, 7]);
    for (const row of [first, fifth, sixth]) {
      const created = await findCustomers(page, row.name);
      expect(created, `${row.name} 이전 결과`).toHaveLength(1);
    }
    for (const row of [second, third, fourth]) {
      expect(
        await findCustomers(page, row.name),
        `${row.name} 실패한 줄은 만들지 않는다`,
      ).toHaveLength(0);
    }
    const firstId = must((await findCustomers(page, first.name))[0], "고객").customerId;
    // 성공한 줄은 연락처·이메일·메모가 원본 그대로 저장된다(메모는 따옴표 안의 쉼표·줄바꿈·"" 이스케이프 포함).
    for (const row of [first, fifth, sixth]) {
      const id = must((await findCustomers(page, row.name))[0], "고객").customerId;
      await expectStoredCustomer(page, id, {
        name: row.name,
        phone: row.phone,
        email: row.email,
        memo: row.memo,
      });
    }

    // 실패한 줄: 화면 목록과 서버 원인(코드·문장·고치는 방법).
    const failedApi = await readRows(page, batchId, "FAILED");
    const failedByRow = new Map(failedApi.rows.map((row) => [row.rowNumber, row]));
    expect([...failedByRow.keys()].sort((a, b) => a - b)).toEqual([3, 4, 5]);
    const codes = (row: number) =>
      must(failedByRow.get(row), `${row}행`)
        .issues.map((issue) => issue.code)
        .sort();
    expect(codes(3)).toEqual(["INVALID_EMAIL_FORMAT"]);
    expect(codes(4)).toEqual(["INVALID_PHONE_FORMAT"]);
    expect(codes(5)).toEqual(["INVALID_EMAIL_FORMAT", "INVALID_PHONE_FORMAT"]);
    await expect(failedItems(page)).toHaveCount(3);
    for (const row of [3, 4, 5]) {
      await expect(failedItems(page).filter({ hasText: `파일 ${row}행` })).toHaveCount(1);
    }

    // 실패한 줄 내려받기: 서버 응답(헤더·바이트)과 브라우저가 저장한 파일을 따로 확인한다.
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: FAILED_ROWS_BUTTON }).click(),
    ]);
    expectSavedCsvName(download.suggestedFilename());
    const savedBytes = readFileSync(await download.path());
    const raw = await rawFailedRows(page, batchId);
    expectCsvDownload(raw);
    expect.soft(savedBytes.equals(raw.bytes), "저장된 파일이 서버 응답과 같은 바이트").toBe(true);
    const table1 = decodeFailedRows(raw.bytes);
    expect
      .soft(table1[0], "제목 줄")
      .toEqual(["원본 행 번호", ...SHEETS_HEADERS, "실패 원인", "고치는 방법"]);
    const csvRows = byRowNumber(table1);
    expect
      .soft(
        [...csvRows.keys()].sort((a, b) => a - b),
        "내려받은 줄 번호",
      )
      .toEqual([3, 4, 5]);
    const joinedApi = (row: number, key: "message" | "fix") =>
      must(failedByRow.get(row), `${row}행`)
        .issues.map((issue) => issue[key])
        .join(" / ");
    for (const source of [second, third, fourth]) {
      const line = csvRows.get(source.fileRow);
      expect
        .soft(line?.slice(0, 6), `${source.fileRow}행 원본 값`)
        .toEqual([
          String(source.fileRow),
          source.sourceId,
          source.name,
          source.phone,
          source.email,
          source.memo,
        ]);
      expect
        .soft(line?.[6], `${source.fileRow}행 실패 원인`)
        .toBe(joinedApi(source.fileRow, "message"));
      expect
        .soft(line?.[7], `${source.fileRow}행 고치는 방법`)
        .toBe(joinedApi(source.fileRow, "fix"));
    }
    expect.soft(csvRows.get(3)?.[6]).toBe(EMAIL_MESSAGE);
    expect.soft(csvRows.get(3)?.[7]).toBe(EMAIL_FIX);
    expect.soft(csvRows.get(4)?.[6]).toBe(PHONE_MESSAGE);
    expect.soft(csvRows.get(4)?.[7]).toBe(PHONE_FIX);
    expect
      .soft((csvRows.get(5)?.[6] ?? "").split(" / ").sort())
      .toEqual([EMAIL_MESSAGE, PHONE_MESSAGE].sort());
    expect
      .soft((csvRows.get(5)?.[7] ?? "").split(" / ").sort())
      .toEqual([EMAIL_FIX, PHONE_FIX].sort());
    evidence("실패한 줄 내려받기", { rows: [...csvRows.keys()], bytes: raw.bytes.length });

    // 고쳐서 새 파일로 올릴 때 쓰는 파일이므로, 내려받은 CSV를 그대로 올려 매핑·미리보기가 되는지 본다(실행하지 않는다).
    const reupload = await uploadToMapping(page, "CUSTOMER", {
      name: FAILED_ROWS_FILE,
      mimeType: "text/csv",
      buffer: raw.bytes,
    });
    const reuploadDefaults = await readMapping(page, must(table1[0], "제목 줄"));
    evidence("실패한 줄 CSV 다시 올리기 매핑", reuploadDefaults);
    for (const column of SHEETS_HEADERS) {
      expect(reuploadDefaults[column], `${column} 열`).toBe(
        {
          고객번호: "customerSourceId",
          고객명: "customerName",
          연락처: "customerPhone",
          이메일: "customerEmail",
          고객메모: "customerMemo",
        }[column],
      );
    }
    for (const column of ["원본 행 번호", "실패 원인", "고치는 방법"]) {
      expect(reuploadDefaults[column], `${column} 열은 표준 항목이 아니다`).not.toMatch(
        /^customer/,
      );
    }
    await confirmMapping(page, reupload.batchId, `google-sheets-${TAG}-retry-file`);
    expect(await summaryCount(page, "행 수")).toBe(3);
    expect(await summaryCount(page, "오류 행")).toBe(3);

    // 실패한 줄만 고친다: 3행·4행은 모두, 5행은 이메일만 고쳐 일부 실패가 남게 한다.
    await page.goto(`/import/${batchId}`);
    await expect(failedItems(page)).toHaveCount(3);
    const fixedEmail3 = `gs${TAG}fix3@example.com`;
    const fixedPhone4 = "010-3100-1004";
    const fixedEmail5 = `gs${TAG}fix5@example.com`;
    const item3 = failedItems(page).filter({ hasText: "파일 3행" });
    await item3.getByLabel("이메일").fill(fixedEmail3);
    await item3.getByRole("button", { name: "고친 값 저장" }).click();
    await expect(item3.getByText("고침 저장됨")).toBeVisible();
    const item4 = failedItems(page).filter({ hasText: "파일 4행" });
    await item4.getByLabel("연락처", { exact: true }).fill(fixedPhone4);
    await item4.getByRole("button", { name: "고친 값 저장" }).click();
    await expect(item4.getByText("고침 저장됨")).toBeVisible();
    const item5 = failedItems(page).filter({ hasText: "파일 5행" });
    await item5.getByLabel("이메일").fill(fixedEmail5);
    await item5.getByRole("button", { name: "고친 값 저장" }).click();
    await expect
      .poll(async () => {
        const row = (await readRows(page, batchId, "FAILED")).rows.find((r) => r.rowNumber === 5);
        return row?.fields.find((field) => field.field === "customerEmail");
      })
      .toMatchObject({ value: fixedEmail5, corrected: true });

    // 고친 값이 내려받는 파일에도 반영되고, 아직 처리 전이라 세 줄이 그대로 있다.
    const corrected = await rawFailedRows(page, batchId);
    expectCsvDownload(corrected);
    const correctedRows = byRowNumber(decodeFailedRows(corrected.bytes));
    expect.soft([...correctedRows.keys()].sort((a, b) => a - b)).toEqual([3, 4, 5]);
    expect.soft(correctedRows.get(3)?.[4], "3행 이메일(고친 값)").toBe(fixedEmail3);
    expect.soft(correctedRows.get(4)?.[3], "4행 연락처(고친 값)").toBe(fixedPhone4);
    expect.soft(correctedRows.get(5)?.[4], "5행 이메일(고친 값)").toBe(fixedEmail5);

    // 실패한 줄만 다시 처리: 이번 달 횟수를 더 쓰지 않는다.
    const quotaBeforeRetry = await readQuota(page);
    await page.getByRole("button", { name: "실패한 줄만 다시 처리" }).click();
    await expectCounts(page, batchId, { total: 6, succeeded: 5, failed: 1, skipped: 0 });
    expect(await readQuota(page), "재처리는 횟수를 쓰지 않는다").toBe(quotaBeforeRetry);
    for (const row of [first, second, third, fifth, sixth]) {
      expect(await findCustomers(page, row.name), `${row.name} 이전 결과`).toHaveLength(1);
    }
    expect(await findCustomers(page, fourth.name), "5행은 연락처가 틀려 아직 실패").toHaveLength(0);
    const secondId = must((await findCustomers(page, second.name))[0], "고객").customerId;
    // 재처리로 만들어진 고객에는 고친 값이 저장되고, 고치지 않은 칸은 원본 그대로다.
    await expectStoredCustomer(page, secondId, {
      name: second.name,
      phone: second.phone,
      email: fixedEmail3,
      memo: second.memo,
    });
    const thirdId = must((await findCustomers(page, third.name))[0], "고객").customerId;
    await expectStoredCustomer(page, thirdId, {
      name: third.name,
      phone: fixedPhone4,
      email: third.email,
      memo: third.memo,
    });
    for (const row of [first, fifth, sixth]) {
      const id = must((await findCustomers(page, row.name))[0], "고객").customerId;
      await expectStoredCustomer(page, id, {
        name: row.name,
        phone: row.phone,
        email: row.email,
        memo: row.memo,
      });
    }

    // 남은 실패는 5행 하나이고 원인은 연락처뿐이다. 내려받는 파일도 한 줄만 남는다.
    const remaining = await readRows(page, batchId, "FAILED");
    expect(remaining.rows.map((row) => row.rowNumber)).toEqual([5]);
    expect(must(remaining.rows[0], "남은 실패 줄").issues.map((issue) => issue.code)).toEqual([
      "INVALID_PHONE_FORMAT",
    ]);
    await expect(failedItems(page)).toHaveCount(1);
    const afterRetry = await rawFailedRows(page, batchId);
    expectCsvDownload(afterRetry);
    const afterRows = byRowNumber(decodeFailedRows(afterRetry.bytes));
    expect.soft([...afterRows.keys()]).toEqual([5]);
    expect.soft(afterRows.get(5)?.[6], "남은 5행의 실패 원인").toBe(PHONE_MESSAGE);

    // 새로고침해도 작업 결과를 다시 읽는다.
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`));
    await expectCounts(page, batchId, { total: 6, succeeded: 5, failed: 1, skipped: 0 });
    await expect(failedItems(page)).toHaveCount(1);
    await expect(failedItems(page).filter({ hasText: "파일 5행" })).toHaveCount(1);

    // 가져오기 이력에서 다시 열 수 있다.
    await page.goto("/import");
    const history = page.getByRole("table", { name: "가져오기 이력" });
    await expect(history).toBeVisible();
    await history.getByRole("link", { name: fileName }).first().click();
    await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`));
    await expectCounts(page, batchId, { total: 6, succeeded: 5, failed: 1, skipped: 0 });

    // 성공한 줄에서 만들어진 고객의 상세로 이동한다.
    await page.getByRole("tab", { name: "성공 5건" }).click();
    const successItems = page.getByRole("list", { name: "성공한 줄" }).locator(":scope > li");
    await expect(successItems).toHaveCount(5);
    const apiRow = must(
      (await readRows(page, batchId, "SUCCEEDED")).rows.find(
        (row) => row.rowNumber === first.fileRow,
      ),
      "첫 줄 결과",
    );
    expect(apiRow.targetId).toBe(firstId);
    await successItems
      .filter({ hasText: first.name })
      .getByRole("link", { name: "고객 보기" })
      .click();
    await expect(page).toHaveURL(new RegExp(`/customers/${firstId}$`));
    await expect(page.getByText(first.name).first()).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`));
    await page.getByRole("link", { name: "고객 목록 보기" }).click();
    await expect(page).toHaveURL(/\/customers$/);
  } finally {
    await context.close();
  }
});

test("원본 100열의 실패한 줄을 내려받아 고친 뒤 새 파일로 한 번만 가져온다", async ({
  browser,
}) => {
  test.skip(process.env.NEXT_PUBLIC_IMPORT_RETRY_CSV !== "enabled", "재업로드용 CSV 미개방");
  test.setTimeout(480_000);
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    const headers = [
      ...SHEETS_HEADERS,
      "원본 행 번호",
      "실패 원인",
      "고치는 방법",
      ...Array.from({ length: 92 }, (_, i) => `사용자열${i + 1}`),
    ];
    const values = (tag: string, phone: string, email: string) => [
      `원본-${TAG}-${tag}`,
      `재업로드${tag}${TAG}`,
      phone,
      email,
      "현장메모",
      "원래번호",
      "업무사유",
      "업무방법",
      ...Array.from({ length: 92 }, (_, i) => `내용${i + 1}`),
    ];
    const good = values("가", "010-3900-0001", "a@example.com");
    const bad = values("나", "010-3900-0002", "형식오류");
    const source = `wide-${TAG}`;
    const { batchId } = await uploadToMapping(page, "CUSTOMER", {
      name: "원본100열.csv",
      mimeType: "text/csv",
      buffer: Buffer.from([headers, good, bad].map((row) => row.join(",")).join("\r\n")),
    });
    await confirmMapping(page, batchId, source);
    await executeAndWait(page, batchId);
    await expectCounts(page, batchId, { total: 2, succeeded: 1, failed: 1, skipped: 0 });
    const report = await rawFailedRows(page, batchId);
    expectCsvDownload(report);
    const reportTable = decodeFailedRows(report.bytes);
    expect(reportTable[0]).toEqual(["원본 행 번호", ...headers, "실패 원인", "고치는 방법"]);
    expect(reportTable[1]?.slice(1, 101)).toEqual(bad);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.waitForResponse((r) =>
        r.url().endsWith(`/api/import-batches/${batchId}/failed-rows.csv?retry=true`),
      ),
      page.getByRole("button", { name: "재업로드용 내려받기 (CSV)" }).click(),
    ]);
    const name = "이전_재업로드.csv";
    expect(download.suggestedFilename()).toBe(name);
    const saved = readFileSync(await download.path());
    // 브라우저의 텍스트 응답은 디버깅 프로토콜에서 BOM이 빠질 수 있어 같은 로그인으로 원본 바이트를 받는다.
    const raw = await rawFailedRows(page, batchId, true);
    expectCsvDownload(raw, name);
    expect(saved.equals(raw.bytes), "재업로드용 저장 파일과 서버 원본의 바이트 일치").toBe(true);
    expect(decodeFailedRows(saved)).toEqual([headers, bad]);
    const corrected = Buffer.from(saved.toString("utf8").replace("형식오류", "b@example.com"));
    const retry = await uploadToMapping(page, "CUSTOMER", {
      name,
      mimeType: "text/csv",
      buffer: corrected,
    });
    await expect(retry.table.locator("tbody tr")).toHaveCount(100);
    await confirmMapping(page, retry.batchId, source);
    expect(await summaryCount(page, "오류 행")).toBe(0);
    await executeAndWait(page, retry.batchId);
    await expectCounts(page, retry.batchId, { total: 1, succeeded: 1, failed: 0, skipped: 0 });
    expect(await findCustomers(page, must(good[1], "성공 고객"))).toHaveLength(1);
    const customers = await findCustomers(page, must(bad[1], "수정 고객"));
    expect(customers).toHaveLength(1);
    // 표준 5열 밖의 원본 업무 값도 고객 메모에 한 번씩, 원래 열 이름과 순서로 보존된다.
    const extras = headers.slice(SHEETS_HEADERS.length).map((column, index) => {
      const value = must(bad[index + SHEETS_HEADERS.length], column);
      return `${column}: ${value}`;
    });
    expect(extras).toHaveLength(95);
    await expectStoredCustomer(page, must(customers[0], "고객").customerId, {
      name: must(bad[1], "이름"),
      phone: must(bad[2], "연락처"),
      email: "b@example.com",
      memo: ["현장메모", "", "[이전 자료 원본 열]", ...extras].join("\n"),
    });
    // 합성 원본과 모든 칸이 정확히 일치한 파일만 Excel 대사용으로 남긴다.
    await download.saveAs(`synthetic-retry/${name}`);
    evidence("100열 재업로드 후 고객 대사", { rows: 1, columns: headers.length });
  } finally {
    await context.close();
  }
});

test("구글 시트·엑셀 xlsx: 시트 고르기 → 직접 매핑 → 앞자리 0이 빠진 번호는 실패 → 고쳐 재처리", async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    const { xlsx, rows } = googleSheetsXlsx(TAG);
    const fileName = `구글시트-${TAG}.xlsx`;
    const quotaBefore = await readQuota(page);
    expect(quotaBefore, "사무소 B의 이번 달 가져오기 실행 횟수가 없습니다").toBeGreaterThanOrEqual(
      1,
    );
    const { batchId, body, table } = await uploadToMapping(page, "CUSTOMER", {
      name: fileName,
      mimeType: XLSX_MIME,
      buffer: xlsx,
    });
    evidence("xlsx 업로드", { batchId, sheets: body.sheets, selected: body.selectedSheetName });
    expect(body.sheets).toEqual([
      expect.objectContaining({ name: "안내", rowCount: 1, columnCount: 1 }),
      expect.objectContaining({ name: XLSX_DATA_SHEET, rowCount: 3, columnCount: 5 }),
    ]);
    expect(body.selectedSheetName).toBe("안내");

    // 안내 시트가 앞에 있으므로 자료가 든 시트로 바꾼다. 버전을 If-Match로 보낸다.
    const sheetChanged = page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        new URL(r.url()).pathname === `/api/import-batches/${batchId}/sheet`,
      { timeout: 60_000 },
    );
    await page.getByLabel("가져올 시트").selectOption(XLSX_DATA_SHEET);
    const sheetResponse = await sheetChanged;
    expect(sheetResponse.status()).toBe(200);
    expect(sheetResponse.request().headers()["if-match"]).toMatch(/^\d+$/);
    expect((await readBatch(page, batchId)).selectedSheetName).toBe(XLSX_DATA_SHEET);
    // 필수로 요구하는 것은 '새 시트의 열이 표시되고 그 열로 매핑을 확정할 수 있다'뿐이다.
    // 관측한 현행 동작: 시트 변경 직후 매핑 표가 지난 시트(안내) 열을 든 채 '다른 곳에서 먼저 바뀌었습니다' 배너와
    // '최신 매핑 불러오기' 버튼을 보인다(FE 개선 후보로 별도 보고). 그래서 버튼이 나타나면 눌러 진행하고, 성공 직후 새 열이
    // 바로 보이도록 개선돼도 이 시험은 통과한다.
    const newColumn = mappingSelect(page, "손님표기");
    const reloadMapping = page.getByRole("button", { name: "최신 매핑 불러오기" });
    await expect
      .poll(async () => (await newColumn.count()) > 0 || (await reloadMapping.count()) > 0, {
        message: "새 시트 열이 보이거나 '최신 매핑 불러오기'가 나타나야 한다",
        timeout: 60_000,
      })
      .toBe(true);
    const neededManualReload = (await newColumn.count()) === 0;
    if (neededManualReload) await reloadMapping.click();
    evidence("시트 변경 뒤 매핑 표", { neededManualReload });
    await expect(newColumn).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/다른 곳에서 먼저 바뀌었습니다/)).toHaveCount(0);
    // 안내 시트의 열은 남지 않고, 새 시트의 열 5개만 표에 있다.
    await expect(mappingSelect(page, "이 시트는 안내입니다.")).toHaveCount(0);
    await expect(table.locator("tbody tr")).toHaveCount(XLSX_HEADERS.length);

    // 서버가 알아본 열은 그대로 두고, 알아보지 못한 열은 사람이 직접 연결한다.
    const defaults = await readMapping(page, XLSX_HEADERS);
    evidence("xlsx 기본 매핑", defaults);
    expect(defaults["고객번호"]).toBe("customerSourceId");
    expect(defaults["휴대폰"]).toBe("customerPhone");
    expect(defaults["이메일"]).toBe("customerEmail");
    expect(defaults["손님표기"], "서버가 알아보지 못한 열은 기본으로 추가 정보 보존").toBe(
      "EXTRA_INFO",
    );
    await mappingSelect(page, "손님표기").selectOption("customerName");
    await mappingSelect(page, "참고").selectOption("customerMemo");
    await confirmMapping(page, batchId, `google-xlsx-${TAG}`);
    expect(await summaryCount(page, "행 수")).toBe(3);
    expect(await summaryCount(page, "오류 행")).toBe(1);
    expect(await summaryCount(page, "새로 만들 행")).toBe(2);
    expect(await readPreviewErrors(page, batchId)).toEqual({
      2: [],
      3: [],
      4: ["PHONE_LEADING_ZERO_MISSING"],
    });

    await executeAndWait(page, batchId);
    await expectCounts(page, batchId, { total: 3, succeeded: 2, failed: 1, skipped: 0 });
    expect(await readQuota(page)).toBe(afterRun(quotaBefore));
    const [a, b, c] = three(rows);
    expect(await findCustomers(page, a.name)).toHaveLength(1);
    expect(await findCustomers(page, b.name)).toHaveLength(1);
    expect(await findCustomers(page, c.name)).toHaveLength(0);
    for (const row of [a, b]) {
      const id = must((await findCustomers(page, row.name))[0], "고객").customerId;
      await expectStoredCustomer(page, id, {
        name: row.name,
        phone: row.phone,
        email: row.email,
        memo: row.note,
      });
    }

    // 실패한 줄 파일(xlsx에서 나온 줄): 줄 번호는 시트의 행 번호다.
    const failedApi = await readRows(page, batchId, "FAILED");
    expect(failedApi.rows).toHaveLength(1);
    const failedRow = must(failedApi.rows[0], "실패한 줄");
    expect(failedRow.rowNumber).toBe(c.fileRow);
    expect(failedRow.issues.map((issue) => issue.code)).toEqual(["PHONE_LEADING_ZERO_MISSING"]);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: FAILED_ROWS_BUTTON }).click(),
    ]);
    expectSavedCsvName(download.suggestedFilename());
    const raw = await rawFailedRows(page, batchId);
    expectCsvDownload(raw);
    expect.soft(readFileSync(await download.path()).equals(raw.bytes)).toBe(true);
    const csvTable = decodeFailedRows(raw.bytes);
    expect.soft(csvTable[0]).toEqual(["원본 행 번호", ...XLSX_HEADERS, "실패 원인", "고치는 방법"]);
    expect.soft(csvTable, "제목 줄과 실패한 줄 1건").toHaveLength(2);
    const line = byRowNumber(csvTable).get(c.fileRow);
    expect.soft(line?.[1]).toBe(c.sourceId);
    expect.soft(line?.[2]).toBe(c.name);
    expect.soft(line?.[3], "실패한 줄 파일의 연락처는 원본 숫자 값 그대로").toBe(c.phone);
    expect.soft(line?.[4]).toBe(c.email);
    expect.soft(line?.[5]).toBe(c.note);
    expect.soft(line?.[6]).toBe(failedRow.issues.map((issue) => issue.message).join(" / "));
    expect.soft(line?.[7]).toBe(failedRow.issues.map((issue) => issue.fix).join(" / "));
    evidence("xlsx 실패한 줄", { cause: line?.[6] });

    // 앞자리 0을 되살려 고치고 재처리하면 3건 모두 가져온다.
    const item = failedItems(page).filter({ hasText: `파일 ${c.fileRow}행` });
    const fixedPhone = "010-3200-2003";
    await item.getByLabel("연락처", { exact: true }).fill(fixedPhone);
    await item.getByRole("button", { name: "고친 값 저장" }).click();
    await expect(item.getByText("고침 저장됨")).toBeVisible();
    await page.getByRole("button", { name: "실패한 줄만 다시 처리" }).click();
    await expectCounts(page, batchId, { total: 3, succeeded: 3, failed: 0, skipped: 0 });
    expect(await findCustomers(page, c.name)).toHaveLength(1);
    // 재처리로 만들어진 고객에 고친 연락처가 저장된다(BE 정규화: 휴대전화는 010-0000-0000 형식).
    const cId = must((await findCustomers(page, c.name))[0], "고객").customerId;
    await expectStoredCustomer(page, cId, {
      name: c.name,
      phone: fixedPhone,
      email: c.email,
      memo: c.note,
    });
    expect(await readQuota(page)).toBe(afterRun(quotaBefore));
    await expect(page.getByRole("button", { name: FAILED_ROWS_BUTTON })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("제품 샘플 매물 CSV: 내려받은 파일 그대로 올려 자동 매핑 → 실행 → 매물 상세 이동", async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    const quotaBefore = await readQuota(page);
    expect(quotaBefore, "사무소 B의 이번 달 가져오기 실행 횟수가 없습니다").toBeGreaterThanOrEqual(
      1,
    );
    await page.goto("/import");
    await page.getByLabel("가져올 자료").selectOption("PROPERTY");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: "샘플 파일 내려받기 (CSV)" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("사이로_매물_이전_샘플.csv");
    const sample = readFileSync(await download.path());
    expect(sample.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    const sampleRows = parseCsv(
      new TextDecoder("utf-8", { fatal: true }).decode(sample.subarray(3)),
    );
    const headers = [
      "매물번호",
      "매물명",
      "주소",
      "상세주소",
      "전용면적(㎡)",
      "공용면적(㎡)",
      "공급면적(㎡)",
      "대지면적(㎡)",
      "연면적(㎡)",
      "입주 가능일",
      "관리비(원)",
      "점유상태",
    ];
    expect(sampleRows[0]).toEqual(headers);
    expect(sampleRows.map((row) => row[1])).toEqual(["매물명", "해든빌", "서울타워", "한강뷰"]);

    const { batchId } = await uploadToMapping(page, "PROPERTY", {
      name: "사이로_매물_이전_샘플.csv",
      mimeType: "text/csv",
      buffer: sample,
    });
    const defaults = await readMapping(page, headers);
    evidence("샘플 매물 CSV 자동 매핑", defaults);
    expect(defaults["매물번호"]).toBe("propertySourceId");
    expect(defaults["매물명"]).toBe("propertyName");
    expect(defaults["주소"]).toBe("propertyAddress");
    expect(defaults["상세주소"]).toBe("propertyAddressDetail");
    expect(defaults["점유상태"]).toBe("occupancyStatus");
    expect(defaults["전용면적(㎡)"]).toBe("exclusiveAreaSqm");
    expect(defaults["공용면적(㎡)"]).toBe("commonAreaSqm");
    expect(defaults["공급면적(㎡)"]).toBe("supplyAreaSqm");
    expect(defaults["대지면적(㎡)"]).toBe("landAreaSqm");
    expect(defaults["연면적(㎡)"]).toBe("grossFloorAreaSqm");
    expect(defaults["입주 가능일"]).toBe("moveInDate");
    expect(defaults["관리비(원)"]).toBe("maintenanceFeeAmount");
    await confirmMapping(page, batchId, `sample-property-${TAG}`);
    expect(await summaryCount(page, "행 수")).toBe(3);
    expect(await summaryCount(page, "오류 행")).toBe(0);
    expect(await summaryCount(page, "새로 만들 행")).toBe(3);

    await executeAndWait(page, batchId);
    await expectCounts(page, batchId, { total: 3, succeeded: 3, failed: 0, skipped: 0 });
    expect(await readQuota(page)).toBe(afterRun(quotaBefore));
    await expect(page.getByRole("button", { name: FAILED_ROWS_BUTTON })).toHaveCount(0);

    // 성공한 줄마다 만들어진 매물이 있고, 상세로 이동하면 같은 이름이다.
    const succeeded = await readRows(page, batchId, "SUCCEEDED");
    const names = succeeded.rows.map((row) => row.label).sort();
    expect(names).toEqual(["서울타워", "한강뷰", "해든빌"]);
    const ids = succeeded.rows.map((row) => row.targetId);
    expect(new Set(ids).size).toBe(3);
    // 저장된 매물이 샘플 파일의 값과 같다(이름·주소·상세주소·면적·입주일·관리비·점유상태).
    const occupancy: Record<string, string> = { 공실: "VACANT", 임차인: "TENANT_OCCUPIED" };
    // 모르는 면적은 빈칸으로 두며, 서버도 0이 아니라 값 없음으로 저장해야 한다.
    const area = (value: unknown) =>
      value === undefined || value === null || value === "" ? null : Number(value);
    for (const row of succeeded.rows) {
      const property = await pageApi<{
        name?: string;
        address?: string | null;
        addressDetail?: string | null;
        exclusiveAreaSqm?: number | null;
        commonAreaSqm?: number | null;
        supplyAreaSqm?: number | null;
        landAreaSqm?: number | null;
        grossFloorAreaSqm?: number | null;
        moveInDate?: string | null;
        maintenanceFeeAmount?: number | null;
        occupancyStatus?: string;
      }>(page, "GET", `/api/properties/${row.targetId}`);
      expect(property.status).toBe(200);
      const source = must(
        sampleRows.find((line) => line[1] === row.label),
        `${row.label} 샘플 줄`,
      );
      expect(
        {
          name: property.body.name,
          address: property.body.address,
          addressDetail: property.body.addressDetail,
          exclusiveAreaSqm: area(property.body.exclusiveAreaSqm),
          commonAreaSqm: area(property.body.commonAreaSqm),
          supplyAreaSqm: area(property.body.supplyAreaSqm),
          landAreaSqm: area(property.body.landAreaSqm),
          grossFloorAreaSqm: area(property.body.grossFloorAreaSqm),
          moveInDate: property.body.moveInDate,
          maintenanceFeeAmount: Number(property.body.maintenanceFeeAmount),
          occupancyStatus: property.body.occupancyStatus,
        },
        `${row.label} 저장된 값`,
      ).toEqual({
        name: source[1],
        address: source[2],
        addressDetail: source[3],
        exclusiveAreaSqm: area(source[4]),
        commonAreaSqm: area(source[5]),
        supplyAreaSqm: area(source[6]),
        landAreaSqm: area(source[7]),
        grossFloorAreaSqm: area(source[8]),
        moveInDate: source[9],
        maintenanceFeeAmount: Number(source[10]),
        occupancyStatus: occupancy[source[11] ?? ""],
      });
    }
    const items = page.getByRole("list", { name: "성공한 줄" }).locator(":scope > li");
    await expect(items).toHaveCount(3);
    const target = must(
      succeeded.rows.find((row) => row.label === "해든빌"),
      "해든빌 줄",
    );
    await items.filter({ hasText: "해든빌" }).getByRole("link", { name: "매물 보기" }).click();
    await expect(page).toHaveURL(new RegExp(`/properties/${target.targetId}$`));
    await expect(page.getByText("해든빌").first()).toBeVisible();
    importedPropertyId = target.targetId;
    await page.goBack();
    await page.getByRole("link", { name: "매물 목록 보기" }).click();
    await expect(page).toHaveURL(/\/properties$/);
  } finally {
    await context.close();
  }
});

test("가져온 매물과 고객으로 계약까지: 임시저장 매물의 담당자 보완 → 활성 등록 → 고객 연결 → 체결 등록", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const propertyId = must(importedPropertyId, "앞 시험에서 가져온 매물");
  const customerName = six(googleSheetsCustomers(TAG).rows)[0].name;
  const { context, page } = await loginAs(browser, world.b.owner.email);
  const readProperty = async () => {
    const found = await pageApi<{ registrationStage?: string; managingMembershipId?: number }>(
      page,
      "GET",
      `/api/properties/${propertyId}`,
    );
    expect(found.status).toBe(200);
    return found.body;
  };
  try {
    await page.goto(`/properties/${propertyId}`);
    const customerId = must(
      (await findCustomers(page, customerName))[0],
      "앞 시험에서 가져온 고객",
    ).customerId;
    const before = await readProperty();
    evidence("가져온 매물의 처음 단계", { stage: before.registrationStage });
    if (before.registrationStage === "DRAFT") {
      await page.goto(`/properties/${propertyId}/edit`);
      await page.getByLabel("담당자", { exact: true }).selectOption({ label: world.b.owner.name });
      await page.getByRole("button", { name: "활성 등록으로 전환" }).click();
      await expect(page).toHaveURL(new RegExp(`/properties/${propertyId}$`), { timeout: 30_000 });
    }
    expect((await readProperty()).registrationStage).toBe("ACTIVE");

    await page.goto(`/contracts/new?propertyId=${propertyId}`);
    await expect(page.getByRole("heading", { name: "계약 등록" })).toBeVisible();
    await page.getByLabel(/거래 유형/).selectOption("SALE");
    await page.getByLabel(/담당자/).selectOption({ label: world.b.owner.name });
    await page.getByLabel("매도·임대인 1 이름").fill("합성매도인");
    await page.getByRole("combobox", { name: "매수·임차인 1 고객 연결" }).fill(customerName);
    await page
      .getByRole("listbox", { name: "고객 후보" })
      .getByRole("option")
      .filter({ hasText: customerName })
      .first()
      .click();
    await expect(page.getByLabel("매수·임차인 1 이름")).toHaveValue(customerName);
    const day = (offset: number) =>
      new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
        new Date(Date.now() + clockOffsetMs() + offset * 86_400_000),
      );
    await page.getByLabel("체결일", { exact: true }).fill(day(-1));
    await page.getByLabel("매매가 (원)", { exact: true }).fill("450000000");
    await page.getByLabel("잔금 예정일", { exact: true }).fill(day(30));
    const signed = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        new URL(r.url()).pathname === `/api/properties/${propertyId}/contracts`,
    );
    await page.getByRole("button", { name: "체결 등록" }).click();
    const response = await signed;
    expect(response.status(), "체결 등록 응답").toBe(201);
    await expect(page).toHaveURL(/\/contracts\/\d+$/, { timeout: 30_000 });
    const contractId = Number(new URL(page.url()).pathname.split("/").at(-1));
    const contract = await pageApi<{
      contractStatus: string;
      buyerTenantParties: { name: string; customerId?: number | null }[];
    }>(page, "GET", `/api/contracts/${contractId}`);
    expect(contract.status).toBe(200);
    expect(contract.body.contractStatus).toBe("SIGNED");
    expect(contract.body.buyerTenantParties[0]).toMatchObject({ name: customerName, customerId });
    evidence("가져온 자료로 계약", { status: contract.body.contractStatus });
  } finally {
    await context.close();
  }
});

test("기존 8열 매물 CSV: 면적 열이 늘기 전에 내려받은 샘플 양식도 오류 없이 미리보기까지 간다", async ({
  browser,
}) => {
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    const quotaBefore = await readQuota(page);
    const headers = [
      "매물번호",
      "매물명",
      "주소",
      "상세주소",
      "전용면적(㎡)",
      "입주 가능일",
      "관리비(원)",
      "점유상태",
    ];
    const lines = [
      headers,
      [
        `OLD-${TAG}-1`,
        "옛양식빌라",
        "서울 강남구 테헤란로 1",
        "101호",
        "84.5",
        "2026-03-05",
        "50000",
        "공실",
      ],
      [
        `OLD-${TAG}-2`,
        "옛양식타워",
        "서울 중구 세종대로 2",
        "502호",
        "",
        "2026-04-01",
        "120000",
        "임차인",
      ],
    ];
    const { batchId } = await uploadToMapping(page, "PROPERTY", {
      name: `기존8열-${TAG}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(`\uFEFF${lines.map((line) => line.join(",")).join("\r\n")}\r\n`, "utf8"),
    });
    expect(await readMapping(page, headers)).toEqual({
      매물번호: "propertySourceId",
      매물명: "propertyName",
      주소: "propertyAddress",
      상세주소: "propertyAddressDetail",
      "전용면적(㎡)": "exclusiveAreaSqm",
      "입주 가능일": "moveInDate",
      "관리비(원)": "maintenanceFeeAmount",
      점유상태: "occupancyStatus",
    });
    await confirmMapping(page, batchId, `old-property-${TAG}`);
    expect(await summaryCount(page, "행 수")).toBe(2);
    expect(await summaryCount(page, "오류 행")).toBe(0);
    expect(await summaryCount(page, "새로 만들 행")).toBe(2);
    // 미리보기까지만 확인하고 실행하지 않았으므로 이번 달 횟수는 줄지 않는다.
    expect(await readQuota(page)).toBe(quotaBefore);
  } finally {
    await context.close();
  }
});

function standardFixture(prefix: string, count: number): UploadFile {
  const customers = Array.from({ length: 30 }, (_, i) => [
    String(i + 1).padStart(5, "0"),
    `${prefix}고객${i + 1}`,
    null,
    null,
    null,
    null,
    "합성 메모",
  ]);
  const properties = Array.from({ length: count }, (_, i) => [
    String(i + 1).padStart(5, "0"),
    `${prefix}매물${i + 1}`,
    `합성시험로 ${i + 1}`,
  ]);
  return {
    name: "office.xlsx",
    mimeType: XLSX_MIME,
    buffer: buildXlsx([
      { name: "고객", rows: [workbook.고객, ...customers] },
      { name: "매물", rows: [workbook.매물, ...properties] },
    ]),
  };
}

async function openStandard(page: Page, target: Target, file: UploadFile, source: string) {
  const { batchId, body } = await uploadToMapping(page, target, file);
  const sheet = page.getByLabel("가져올 시트");
  const expected = target === "PROPERTY" ? "매물" : "고객";
  expect(body.selectedSheetName).toBe(expected);
  expect((await readBatch(page, batchId)).selectedSheetName).toBe(expected);
  await expect(sheet).toHaveValue(expected);
  if (target === "PROPERTY") {
    // 자동 선택이 맞아도 사용자가 다른 시트로 변경할 수 있다.
    await sheet.selectOption("고객");
    await expect(page.getByText(/현재 고객 시트가 선택되어 있습니다/)).toBeVisible();
    await expect(page.getByRole("button", { name: "매핑 확정하고 미리보기" })).toBeDisabled();
    expect((await readBatch(page, batchId)).selectedSheetName).toBe("고객");
    await sheet.selectOption("매물");
    await expect(sheet).toHaveValue(expected);
    expect((await readBatch(page, batchId)).selectedSheetName).toBe(expected);
    await expect(page.getByText(/현재 고객 시트가 선택되어 있습니다/)).toHaveCount(0);
    await expect(mappingSelect(page, "매물명")).toHaveValue("propertyName");
    await expect(mappingSelect(page, "매물번호")).toHaveValue("propertySourceId");
    await expect(mappingSelect(page, "기본주소")).toHaveValue("propertyAddress");
  } else {
    await expect(mappingSelect(page, "고객명")).toHaveValue("customerName");
    await expect(mappingSelect(page, "고객번호")).toHaveValue("customerSourceId");
  }
  await confirmMapping(page, batchId, source);
  return batchId;
}

async function checkActivation(page: Page, batchId: number, prefix: string, count: number) {
  const office = world.b.officeId;
  expect(DB_CONTAINER).toBe("sairo-launch-postgres");
  expect(DB_NAME).toBe("sairo_launch_e2e");
  if (!Number.isSafeInteger(office) || !/^[a-z]+$/.test(prefix))
    throw new Error("합성 사무소 확인 실패");
  const owner = Number(
    sqlValue(
      `SELECT id FROM office_membership WHERE office_id=${office} AND role='OWNER' AND status='APPROVED' ORDER BY id LIMIT 1`,
    ),
  );
  expect(owner).toBeGreaterThan(0);
  const activation = await pageApi<{
    activeCount: number;
    draftCount: number;
    totalElements: number;
    defaultManagingMembershipId: number;
  }>(page, "GET", `/api/import-batches/${batchId}/property-activation?page=0&size=25`);
  expect(activation.status).toBe(200);
  expect(activation.body).toMatchObject({
    activeCount: count,
    draftCount: 0,
    totalElements: count,
    defaultManagingMembershipId: owner,
  });
  const key = prefix + "매물";
  expect(
    Number(
      sqlValue(`SELECT count(DISTINCT name) FROM property WHERE office_id=${office} AND name LIKE '${key}%'
    AND managing_membership_id=${owner} AND registration_stage='ACTIVE'
    AND exclusive_area_sqm IS NULL AND common_area_sqm IS NULL AND supply_area_sqm IS NULL
    AND land_area_sqm IS NULL AND gross_floor_area_sqm IS NULL`),
    ),
  ).toBe(count);
  const visits = await pageApi<{ totalElements: number }>(
    page,
    "GET",
    `/api/properties?searchScope=VISIT&registrationStage=ACTIVE&keyword=${encodeURIComponent(key)}&page=0&size=25`,
  );
  expect(visits.status).toBe(200);
  expect(visits.body.totalElements).toBe(count);
  evidence("T02 담당자·빈 면적 5종·활성·방문 후보 대사", { rows: count });
}

// 같은 합성 사무소에서 간편 2회, 기존 양식 3회 실행. 같은 출처 재반입은 중복 미리보기까지이며 새 행을 만들지 않는다.

test("화면에서 받은 간편 양식 한 부를 고객·매물로 따로 가져오고 중복을 확인한다", async ({
  browser,
}) => {
  const { context, page } = await loginAs(browser, world.b.owner.email);
  const prefix = "simple" + TAG;
  const source = "book-" + prefix;
  try {
    await page.goto("/import");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: /고객·매물 간편 양식/ }).click(),
    ]);
    const blank = readFileSync(await download.path());
    expect(blank.equals(readFileSync("public/import-simple.xlsx"))).toBe(true);
    const buffer = execFileSync("python3", ["scripts/fill-import-example.py", prefix], {
      input: blank,
    });
    const file = { name: download.suggestedFilename(), mimeType: XLSX_MIME, buffer };
    for (const target of ["CUSTOMER", "PROPERTY"] as const) {
      const id = await openStandard(page, target, file, source);
      expect(await summaryCount(page, "새로 만들 행")).toBe(30);
      expect(await summaryCount(page, "오류 행")).toBe(0);
      await executeAndWait(page, id);
      await expectCounts(page, id, { total: 30, succeeded: 30, failed: 0, skipped: 0 });
      expect(DB_CONTAINER).toBe("sairo-launch-postgres");
      expect(DB_NAME).toBe("sairo_launch_e2e");
      if (!Number.isSafeInteger(id) || !Number.isSafeInteger(world.b.officeId))
        throw new Error("합성 배치 확인 실패");
      const sourceCount = sqlValue(`SELECT count(DISTINCT source_id) FROM import_record_link
        WHERE office_id=${world.b.officeId} AND batch_id=${id} AND source_type='${target}'
        AND source_id ~ '^[0-9]{5}$' AND source_id BETWEEN '00001' AND '00030'`);
      expect(Number(sourceCount)).toBe(30);
      if (target === "CUSTOMER") {
        const name = prefix + "고객30";
        const customers = await findCustomers(page, name);
        expect(customers).toHaveLength(1);
        await expectStoredCustomer(page, must(customers[0], "고객").customerId, {
          name,
          phone: "010-3700-0030",
          email: "",
          memo: "합성 메모",
        });
        const stored = await pageApi<StoredCustomer>(
          page,
          "GET",
          `/api/customers/${must(customers[0], "고객").customerId}`,
        );
        expect(stored.status).toBe(200);
        expect(stored.body).toMatchObject({
          secondaryPhone: "010-3800-0030",
          isCorporation: false,
        });
      } else {
        await checkActivation(page, id, prefix, 30);
      }
      await openStandard(page, target, file, source);
      expect(await summaryCount(page, "중복 제외")).toBe(30);
      await expect(page.getByRole("button", { name: "가져오기 실행" })).toBeDisabled();
    }
    evidence("간편 양식 내려받기와 같은 원본 재반입", {
      customer: 30,
      property: 30,
      duplicates: 60,
    });
  } finally {
    await context.close();
  }
});

for (const count of [30, 3000]) {
  test(`표준 두 시트 · T02 ${count}건의 내부 활성과 방문 후보를 대사한다`, async ({ browser }) => {
    const { context, page } = await loginAs(browser, world.b.owner.email);
    const prefix = (count === 30 ? "small" : "large") + TAG;
    const file = standardFixture(prefix, count);
    const source = "book-" + prefix;
    try {
      if (count === 30) {
        const customer = await openStandard(page, "CUSTOMER", file, source);
        expect(await summaryCount(page, "새로 만들 행")).toBe(30);
        await executeAndWait(page, customer);
        await expectCounts(page, customer, { total: 30, succeeded: 30, failed: 0, skipped: 0 });
        await page.reload();
        await expectCounts(page, customer, { total: 30, succeeded: 30, failed: 0, skipped: 0 });
        expect(await findCustomers(page, prefix + "고객30")).toHaveLength(1);
        evidence("T01 새로고침과 고객 검색 대사", { rows: 30 });
      }
      const batchId = await openStandard(page, "PROPERTY", file, source);
      expect(await summaryCount(page, "새로 만들 행")).toBe(count);
      await executeAndWait(page, batchId);
      await expectCounts(page, batchId, { total: count, succeeded: count, failed: 0, skipped: 0 });
      await checkActivation(page, batchId, prefix, count);
      const before = await readQuota(page);
      await openStandard(page, "PROPERTY", file, source);
      expect(await summaryCount(page, "중복 제외")).toBe(count);
      expect(await summaryCount(page, "새로 만들 행")).toBe(0);
      await expect(page.getByRole("button", { name: "가져오기 실행" })).toBeDisabled();
      expect(await readQuota(page)).toBe(before);
      await checkActivation(page, batchId, prefix, count);
    } finally {
      await context.close();
    }
  });
}

// 전체 ZIP 다운로드에서 대조한 파일만 사용한다. 이미 자료가 있는 원래 사무소로 재반입하지 않는다.
if (process.env.E2E_EXTENDED_RETURN === "1" && process.env.E2E_RETURN_ROUNDTRIP === "1") {
  test("회수본 V2 빈 사무소 재반입과 같은 출처 중복 대사", async ({ browser, request }) => {
    const destination = must(world.returnOffice, "빈 사무소");
    const office = destination.officeId;
    expect(
      Number.isSafeInteger(office) &&
        office > 0 &&
        office !== world.a.officeId &&
        office !== world.b.officeId,
    ).toBe(true);
    expect(DB_CONTAINER).toBe("sairo-launch-postgres");
    expect(DB_NAME).toBe("sairo_launch_e2e");
    const directory = must(process.env.E2E_RETURN_DIR, "합성 회수본");
    const parts = JSON.parse(readFileSync(join(directory, "parts.json"), "utf8")) as {
      target: Target;
      ids: string[];
      versioned: boolean;
    }[];
    expect(parts.some((p) => p.target === "CUSTOMER")).toBe(true);
    expect(parts.some((p) => p.target === "PROPERTY")).toBe(true);
    expect(parts.some((p) => p.target === "CONTRACT")).toBe(true);
    const { context, page } = await loginAs(browser, destination.owner.email);
    const source = "return-" + TAG;
    try {
      const current = await pageApi<{ officeId: number }>(page, "GET", "/api/offices/current");
      expect(current.status).toBe(200);
      expect(current.body.officeId).toBe(office);
      await ensureSubprocessingConsent(page, browser, request, `R${TAG}`, () => {});
      for (const table of ["customer", "property", "import_record_link"])
        expect(sqlValue(`SELECT count(*) FROM ${table} WHERE office_id=${office}`)).toBe("0");
      for (const [n, part] of parts.entries()) {
        expect(["CUSTOMER", "PROPERTY", "CONTRACT"]).toContain(part.target);
        const file = {
          name: `part-${n}.xlsx`,
          mimeType: XLSX_MIME,
          buffer: readFileSync(join(directory, `part-${n}.xlsx`)),
        };
        const open = async (legacy = false) => {
          const input = legacy
            ? {
                ...file,
                name: `legacy-${n}.xlsx`,
                buffer: readFileSync(join(directory, `legacy-${n}.xlsx`)),
              }
            : file;
          const { batchId } = await uploadToMapping(page, part.target, input);
          const idColumn = {
            CUSTOMER: ["고객번호", "customerSourceId"],
            PROPERTY: ["매물번호", "propertySourceId"],
            CONTRACT: ["계약번호", "contractSourceId"],
          } as const;
          const [idHeader, field] = idColumn[part.target];
          const header = !legacy && part.versioned ? "회수V2" + idHeader : idHeader;
          await expect(mappingSelect(page, header)).toHaveValue(field);
          if (part.target === "PROPERTY") {
            await expect(
              page.getByRole("table", { name: "거래 조건으로 연결할 열" }),
            ).toBeVisible();
            await page.getByLabel("위 내용대로 거래 조건을 연결합니다").press("Space");
            await page.getByLabel("위 내용대로 담당자를 연결합니다").press("Space");
            await page.getByRole("button", { name: "고른 항목 연결" }).click();
            await expect(mappingSelect(page, "거래유형")).toHaveValue("propertyDealType");
            await expect(mappingSelect(page, "매매가(원)")).toHaveValue("propertySalePrice");
            await expect(mappingSelect(page, "담당자")).toHaveValue("propertyManagerName");
          }
          if (part.target !== "CUSTOMER") {
            const fill = page.getByRole("button", { name: "회수본의 미연결 열 채우기" });
            if (await fill.isVisible()) await fill.click();
          }
          if (part.target === "PROPERTY") {
            for (const [column, target] of Object.entries({
              매물건물명: "propertyBuildingName",
              "보증금(원)": "propertyDepositAmount",
              "월세(원)": "propertyMonthlyRentAmount",
            })) {
              await expect(mappingSelect(page, column)).toHaveValue(target);
            }
          }
          if (part.target === "CONTRACT") {
            await expect(mappingSelect(page, "매물번호")).toHaveValue("contractPropertySourceId");
            await expect(mappingSelect(page, "거래유형")).toHaveValue("contractDealType");
          }
          await confirmMapping(page, batchId, source);
          return batchId;
        };
        const requireAssignment = async () => {
          const manager = page.getByLabel("가져올 매물의 기본 담당자", { exact: true });
          await expect(manager).toBeEnabled();
          await expect(manager).toHaveValue("");
          await expect(page.getByRole("button", { name: "가져오기 실행" })).toBeDisabled();
          return manager;
        };
        const total = part.ids.length;
        if (part.versioned && part.target !== "CUSTOMER") {
          await open(true);
          expect(await summaryCount(page, "오류 행")).toBe(0);
          expect(await summaryCount(page, "새로 만들 행")).toBe(total);
          if (part.target === "PROPERTY") await requireAssignment();
          console.log(`SAIRO-EVIDENCE ROUNDTRIP legacy ${part.target} preview=${total}`);
        }
        const batch = await open();
        expect(total).toBeGreaterThan(0);
        expect(await summaryCount(page, "오류 행")).toBe(0);
        expect(await summaryCount(page, "새로 만들 행")).toBe(total);
        if (
          part.target === "PROPERTY" &&
          (part.versioned ||
            (await page.getByLabel("가져올 매물의 기본 담당자", { exact: true }).inputValue()) ===
              "")
        ) {
          const manager = await requireAssignment();
          await manager.selectOption({ label: "회수 시험 담당" });
          console.log("SAIRO-EVIDENCE ROUNDTRIP V2 required explicit assignment before execution");
        }
        await executeAndWait(page, batch);
        await expectCounts(page, batch, { total, succeeded: total, failed: 0, skipped: 0 });
        expect(Number.isSafeInteger(batch)).toBe(true);
        const saved = sqlRows<{ source_id: string }>(
          `SELECT source_id FROM import_record_link WHERE office_id=${office} AND batch_id=${batch} AND source_type='${part.target}'`,
        );
        expect(saved.map((x) => x.source_id).sort()).toEqual([...part.ids].sort());
        await open();
        expect(await summaryCount(page, "중복 제외")).toBe(total);
        expect(await summaryCount(page, "새로 만들 행")).toBe(0);
        await expect(page.getByRole("button", { name: "가져오기 실행" })).toBeDisabled();
        console.log(
          `SAIRO-EVIDENCE ROUNDTRIP ${part.target} rows=${total} links=${saved.length} duplicate=${total}`,
        );
      }
      const links = JSON.parse(readFileSync(join(directory, "links.json"), "utf8")) as Record<
        string,
        string
      >;
      for (const key of ["offer", "signed", "seller", "buyer", "contract"]) {
        expect(typeof links[key]).toBe("string");
        expect(links[key]).toMatch(/^[1-9][0-9]{0,18}$/);
      }
      expect(links.seller).not.toBe(links.buyer);
      expect(links.offer).not.toBe(links.signed);
      expect(
        sqlValue(`SELECT count(*) FROM property_offer o
        JOIN property p ON p.id=o.property_id
        JOIN import_record_link l ON l.target_entity_id=p.id AND l.office_id=p.office_id
          AND l.source_type='PROPERTY' AND l.source_id='${links.offer}'
        JOIN office_membership m ON m.id=p.managing_membership_id AND m.office_id=p.office_id
        WHERE p.office_id=${office} AND o.deal_type='SALE' AND o.sale_price=385000000
          AND m.status='APPROVED' AND m.role='AGENT'`),
      ).toBe("1");
      expect(
        sqlValue(`SELECT count(DISTINCT u.id) FROM contract c
        JOIN import_record_link cl ON cl.target_entity_id=c.id AND cl.office_id=c.office_id
          AND cl.source_type='CONTRACT' AND cl.source_id='${links.contract}'
        JOIN property p ON p.id=c.property_id AND p.office_id=c.office_id
        JOIN import_record_link pl ON pl.target_entity_id=p.id AND pl.office_id=p.office_id
          AND pl.source_type='PROPERTY' AND pl.source_id='${links.signed}'
        JOIN contract_party a ON a.contract_id=c.id AND a.removed_at IS NULL
        JOIN customer u ON u.id=a.customer_id AND u.office_id=c.office_id AND u.name=a.name
        JOIN import_record_link ul ON ul.target_entity_id=u.id AND ul.office_id=c.office_id
          AND ul.source_type='CUSTOMER'
          AND ((a.side='SELLER_LANDLORD' AND ul.source_id='${links.seller}')
            OR (a.side='BUYER_TENANT' AND ul.source_id='${links.buyer}'))
        WHERE c.office_id=${office} AND c.contract_status='SIGNED' AND c.deal_type='SALE'
          AND c.sale_price=450000000 AND p.name LIKE '계약대조매물%'`),
      ).toBe("2");
      console.log(
        "SAIRO-EVIDENCE ROUNDTRIP offer price and assigned agent, signed property and distinct seller and buyer verified",
      );
    } finally {
      await context.close();
    }
  });
}
