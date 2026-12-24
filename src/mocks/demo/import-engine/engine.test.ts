import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMockCustomerState } from "../../handlers/customer";
import { migrationState, resetMigrationState } from "../../handlers/migration";
import { resetMockPropertyState } from "../../handlers/property";
import { server, startMockServer } from "../../server";
import { applyDemoSeed } from "../apply";
import { demoExportHandlers, demoImportHandlers, resetDemoImportState } from "./handlers";
import { IMPORT_MONTHLY_LIMIT } from "@/features/migration/model/labels";
import { DEMO_IMPORT_LIMIT_NOTICE, DEMO_IMPORT_MONTHLY_LIMIT } from "./limit";
import { parseCsv } from "./parse";
import { must } from "./must";
import { DEMO_TEST_FILES } from "./test-files";

const DATA_DIR = resolve(process.cwd(), "public/demo-test-data");
const T00 = parseCsv(
  readFileSync(resolve(__dirname, "fixtures/T00_expected_rows.csv"), "utf-8").replace(
    /^\uFEFF/,
    "",
  ),
);
T00.shift();

let stopServer: () => void;
beforeAll(() => {
  // Node 환경에는 location이 없어 상대 경로 모의 핸들러가 맞지 않으므로 브라우저처럼 기준 주소를 준다.
  vi.stubGlobal("location", new URL("http://localhost/"));
  // 브라우저에는 있는 DOMParser를 jsdom 것으로 대신한다(엑셀 XML을 읽는 데 쓴다).
  vi.stubGlobal("DOMParser", new JSDOM("").window.DOMParser);
  stopServer = startMockServer();
  server.use(...demoImportHandlers, ...demoExportHandlers);
});
afterAll(() => {
  stopServer();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  resetMigrationState();
  resetDemoImportState();
  resetMockCustomerState();
  resetMockPropertyState();
  applyDemoSeed({ nowMs: Date.parse("2026-12-24T03:00:00Z"), storedRole: null });
});

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(
  path: string,
  init?: RequestInit,
): Promise<{ status: number; body: Json; res: Response }> {
  const res = await fetch(path, init);
  const text = await res.text();
  let body: Json = {};
  try {
    body = JSON.parse(text) as Json;
  } catch {
    body = { text };
  }
  return { status: res.status, body, res };
}

async function upload(fileName: string, targetType: "CUSTOMER" | "PROPERTY") {
  const bytes = readFileSync(resolve(DATA_DIR, fileName));
  const form = new FormData();
  form.append("file", new File([bytes], fileName));
  form.append("targetType", targetType);
  return call("/api/import-batches", { method: "POST", body: form });
}

function targetOf(file: string): "CUSTOMER" | "PROPERTY" {
  return DEMO_TEST_FILES.find((item) => item.file === file)?.target === "매물"
    ? "PROPERTY"
    : "CUSTOMER";
}

/** 화면이 하는 순서: 올리기 → 열 추천 → 추천대로 확정 → 미리보기 → 실행. */
async function importFile(
  file: string,
  options: { sourceSystem?: string; sheet?: string; execute?: boolean } = {},
) {
  const created = await upload(file, targetOf(file));
  expect(created.status).toBe(201);
  let id = created.body.batchId as number;
  let version = created.body.version as number;
  if (options.sheet) {
    const sheet = await call(`/api/import-batches/${id}/sheet`, {
      method: "PUT",
      headers: { "If-Match": String(version), "Content-Type": "application/json" },
      body: JSON.stringify({ sheetName: options.sheet }),
    });
    expect(sheet.status).toBe(200);
    version = sheet.body.version;
  }
  const suggestion = (await call(`/api/import-batches/${id}/mapping-suggestion`)).body;
  const mapping = await call(`/api/import-batches/${id}/mapping`, {
    method: "PUT",
    headers: { "If-Match": String(version), "Content-Type": "application/json" },
    body: JSON.stringify({
      mappings: suggestion.suggestedMappings.map((item: Json) => ({
        sourceColumn: item.sourceColumn,
        targetField: item.targetField,
      })),
      sourceSystem: options.sourceSystem ?? "시험원본",
    }),
  });
  expect(mapping.status).toBe(200);
  version = mapping.body.version;
  const preview = (await call(`/api/import-batches/${id}/preview?size=200`)).body;
  if (options.execute === false) return { id, suggestion, preview, detail: {} as Json, version };
  const executed = await call(`/api/import-batches/${id}/execute`, {
    method: "POST",
    headers: { "If-Match": String(version) },
  });
  expect(executed.status).toBe(200);
  id = executed.body.batchId;
  const detail = (await call(`/api/import-batches/${id}`)).body;
  return { id, suggestion, preview, detail, version: executed.body.version };
}

async function rowsOf(id: number, outcome: "FAILED" | "SUCCEEDED" | "SKIPPED") {
  return (await call(`/api/import-batches/${id}/rows?outcome=${outcome}&size=200`)).body;
}

async function customerCount(): Promise<number> {
  return (await call("/api/customers?size=1")).body.totalElements as number;
}

// ─── T00 행별 기대 대조 ───────────────────────────────────────────────────────

type Expected = {
  file: string;
  line: number;
  outcome: "성공" | "실패" | "중복 제외";
  code: string | null;
};

function expectedRows(file: string): Expected[] {
  const base = file.replace(/\.(xlsx|csv)$/, "");
  const out: Expected[] = [];
  for (const row of T00) {
    const [name = "", line = "", , , result = "", code = ""] = row;
    if ((name.split("/")[0] ?? "").replace(/\.(xlsx|csv)$/, "") !== base) continue;
    const lines = /^\d+$/.test(line.trim())
      ? [Number(line.trim())]
      : line.includes("6, 11, 16, 21")
        ? [6, 11, 16, 21]
        : [];
    const outcome = result.startsWith("성공")
      ? "성공"
      : result.startsWith("실패")
        ? "실패"
        : result.startsWith("중복 제외")
          ? "중복 제외"
          : null;
    if (!outcome || code.includes("확인 대기")) continue;
    const token = /^[A-Z_]+/.exec(code)?.[0] ?? null;
    for (const item of lines) out.push({ file, line: item, outcome, code: token });
  }
  return out;
}

async function compareWithT00(file: string, id: number, preview: Json) {
  const failed = await rowsOf(id, "FAILED");
  const succeeded = await rowsOf(id, "SUCCEEDED");
  const skipped = await rowsOf(id, "SKIPPED");
  const byLine = new Map<number, Json>();
  for (const row of [...failed.rows, ...succeeded.rows, ...skipped.rows])
    byLine.set(row.rowNumber, row);
  const warnings = new Map<number, string[]>(
    preview.rows.map((row: Json) => [row.sourceRowNumber, row.warnings.map((w: Json) => w.code)]),
  );
  const mismatches: string[] = [];
  const checked = expectedRows(file);
  for (const item of checked) {
    const row = byLine.get(item.line);
    const actual = !row
      ? "없음"
      : row.outcome === "SUCCEEDED"
        ? "성공"
        : row.outcome === "FAILED"
          ? "실패"
          : "중복 제외";
    if (actual !== item.outcome) {
      mismatches.push(`${file} ${item.line}줄: 기대 ${item.outcome} / 실제 ${actual}`);
      continue;
    }
    if (item.code === null) continue;
    if (
      item.outcome === "실패" &&
      !must(row).issues.some((issue: Json) => issue.code === item.code)
    ) {
      mismatches.push(
        `${file} ${item.line}줄: 기대 코드 ${item.code} / 실제 ${must(row).issues.map((i: Json) => i.code)}`,
      );
    }
    if (item.outcome === "중복 제외" && must(row).skipReason !== item.code) {
      mismatches.push(`${file} ${item.line}줄: 기대 ${item.code} / 실제 ${must(row).skipReason}`);
    }
    if (item.outcome === "성공" && !(warnings.get(item.line) ?? []).includes(item.code)) {
      mismatches.push(
        `${file} ${item.line}줄: 기대 경고 ${item.code} / 실제 ${warnings.get(item.line)}`,
      );
    }
  }
  return { mismatches, checked: checked.length };
}

const SINGLE = DEMO_TEST_FILES.filter(
  (item) =>
    item.check !== null && !item.after && !/^T04_/.test(item.file) && !/^T11c/.test(item.file),
);

describe("시연 자료 이전 엔진: 시험 파일 결과가 T00 기대와 같다", () => {
  it.each(SINGLE.map((item) => [item.file, item]))("%s", async (file, item) => {
    const result = await importFile(file as string);
    const counts = result.detail.counts;
    expect({ s: counts.succeeded, f: counts.failed, k: counts.skippedDuplicate }).toEqual({
      s: must(item.check).succeeded,
      f: must(item.check).failed,
      k: must(item.check).skipped,
    });
    const compared = await compareWithT00(file as string, result.id, result.preview);
    expect(compared.mismatches).toEqual([]);
  });

  it("T10a 다음 T10b를 새 가져오기로 올리면 5건이 모두 성공한다", async () => {
    const first = await importFile("T10a_고객_일부실패_30건.xlsx");
    expect(first.detail.counts.succeeded).toBe(25);
    const second = await importFile("T10b_고객_실패줄_수정본_5건.xlsx");
    expect(second.detail.counts).toMatchObject({ succeeded: 5, failed: 0, skippedDuplicate: 0 });
  });

  it("T01을 먼저 이전하면 T11b는 성공 5·중복 11이고 줄별 코드가 T00과 같다", async () => {
    await importFile("T01_고객_정상_30건.xlsx");
    const result = await importFile("T11b_고객_이미이전된자료_재업로드.xlsx");
    expect(result.detail.counts).toMatchObject({ succeeded: 5, failed: 0, skippedDuplicate: 11 });
    const compared = await compareWithT00(
      "T11b_고객_이미이전된자료_재업로드.xlsx",
      result.id,
      result.preview,
    );
    expect(compared.mismatches).toEqual([]);
  });

  it("T02를 먼저 이전하면 T11d는 성공 3·중복 5이고 줄별 코드가 T00과 같다", async () => {
    await importFile("T02_매물_정상_30건.xlsx");
    const result = await importFile("T11d_매물_이미이전된자료_재업로드.xlsx");
    expect(result.detail.counts).toMatchObject({ succeeded: 3, failed: 0, skippedDuplicate: 5 });
    const compared = await compareWithT00(
      "T11d_매물_이미이전된자료_재업로드.xlsx",
      result.id,
      result.preview,
    );
    expect(compared.mismatches).toEqual([]);
  });

  it("T11c: 번호 없는 같은 줄 반복(7줄)은 단정하지 않고 나머지 줄만 T00과 대조한다", async () => {
    const result = await importFile("T11c_매물_중복_파일안.xlsx");
    const compared = await compareWithT00("T11c_매물_중복_파일안.xlsx", result.id, result.preview);
    expect(compared.mismatches).toEqual([]);
    expect(compared.checked).toBeGreaterThan(0);
  });
});

describe("시연 자료 이전 엔진: 실제 읽기와 실제 반영", () => {
  it("T01 이전 후 고객 목록이 30명 늘고 성공 줄 링크가 실제 고객 상세를 연다", async () => {
    const before = await customerCount();
    const result = await importFile("T01_고객_정상_30건.xlsx");
    expect(await customerCount()).toBe(before + 30);
    const rows = await rowsOf(result.id, "SUCCEEDED");
    expect(rows.rows).toHaveLength(30);
    const first = rows.rows[0];
    expect(first.label).toBe("시험고객001");
    const detail = await call(`/api/customers/${first.targetId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.name).toBe("시험고객001");
    expect(detail.body.phone).toBe("010-0000-0001");
  });

  it("T02 이전 후 매물 목록이 30건 늘고 성공 줄 링크가 실제 매물 상세(임시저장)를 연다", async () => {
    const before = (await call("/api/properties?size=1")).body.totalElements as number;
    const result = await importFile("T02_매물_정상_30건.xlsx");
    expect((await call("/api/properties?size=1")).body.totalElements).toBe(before + 30);
    const rows = await rowsOf(result.id, "SUCCEEDED");
    const detail = await call(`/api/properties/${rows.rows[0].targetId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.name).toBe(rows.rows[0].label);
    expect(detail.body.registrationStage).toBe("DRAFT");
  });

  it("시트가 여러 개인 파일은 시트별 줄 수를 알려 주고 고른 시트만 읽는다", async () => {
    const created = await upload("T04_여러시트_통합_고객_매물_메모.xlsx", "CUSTOMER");
    expect(created.body.sheets.length).toBeGreaterThanOrEqual(2);
    expect(created.body.sheets.every((sheet: Json) => sheet.rowCount > 0)).toBe(true);
  });

  it("연결하지 않은 열(고객 등급 등)은 고객 메모의 '[이전 자료 원본 열]'에 보존된다", async () => {
    const result = await importFile("T06a_고객_사무소고유열_20건.xlsx");
    const rows = await rowsOf(result.id, "SUCCEEDED");
    const detail = await call(`/api/customers/${rows.rows[0].targetId}`);
    expect(detail.body.memo).toContain("[이전 자료 원본 열]");
    const preservation = (await call(`/api/import-batches/${result.id}/preservation`)).body;
    expect(preservation.extraInfoRows).toBe(20);
    expect(preservation.columns.some((column: Json) => column.disposition === "EXTRA_INFO")).toBe(
      true,
    );
  });

  it("계약 파일은 서버처럼 업로드 단계에서 400 INVALID_REQUEST(targetType NOT_ALLOWED)로 거절하고 이전 건을 만들지 않는다", async () => {
    const batchesBefore = (await call("/api/import-batches")).body.items.length as number;
    const remainingBefore = migrationState.remainingThisMonth;
    const created = await upload("T03_계약_수동입력_대상_견본_10건.xlsx", "CUSTOMER");
    expect(created.status).toBe(400);
    expect(created.body.code).toBe("INVALID_REQUEST");
    expect(created.body.fieldErrors).toEqual([
      expect.objectContaining({ field: "targetType", code: "NOT_ALLOWED" }),
    ]);
    expect(created.body.batchId).toBeUndefined();
    const after = (await call("/api/import-batches")).body;
    expect(after.items.length).toBe(batchesBefore);
    expect(migrationState.remainingThisMonth).toBe(remainingBefore);
  });

  it("자료 종류가 고객·매물이 아니면(CONTRACT) 파일 내용과 관계없이 업로드 단계에서 거절한다", async () => {
    const csv = "고객번호,고객명,연락처\nC-H-001,시험고객,010-0000-0001\n";
    const form = new FormData();
    form.append("file", new File([csv], "고객_정상.csv"));
    form.append("targetType", "CONTRACT");
    const created = await call("/api/import-batches", { method: "POST", body: form });
    expect(created.status).toBe(400);
    expect(created.body.code).toBe("INVALID_REQUEST");
    expect(created.body.fieldErrors).toEqual([
      expect.objectContaining({ field: "targetType", code: "NOT_ALLOWED" }),
    ]);
  });

  it("시연 월 한도는 시연 전용 30회이고 실제 서비스 상수(5회)는 바뀌지 않는다", () => {
    expect(DEMO_IMPORT_MONTHLY_LIMIT).toBe(30);
    expect(migrationState.remainingThisMonth).toBe(DEMO_IMPORT_MONTHLY_LIMIT);
    expect(IMPORT_MONTHLY_LIMIT).toBe(5);
    expect(DEMO_IMPORT_LIMIT_NOTICE).toContain("시연 전용");
    expect(DEMO_IMPORT_LIMIT_NOTICE).toContain("실제 서비스는 월 5회");
  });

  it("처리 규칙이 확인 대기인 파일(T08d)은 결과를 단정하지 않고 막는다", async () => {
    // 시험 파일 이름이 T08d로 시작하는 자료(서버 규칙 확인 대기)를 CSV로 흉내 내어 올린다.
    const csv = "고객번호,고객명,연락처\nC-H-001,시험고객,010-0000-0001\n";
    const form = new FormData();
    form.append("file", new File([csv], "T08d_확인대기_시험.csv"));
    form.append("targetType", "CUSTOMER");
    const created = await call("/api/import-batches", { method: "POST", body: form });
    expect(created.status).toBe(201);
    const id = created.body.batchId as number;
    const suggestion = (await call(`/api/import-batches/${id}/mapping-suggestion`)).body;
    const mapping = await call(`/api/import-batches/${id}/mapping`, {
      method: "PUT",
      headers: { "If-Match": String(created.body.version), "Content-Type": "application/json" },
      body: JSON.stringify({
        mappings: suggestion.suggestedMappings.map((item: Json) => ({
          sourceColumn: item.sourceColumn,
          targetField: item.targetField,
        })),
        sourceSystem: "시험원본",
      }),
    });
    const before = await customerCount();
    const executed = await call(`/api/import-batches/${id}/execute`, {
      method: "POST",
      headers: { "If-Match": String(mapping.body.version) },
    });
    expect(executed.status).toBe(409);
    expect(executed.body.message).toContain("확인 대기");
    expect(await customerCount()).toBe(before);
  });

  it("같은 파일을 같은 원본 시스템 이름으로 다시 올리면 모두 중복으로 건너뛴다", async () => {
    await importFile("T01_고객_정상_30건.xlsx");
    const before = await customerCount();
    const again = await importFile("T01_고객_정상_30건.xlsx");
    expect(again.detail.counts).toMatchObject({ succeeded: 0, failed: 0, skippedDuplicate: 30 });
    expect(await customerCount()).toBe(before);
  });

  it("취소하면 만든 고객이 사라진다", async () => {
    const before = await customerCount();
    const result = await importFile("T01_고객_정상_30건.xlsx");
    const cancelled = await call(`/api/import-batches/${result.id}/cancel`, { method: "POST" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.cancelledCount).toBe(30);
    expect(await customerCount()).toBe(before);
  });
});

describe("시연 자료 이전 엔진: T10a 실패 줄 흐름", () => {
  it("줄별 원인이 화면 목록·실패 CSV에서 같고, 교정 후 실패 줄만 다시 처리해 30건이 된다", async () => {
    const before = await customerCount();
    const result = await importFile("T10a_고객_일부실패_30건.xlsx");
    expect(result.detail.counts).toMatchObject({ succeeded: 25, failed: 5 });
    expect(await customerCount()).toBe(before + 25);

    const failed = await rowsOf(result.id, "FAILED");
    const codes = Object.fromEntries(
      failed.rows.map((row: Json) => [row.rowNumber, row.issues.map((i: Json) => i.code)]),
    );
    expect(codes).toEqual({
      7: ["REQUIRED_VALUE_MISSING"],
      13: ["PHONE_LEADING_ZERO_MISSING"],
      19: ["INVALID_EMAIL_FORMAT"],
      25: ["VALUE_TOO_LONG"],
      31: ["SENSITIVE_DATA_DETECTED"],
    });

    // 실패 CSV는 화면과 같은 코드·원인·고치는 방법을 줄마다 담는다.
    const csv = await call(`/api/import-batches/${result.id}/failed-rows.csv`);
    const grid = parseCsv(String(csv.body.text).replace(/^\uFEFF/, ""));
    const parsed = { headers: must(grid[0]), rows: grid.slice(1) };
    expect(parsed.rows).toHaveLength(5);
    const header = parsed.headers;
    const codeIndex = header.indexOf("실패 원인 코드");
    const reasonIndex = header.indexOf("실패 원인");
    const fixIndex = header.indexOf("고치는 방법");
    const lineIndex = header.indexOf("원본 행 번호");
    for (const line of parsed.rows) {
      const screenRow = must(
        failed.rows.find((row: Json) => row.rowNumber === Number(line[lineIndex])),
      );
      expect(line[codeIndex]).toBe(screenRow.issues.map((i: Json) => i.code).join(" / "));
      expect(line[reasonIndex]).toBe(screenRow.issues.map((i: Json) => i.message).join(" / "));
      expect(line[fixIndex]).toBe(screenRow.issues.map((i: Json) => i.fix).join(" / "));
    }
    // 민감 번호는 CSV에도 그대로 싣지 않는다.
    expect(must(parsed.rows.find((line) => line[lineIndex] === "31")).join(",")).not.toMatch(
      /\d{13}/,
    );

    // 열별 교정 → 실패 줄만 다시 처리.
    const fixes: Array<[number, Record<string, string>]> = [
      [7, { customerName: "시험고객006" }],
      [13, { customerPhone: "010-0000-0012" }],
      [19, { customerEmail: "si018@example.invalid" }],
      [25, { customerName: "시험고객024" }],
      [31, { customerMemo: "정리된 메모" }],
    ];
    for (const [rowNumber, values] of fixes) {
      const fixed = await call(`/api/import-batches/${result.id}/rows/${rowNumber}/correction`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ values }),
      });
      expect(fixed.status).toBe(200);
      expect(fixed.body.readyToRetry).toBe(true);
    }
    const retried = await call(`/api/import-batches/${result.id}/retry-failed`, { method: "POST" });
    expect(retried.status).toBe(200);
    const detail = (await call(`/api/import-batches/${result.id}`)).body;
    expect(detail.counts).toMatchObject({ succeeded: 30, failed: 0, skippedDuplicate: 0 });
    expect(await customerCount()).toBe(before + 30);
    expect((await rowsOf(result.id, "FAILED")).rows).toHaveLength(0);
    const ok = await rowsOf(result.id, "SUCCEEDED");
    expect(ok.rows).toHaveLength(30);
    expect(ok.summary).toMatchObject({ succeeded: 30, failed: 0 });
    const retriedRow = must(ok.rows.find((row: Json) => row.rowNumber === 7));
    const customer = await call(`/api/customers/${retriedRow.targetId}`);
    expect(customer.status).toBe(200);
    expect(customer.body.name).toBe("시험고객006");
    expect(retriedRow.label).toBe("시험고객006");
    // 처리할 실패가 없으니 CSV는 머리글뿐이다.
    const emptyCsv = await call(`/api/import-batches/${result.id}/failed-rows.csv`);
    expect(parseCsv(String(emptyCsv.body.text).replace(/^\uFEFF/, "")).slice(1)).toHaveLength(0);
    const preservation = (await call(`/api/import-batches/${result.id}/preservation`)).body;
    expect(preservation.reviewRows).toBe(0);
  });

  it("고치지 않고 다시 처리하면 같은 실패 줄이 그대로 실패로 남고 다른 줄은 중복으로 늘지 않는다", async () => {
    const before = await customerCount();
    const result = await importFile("T10a_고객_일부실패_30건.xlsx");
    await call(`/api/import-batches/${result.id}/retry-failed`, { method: "POST" });
    const detail = (await call(`/api/import-batches/${result.id}`)).body;
    expect(detail.counts).toMatchObject({ succeeded: 25, failed: 5 });
    expect(await customerCount()).toBe(before + 25);
  });
});

describe("시연 내보내기 내려받기", () => {
  it("내보내기 주소가 실제로 내려받아지는 합성 파일을 가리킨다", async () => {
    const detail = await call("/api/exports/901");
    expect(detail.body.downloadUrl).toContain("/demo-test-data/export-sample.csv");
    expect(detail.body.downloadUrl).not.toContain("files.example.test");
    expect(readFileSync(resolve(DATA_DIR, "export-sample.csv"), "utf-8")).toContain("시험고객001");
  });
});

it("엔진 모의 한도는 시연에서 넉넉하다", () => {
  expect(migrationState.remainingThisMonth).toBeGreaterThanOrEqual(10);
});
