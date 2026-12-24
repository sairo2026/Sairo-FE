/**
 * 시연 자료 이전 엔진의 모의 API. 올린 파일을 실제로 읽어 열 추천·미리보기·실행·실패 줄 교정·재처리를 계산하고,
 * 성공한 줄은 시연 스토어의 고객·매물로 실제로 추가한다. 성공 메시지만 보이는 가짜 처리가 아니다.
 * 기본 모의 핸들러(src/mocks/handlers/migration.ts)보다 앞에 등록하고, 이 엔진이 만든 batch가 아니면 undefined를
 * 돌려 기본 핸들러로 넘긴다(시연 화면의 기존 이전 이력 301·302 등).
 * 시연 전용이며 운영 번들에는 들어가지 않는다.
 */
import { http, HttpResponse } from "msw";
import type { ImportPreview, Preservation } from "@/features/migration/api/wire";
import { errorResponse, mockErrors } from "../../error-responses";
import {
  buildMockCustomer,
  getMockCustomerState,
  setMockCustomerState,
} from "../../handlers/customer";
import { buildMockBatch, migrationState } from "../../handlers/migration";
import type { MockBatch } from "../../handlers/migration";
import { supportState } from "../../handlers/migration-support";
import {
  buildMockProperty,
  getMockPropertyState,
  setMockPropertyState,
} from "../../handlers/property";
import { must } from "./must";
import { parseUpload, UnreadableFileError } from "./parse";
import type { ParsedWorkbook } from "./parse";
import {
  EXCLUDE_CODES,
  HIDDEN_VALUE,
  MEMO_MAX_LENGTH,
  MEMO_TARGETS,
  composeMemo,
  customerKeys,
  fieldLabel,
  fieldsOf,
  fixOf,
  hasError,
  isSensitiveColumn,
  normalizeRow,
  openDuplicateSession,
  planColumns,
  suggestMappings,
} from "./rules";
import type { ColumnPlan, NormalizedRow, TargetType } from "./rules";

const MOCK_NOW = () => new Date().toISOString();
const SUPPORTED: TargetType[] = ["CUSTOMER", "PROPERTY"];

type RowResult = {
  outcome: "SUCCEEDED" | "FAILED" | "SKIPPED";
  targetId: number | null;
  skipReason: string | null;
};

type DemoBatch = {
  workbook: ParsedWorkbook;
  sourceSystem: string | null;
  /** 줄 번호(엑셀 줄) → 결과. 실행 전에는 비어 있다. */
  results: Map<number, RowResult>;
  /** 앱에서 고쳐 저장한 값(줄 번호 → 항목 → 값). */
  fixes: Record<number, Record<string, string>>;
  /** 이 이전으로 만든 고객·매물 id(취소할 때 되돌린다). */
  created: Array<{ type: TargetType; id: number; sourceKey: string | null }>;
  /** 서버 규칙이 확인 대기라 결과를 단정하지 않는 자료. */
  pendingReason: string | null;
};

const demoBatches = new WeakMap<MockBatch, DemoBatch>();
/** 이미 이전한 원본 번호 → 사이로 id. 키는 `원본시스템|종류|번호`. */
const linkedIds = new Map<string, number>();

export function resetDemoImportState(): void {
  linkedIds.clear();
}

function demoOf(
  id: string | readonly string[] | undefined,
): { batch: MockBatch; demo: DemoBatch } | null {
  const batch = migrationState.batches.find((item) => String(item.detail.batchId) === String(id));
  const demo = batch ? demoBatches.get(batch) : undefined;
  return batch && demo ? { batch, demo } : null;
}

function denied() {
  return migrationState.callerRole === "OWNER" ? null : mockErrors.forbidden();
}

function targetOf(batch: MockBatch): TargetType | null {
  const type = batch.detail.targetType;
  return SUPPORTED.includes(type as TargetType) ? (type as TargetType) : null;
}

function sheetOf(batch: MockBatch, demo: DemoBatch) {
  return (
    demo.workbook.sheets.find((sheet) => sheet.name === batch.selectedSheetName) ??
    must(demo.workbook.sheets[0], "시트")
  );
}

function planOf(batch: MockBatch, demo: DemoBatch): ColumnPlan {
  const sheet = sheetOf(batch, demo);
  return planColumns(sheet.headers, sheet.rows, batch.mapping?.mappings ?? []);
}

/** 선택한 시트의 모든 줄을 서버 규칙으로 정리한다(앱에서 고친 값 포함). 메모가 한도를 넘으면 오류로 알린다. */
function evaluate(batch: MockBatch, demo: DemoBatch): NormalizedRow[] {
  const type = targetOf(batch);
  if (!type) return [];
  const sheet = sheetOf(batch, demo);
  const plan = planOf(batch, demo);
  return sheet.rows.map((row, index) => {
    const rowNumber = index + 2;
    const normalized = normalizeRow(
      type,
      sheet.headers,
      row,
      rowNumber,
      plan,
      demo.fixes[rowNumber],
    );
    const memoField = type === "CUSTOMER" ? "customerMemo" : "propertyMemo";
    const base =
      typeof normalized.values[memoField] === "string"
        ? (normalized.values[memoField] as string)
        : null;
    const composed = composeMemo(base, normalized);
    if (
      composed !== null &&
      [...composed].length > MEMO_MAX_LENGTH &&
      normalized.extras.length > 0
    ) {
      normalized.warnings.push({
        code: "EXTRA_INFO_TOO_LONG",
        field: `extra:${must(normalized.extras[0], "추가 정보 열").column}`,
        message: `표준 항목에 연결되지 않은 열을 메모에 합치면 ${MEMO_MAX_LENGTH}자를 넘습니다. 값이 긴 열을 줄이거나 필요 없는 열을 제외해 주세요. 글자를 자르지 않습니다.`,
        severity: "ERROR",
      });
    }
    return normalized;
  });
}

function existingCustomerKeys(): Map<string, number> {
  const map = new Map<string, number>();
  for (const customer of getMockCustomerState().customers) {
    if (customer.status === "MERGED" || customer.status === "ARCHIVED") continue;
    const name = customer.name.replace(/\s+/g, "").toLowerCase();
    for (const phone of [customer.phone, customer.secondaryPhone]) {
      const digits = (phone ?? "").replace(/\D/g, "");
      if (name !== "" && digits !== "") map.set(`${name}|${digits}`, customer.customerId);
    }
  }
  return map;
}

function linkedFor(system: string, type: TargetType): Map<string, number> {
  const prefix = `${system}|${type}|`;
  const out = new Map<string, number>();
  for (const [key, id] of linkedIds)
    if (key.startsWith(prefix)) out.set(key.slice(prefix.length), id);
  return out;
}

function previewRowOf(
  row: NormalizedRow,
  judgement: ReturnType<ReturnType<typeof openDuplicateSession>["judge"]>,
) {
  return {
    sourceRowNumber: row.rowNumber,
    sourceValues: row.sourceValues,
    normalizedValues: Object.fromEntries(
      Object.entries(row.values).filter(([, value]) => value !== undefined),
    ) as Record<string, string | number | boolean | null>,
    unitConversions: row.conversions,
    relationMatches: [],
    warnings: row.warnings,
    duplicateJudgement: judgement.reason ?? "NEW",
    matchedTargetId: judgement.matchedId,
  };
}

function judgeAll(batch: MockBatch, demo: DemoBatch, rows: NormalizedRow[]) {
  const type = must(targetOf(batch), "자료 종류");
  const session = openDuplicateSession(
    type,
    linkedFor(demo.sourceSystem ?? "", type),
    type === "CUSTOMER" ? existingCustomerKeys() : new Map(),
  );
  return rows.map((row) => {
    const judgement = session.judge(row);
    if (!hasError(row) && judgement.reason === null) session.markCreated(row);
    return judgement;
  });
}

function blockReason(demo: DemoBatch): { status: number; code: string; message: string } | null {
  if (demo.pendingReason) {
    return { status: 409, code: "IMPORT_RULE_PENDING", message: demo.pendingReason };
  }
  return null;
}

const UNSUPPORTED_COPY =
  "계약 자료는 현재 자동 이전 대상이 아닙니다. 계약 등록 화면에서 직접 입력해 주세요(매물이 먼저 있어야 합니다).";
const PENDING_COPY =
  "이 파일의 처리 규칙은 서버 확인 대기 중이라 시연에서 결과를 단정하지 않습니다. 서버 확인 뒤 같은 파일로 다시 시험합니다.";

/**
 * 계약처럼 자동 이전 대상이 아닌 자료는 서버처럼 업로드 단계에서 400 INVALID_REQUEST(targetType NOT_ALLOWED)로
 * 거절하고 이전 건(batch)을 만들지 않는다. 화면의 자료 종류는 고객·매물뿐이라, 계약 시험 파일은 파일 이름과
 * 열 이름으로 알아본다.
 */
function isContractLike(fileName: string, workbook: ParsedWorkbook): boolean {
  const headers = workbook.sheets.flatMap((sheet) => sheet.headers).join(" ");
  return /^T03/i.test(fileName) || /계약금|중도금|임대인|임차인|계약일/.test(headers);
}

function targetNotAllowed() {
  return mockErrors.validation([
    { field: "targetType", code: "NOT_ALLOWED", message: UNSUPPORTED_COPY },
  ]);
}

function classifyFile(fileName: string) {
  const pending = /^T(08d|08e|07a|06c)/i.test(fileName);
  return { pendingReason: pending ? PENDING_COPY : null };
}

// ─── 실제 생성 ───────────────────────────────────────────────────────────────

function createEntity(type: TargetType, row: NormalizedRow): number {
  const at = MOCK_NOW();
  if (type === "CUSTOMER") {
    const customers = getMockCustomerState();
    const id = customers.nextId;
    const memoBase = typeof row.values.customerMemo === "string" ? row.values.customerMemo : null;
    const created = buildMockCustomer({
      customerId: id,
      name: String(row.values.customerName ?? ""),
      isCorporation: row.values.customerIsCorporation === true,
      phone: typeof row.values.customerPhone === "string" ? row.values.customerPhone : null,
      secondaryPhone:
        typeof row.values.customerSecondaryPhone === "string"
          ? row.values.customerSecondaryPhone
          : null,
      email: typeof row.values.customerEmail === "string" ? row.values.customerEmail : null,
      memo: composeMemo(memoBase, row),
      dataSource: "자료 이전",
      roles: ["OTHER"],
      deletable: true,
      createdAt: at,
      updatedAt: at,
    });
    setMockCustomerState({ customers: [created, ...customers.customers], nextId: id + 1 });
    return id;
  }
  const properties = getMockPropertyState();
  const id = properties.nextId;
  const num = (field: string) =>
    typeof row.values[field] === "number" ? (row.values[field] as number) : null;
  const text = (field: string) =>
    typeof row.values[field] === "string" ? (row.values[field] as string) : null;
  const category =
    properties.categories?.find((item) => item.name === "기타") ?? properties.categories?.[0];
  const created = buildMockProperty({
    propertyId: id,
    name: String(row.values.propertyName ?? ""),
    categoryId: category?.categoryId ?? 6,
    categoryName: category?.name ?? "아파트",
    registrationStage: "DRAFT",
    address: text("propertyAddress"),
    addressDetail: text("propertyAddressDetail"),
    managingMembershipId: null,
    managingMemberName: null,
    exclusiveAreaSqm: num("exclusiveAreaSqm"),
    supplyAreaSqm: num("supplyAreaSqm"),
    landAreaSqm: num("landAreaSqm"),
    grossFloorAreaSqm: num("grossFloorAreaSqm"),
    moveInDate: text("moveInDate"),
    moveInNegotiable: row.values.moveInNegotiable === true,
    maintenanceFeeAmount: num("maintenanceFeeAmount"),
    maintenanceFeeItems: text("maintenanceFeeItems"),
    occupancyStatus: (text("occupancyStatus") ?? "UNKNOWN") as "UNKNOWN",
    description: text("propertyDescription"),
    memo: composeMemo(text("propertyMemo"), row),
    createdAt: at,
    updatedAt: at,
  });
  setMockPropertyState({ properties: [created, ...properties.properties], nextId: id + 1 });
  return id;
}

function removeEntity(type: TargetType, id: number): void {
  if (type === "CUSTOMER") {
    const state = getMockCustomerState();
    setMockCustomerState({ customers: state.customers.filter((item) => item.customerId !== id) });
  } else {
    const state = getMockPropertyState();
    setMockPropertyState({ properties: state.properties.filter((item) => item.propertyId !== id) });
  }
}

/** rowsToRun(null이면 전부)을 실제로 처리해 결과를 기록한다. */
function run(batch: MockBatch, demo: DemoBatch, only: Set<number> | null): void {
  const type = must(targetOf(batch), "자료 종류");
  const rows = evaluate(batch, demo);
  const session = openDuplicateSession(
    type,
    linkedFor(demo.sourceSystem ?? "", type),
    type === "CUSTOMER" ? existingCustomerKeys() : new Map(),
  );
  // 처리하지 않는 줄도 이미 만든 것은 중복 판정에 반영한다.
  for (const row of rows) {
    const prior = demo.results.get(row.rowNumber);
    if (only && prior?.outcome === "SUCCEEDED") session.markCreated(row);
  }
  for (const row of rows) {
    if (only && !only.has(row.rowNumber)) continue;
    if (hasError(row)) {
      demo.results.set(row.rowNumber, { outcome: "FAILED", targetId: null, skipReason: null });
      continue;
    }
    const judgement = session.judge(row);
    if (judgement.reason) {
      demo.results.set(row.rowNumber, {
        outcome: "SKIPPED",
        targetId: judgement.matchedId,
        skipReason: judgement.reason,
      });
      continue;
    }
    const id = createEntity(type, row);
    session.markCreated(row);
    const sourceKey = row.sourceId ? `${demo.sourceSystem ?? ""}|${type}|${row.sourceId}` : null;
    if (sourceKey) linkedIds.set(sourceKey, id);
    demo.created.push({ type, id, sourceKey });
    demo.results.set(row.rowNumber, { outcome: "SUCCEEDED", targetId: id, skipReason: null });
  }
  summarize(batch, demo, rows.length);
}

function summarize(batch: MockBatch, demo: DemoBatch, total: number): void {
  let succeeded = 0;
  let failed = 0;
  const by = { alreadyImported: 0, duplicateInFile: 0, duplicateExisting: 0 };
  for (const result of demo.results.values()) {
    if (result.outcome === "SUCCEEDED") succeeded += 1;
    else if (result.outcome === "FAILED") failed += 1;
    else if (result.skipReason === "ALREADY_IMPORTED") by.alreadyImported += 1;
    else if (result.skipReason === "DUPLICATE_IN_FILE") by.duplicateInFile += 1;
    else by.duplicateExisting += 1;
  }
  const skipped = by.alreadyImported + by.duplicateInFile + by.duplicateExisting;
  batch.detail.counts = {
    total,
    succeeded,
    failed,
    skippedDuplicate: skipped,
    skippedByReason: by,
    unprocessed: Math.max(0, total - succeeded - failed - skipped),
  };
  batch.failedRows = [...demo.results.entries()]
    .filter(([, result]) => result.outcome === "FAILED")
    .map(([rowNumber]) => rowNumber)
    .sort((a, b) => a - b);
  batch.detail.failureReason = failed > 0 ? `${failed}건이 실패했습니다.` : null;
}

// ─── 실패 줄 표현 ────────────────────────────────────────────────────────────

function issuesOf(type: TargetType, row: NormalizedRow) {
  return row.warnings
    .filter((warning) => warning.severity === "ERROR")
    .map((warning) => {
      const isExtra = warning.field?.startsWith("extra:") ?? false;
      const label = warning.field
        ? isExtra
          ? warning.field.slice("extra:".length)
          : fieldLabel(type, warning.field)
        : null;
      return {
        code: warning.code,
        field: warning.field ?? null,
        fieldLabel: label,
        message: warning.message,
        fix: fixOf(warning.code, label),
        correctable: warning.field !== null,
      };
    });
}

const MASKED_CODES = new Set(["SENSITIVE_DATA_DETECTED", "EXTRA_INFO_SENSITIVE"]);

function rowObject(batch: MockBatch, demo: DemoBatch, row: NormalizedRow) {
  const type = must(targetOf(batch), "자료 종류");
  const result = must(demo.results.get(row.rowNumber), "처리 결과");
  const issues = issuesOf(type, row);
  const fixes = demo.fixes[row.rowNumber] ?? {};
  const sheet = sheetOf(batch, demo);
  const plan = planOf(batch, demo);
  const fields = issues
    .filter((issue) => issue.field)
    .map((issue) => {
      const field = issue.field as string;
      const masked = MASKED_CODES.has(issue.code) && !(field in fixes);
      let original = "";
      if (field.startsWith("extra:")) {
        original = row.sourceValues[field.slice(6)] ?? "";
      } else {
        const column = plan.byField[field]?.[0];
        original = column ? (row.sourceValues[column] ?? "") : "";
      }
      return {
        field,
        label: issue.fieldLabel ?? field,
        value: field in fixes ? (fixes[field] ?? "") : masked ? HIDDEN_VALUE : original,
        corrected: field in fixes,
      };
    });
  // 다중 열 메모를 통째로 고치는 칸은 내려 주지 않는다(열별로만 고칠 수 있다).
  const editable = fields.filter(
    (field) =>
      !(MEMO_TARGETS.includes(field.field) && (plan.byField[field.field]?.length ?? 0) > 1),
  );
  const fixedOk = Object.keys(fixes).length > 0 && !hasError(row);
  void sheet;
  return {
    rowNumber: row.rowNumber,
    outcome: result.outcome,
    label: row.label,
    sourceId: row.sourceId,
    issues: result.outcome === "FAILED" ? (fixedOk ? [] : issues) : [],
    skipReason: result.skipReason,
    targetId: result.targetId,
    fields: result.outcome === "FAILED" ? editable : [],
    readyToRetry: result.outcome === "FAILED" && fixedOk,
  };
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function failedRowsCsv(batch: MockBatch, demo: DemoBatch): string {
  const type = must(targetOf(batch), "자료 종류");
  const sheet = sheetOf(batch, demo);
  const rows = evaluate(batch, demo).filter(
    (row) => demo.results.get(row.rowNumber)?.outcome === "FAILED",
  );
  const lines = [
    ["원본 행 번호", ...sheet.headers, "실패 원인 코드", "실패 원인", "고치는 방법"]
      .map(csvCell)
      .join(","),
  ];
  for (const row of rows) {
    const issues = issuesOf(type, row);
    const maskedColumns = new Set(
      issues
        .filter((issue) => MASKED_CODES.has(issue.code))
        .map((issue) => issue.field)
        .filter((field): field is string => field !== null),
    );
    const plan = planOf(batch, demo);
    const cells = sheet.headers.map((header) => {
      const masked =
        maskedColumns.has(`extra:${header}`) ||
        [...maskedColumns].some((field) => plan.byField[field]?.includes(header));
      return masked ? HIDDEN_VALUE : (row.sourceValues[header] ?? "");
    });
    lines.push(
      [
        String(row.rowNumber),
        ...cells,
        issues.map((issue) => issue.code).join(" / "),
        issues.map((issue) => issue.message).join(" / "),
        issues.map((issue) => issue.fix).join(" / "),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}

// ─── 보존 현황 ───────────────────────────────────────────────────────────────

function preservationOf(
  batch: MockBatch,
  demo: DemoBatch,
): (Preservation & { completeness: string }) | null {
  if (!batch.mapping) return null;
  const sheet = sheetOf(batch, demo);
  const plan = planOf(batch, demo);
  const rows = evaluate(batch, demo);
  const done = batch.detail.status === "COMPLETED";
  const columns = sheet.headers.map((header, index) => {
    const nonEmpty = sheet.rows.filter((row) => (row[index] ?? "").trim() !== "").length;
    const mapped = Object.entries(plan.byField).find(([, columnsOf]) => columnsOf.includes(header));
    const excluded = plan.excluded[header];
    const succeededRows = rows.filter(
      (row) =>
        demo.results.get(row.rowNumber)?.outcome === "SUCCEEDED" &&
        (row.sourceValues[header] ?? "") !== "",
    ).length;
    const preserved = done ? succeededRows : 0;
    return {
      sourceColumn: header,
      disposition: excluded ? "EXCLUDED" : mapped ? "MAPPED" : "EXTRA_INFO",
      targetField: mapped ? mapped[0] : null,
      nonEmptyRows: nonEmpty,
      preservedRows: excluded ? 0 : preserved,
      notPreservedRows: excluded ? nonEmpty : Math.max(0, nonEmpty - preserved),
      excludedReason: excluded ?? null,
    };
  });
  const failed = batch.detail.counts?.failed ?? 0;
  const unprocessed = batch.detail.counts?.unprocessed ?? 0;
  const hasExcluded = columns.some((column) => column.disposition === "EXCLUDED");
  const completeness = !done
    ? "IN_PROGRESS"
    : failed + unprocessed > 0
      ? "INCOMPLETE"
      : hasExcluded
        ? "COMPLETE_WITH_EXCLUDED_COLUMNS"
        : "COMPLETE";
  return {
    columns,
    extraInfoRows: rows.filter(
      (row) => demo.results.get(row.rowNumber)?.outcome === "SUCCEEDED" && row.extras.length > 0,
    ).length,
    reviewRows: failed,
    completeness,
  };
}

// ─── 핸들러 ──────────────────────────────────────────────────────────────────

function sampleValues(rows: string[][], index: number): string[] {
  const seen: string[] = [];
  for (const row of rows) {
    const value = (row[index] ?? "").trim();
    if (value !== "" && !seen.includes(value)) seen.push(value);
    if (seen.length >= 3) break;
  }
  return seen;
}

export const demoImportHandlers = [
  http.post("/api/import-batches", async ({ request }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") return undefined;
    const targetType = String(form?.get("targetType") ?? "CUSTOMER");
    const name = file.name;
    if (!/\.(xls|xlsx|csv)$/i.test(name)) {
      return errorResponse(400, "UNSUPPORTED_FILE_TYPE", "지원하지 않는 형식입니다.");
    }
    if (!SUPPORTED.includes(targetType as TargetType)) return targetNotAllowed();
    let workbook: ParsedWorkbook;
    try {
      workbook = await parseUpload(name, new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      if (error instanceof UnreadableFileError && /\.csv$|\.xlsx$/i.test(name)) {
        return errorResponse(
          400,
          "UNREADABLE_FILE",
          "파일을 읽을 수 없습니다. 파일을 확인해 주세요.",
        );
      }
      // .xls(구형)는 시연 엔진이 읽지 못한다.
      return errorResponse(
        400,
        "UNSUPPORTED_FILE_TYPE",
        "시연에서는 xlsx와 csv만 읽을 수 있습니다.",
      );
    }
    if (isContractLike(name, workbook)) return targetNotAllowed();
    const first = must(workbook.sheets[0], "시트");
    const sheets = workbook.sheets.map((sheet) => ({
      name: sheet.name,
      rowCount: sheet.rows.length,
      columnCount: sheet.headers.length,
    }));
    const batch = buildMockBatch({
      batchId: migrationState.nextBatchId,
      fileName: name,
      targetType,
      status: "UPLOADED",
      sheets,
      selectedSheetName: first.name,
      rowCount: first.rows.length,
      createdAt: MOCK_NOW(),
      updatedAt: MOCK_NOW(),
    });
    batch.sheets = sheets;
    batch.selectedSheetName = first.name;
    const classified = classifyFile(name);
    demoBatches.set(batch, {
      workbook,
      sourceSystem: null,
      results: new Map(),
      fixes: {},
      created: [],
      ...classified,
    });
    migrationState.nextBatchId += 1;
    migrationState.batches.unshift(batch);
    return HttpResponse.json(
      {
        batchId: batch.detail.batchId,
        status: "UPLOADED",
        fileName: batch.detail.fileName,
        sheets: batch.sheets,
        selectedSheetName: batch.selectedSheetName,
        officeId: 12,
        createdAt: batch.detail.createdAt,
        updatedAt: batch.detail.updatedAt,
        version: 1,
      },
      { status: 201 },
    );
  }),

  http.get("/api/import-batches/:batchId/mapping-suggestion", ({ params }) => {
    const found = demoOf(params.batchId);
    if (!found) return undefined;
    const blocked = denied();
    if (blocked) return blocked;
    const { batch, demo } = found;
    const type = targetOf(batch);
    const sheet = sheetOf(batch, demo);
    if (!type) {
      return HttpResponse.json({
        sourceColumns: sheet.headers.map((name, index) => ({
          name,
          sampleValues: sampleValues(sheet.rows, index),
          mappedTargetField: null,
        })),
        suggestedMappings: [],
        availableTargetFields: [],
      });
    }
    const suggestions = suggestMappings(type, sheet.headers, sheet.rows);
    const bySource = new Map(suggestions.map((item) => [item.sourceColumn, item]));
    return HttpResponse.json({
      sourceColumns: sheet.headers.map((name, index) => {
        const suggestion = bySource.get(name);
        const allEmpty = sheet.rows.every((row) => (row[index] ?? "").trim() === "");
        const sensitive = isSensitiveColumn(name);
        const excludedReason = suggestion
          ? null
          : allEmpty
            ? "EMPTY"
            : sensitive
              ? "SENSITIVE"
              : null;
        return {
          name,
          sampleValues: sampleValues(sheet.rows, index),
          mappedTargetField: suggestion && !sensitive ? suggestion.targetField : null,
          disposition: excludedReason ? "EXCLUDED" : suggestion ? "MAPPED" : "EXTRA_INFO",
          excludedReason,
        };
      }),
      suggestedMappings: suggestions,
      availableTargetFields: fieldsOf(type),
      capabilities: {
        extraInfo: true,
        excludeReasons: EXCLUDE_CODES,
        multiColumnTargets: MEMO_TARGETS,
        memoMaxLength: MEMO_MAX_LENGTH,
      },
    });
  }),

  // 원본 시스템 이름을 기억해 두고 저장·검증은 기본 모의 핸들러에 맡긴다.
  http.put("/api/import-batches/:batchId/mapping", async ({ params, request }) => {
    const found = demoOf(params.batchId);
    if (!found) return undefined;
    const body = (await request
      .clone()
      .json()
      .catch(() => null)) as { sourceSystem?: string } | null;
    if (body?.sourceSystem?.trim()) found.demo.sourceSystem = body.sourceSystem.trim();
    return undefined;
  }),

  http.get("/api/import-batches/:batchId/preview", ({ params, request }) => {
    const found = demoOf(params.batchId);
    if (!found) return undefined;
    const blocked = denied();
    if (blocked) return blocked;
    const { batch, demo } = found;
    const reason = blockReason(demo);
    if (reason) return errorResponse(reason.status, reason.code, reason.message);
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? 0);
    const size = Number(url.searchParams.get("size") ?? 25);
    const rows = evaluate(batch, demo);
    const judgements = judgeAll(batch, demo, rows);
    const all = rows.map((row, index) => previewRowOf(row, must(judgements[index], "중복 판정")));
    const count = (reason: string) => judgements.filter((item) => item.reason === reason).length;
    const alreadyImported = count("ALREADY_IMPORTED");
    const inFile = count("DUPLICATE_IN_FILE");
    const existing = count("DUPLICATE_EXISTING");
    const errorRows = rows.filter(hasError).length;
    const warningRows = rows.filter(
      (row) => !hasError(row) && row.warnings.some((w) => w.severity === "WARNING"),
    ).length;
    const body: ImportPreview = {
      rows: all.slice(page * size, page * size + size),
      duplicateWarnings: rows
        .map((row, index) => ({ row, judgement: must(judgements[index], "중복 판정") }))
        .filter((item) => item.judgement.reason !== null)
        .slice(0, 50)
        .map((item) => ({
          sourceRowNumber: item.row.rowNumber,
          sourceSystem: demo.sourceSystem ?? "",
          sourceType: batch.detail.targetType,
          sourceId: item.row.sourceId,
          existingTargetId: item.judgement.matchedId ?? 0,
          reason: item.judgement.reason ?? undefined,
          existingArchived: false,
        })),
      summary: {
        rowCount: rows.length,
        errorRowCount: errorRows,
        warningCount: warningRows,
        duplicateCount: alreadyImported + inFile + existing,
        newCount: rows.length - errorRows - alreadyImported - inFile - existing,
        alreadyImportedCount: alreadyImported,
        duplicateInFileCount: inFile,
        duplicateExistingCount: existing,
        relationMatchCount: 0,
      },
      page,
      size,
      totalElements: rows.length,
    };
    return HttpResponse.json(body);
  }),

  http.post("/api/import-batches/:batchId/execute", ({ params, request }) => {
    const found = demoOf(params.batchId);
    if (!found) return undefined;
    const blocked = denied();
    if (blocked) return blocked;
    const { batch, demo } = found;
    const ifMatch = request.headers.get("If-Match");
    if (ifMatch !== null && Number(ifMatch) !== batch.detail.version) {
      return mockErrors.versionConflict(batch.detail.version);
    }
    if (!["MAPPING", "PREVIEW"].includes(batch.detail.status) || !batch.mappingSaved) {
      return errorResponse(409, "INVALID_TRANSITION", "매핑을 먼저 확정해 주세요.");
    }
    const reason = blockReason(demo);
    if (reason) return errorResponse(reason.status, reason.code, reason.message);
    if (migrationState.remainingThisMonth <= 0) {
      return errorResponse(429, "IMPORT_QUOTA_EXCEEDED", "이번 달 한도를 모두 사용했습니다.");
    }
    migrationState.remainingThisMonth -= 1;
    demo.results.clear();
    run(batch, demo, null);
    batch.detail.status = "COMPLETED";
    batch.detail.executedAt = MOCK_NOW();
    batch.detail.updatedAt = MOCK_NOW();
    batch.detail.cancellableUntil = new Date(Date.now() + 48 * 3_600_000).toISOString();
    batch.detail.rowCount = sheetOf(batch, demo).rows.length;
    batch.detail.version += 1;
    return HttpResponse.json({
      batchId: batch.detail.batchId,
      status: "COMPLETED",
      cancellableUntil: batch.detail.cancellableUntil,
      officeId: 12,
      createdAt: batch.detail.createdAt,
      updatedAt: batch.detail.updatedAt,
      version: batch.detail.version,
    });
  }),

  http.get("/api/import-batches/:batchId/preservation", ({ params }) => {
    const found = demoOf(params.batchId);
    if (!found) return undefined;
    const blocked = denied();
    if (blocked) return blocked;
    const body = preservationOf(found.batch, found.demo);
    return body ? HttpResponse.json(body) : mockErrors.notFound();
  }),

  http.get("/api/import-batches/:batchId/rows", ({ params, request }) => {
    const found = demoOf(params.batchId);
    if (!found) return undefined;
    const blocked = denied();
    if (blocked) return blocked;
    const { batch, demo } = found;
    if (!["COMPLETED", "FAILED", "CANCELLED"].includes(batch.detail.status)) {
      return errorResponse(409, "INVALID_TRANSITION", "아직 실행하지 않았습니다.");
    }
    const url = new URL(request.url);
    const outcome = url.searchParams.get("outcome") ?? "FAILED";
    const page = Number(url.searchParams.get("page") ?? 0);
    const size = Number(url.searchParams.get("size") ?? 50);
    const evaluated = evaluate(batch, demo).filter(
      (row) => demo.results.get(row.rowNumber)?.outcome === outcome,
    );
    const counts = batch.detail.counts;
    return HttpResponse.json({
      rows: evaluated
        .slice(page * size, page * size + size)
        .map((row) => rowObject(batch, demo, row)),
      summary: {
        succeeded: counts?.succeeded ?? 0,
        failed: counts?.failed ?? 0,
        skipped: counts?.skippedDuplicate ?? 0,
      },
      page,
      size,
      totalElements: evaluated.length,
    });
  }),

  http.put(
    "/api/import-batches/:batchId/rows/:rowNumber/correction",
    async ({ params, request }) => {
      const found = demoOf(params.batchId);
      if (!found) return undefined;
      const blocked = denied();
      if (blocked) return blocked;
      const { batch, demo } = found;
      const rowNumber = Number(params.rowNumber);
      if (
        demo.results.get(rowNumber)?.outcome !== "FAILED" ||
        !["COMPLETED", "FAILED"].includes(batch.detail.status)
      ) {
        return errorResponse(409, "INVALID_TRANSITION", "고칠 수 없는 줄입니다.");
      }
      const body = (await request.json()) as { values?: Record<string, string> };
      const values = body.values ?? {};
      if (Object.values(values).some((value) => value.includes(HIDDEN_VALUE))) {
        return errorResponse(400, "INVALID_REQUEST", "가려진 문구는 저장할 수 없습니다.");
      }
      const plan = planOf(batch, demo);
      const multiMemo = Object.keys(values).find(
        (key) => MEMO_TARGETS.includes(key) && (plan.byField[key]?.length ?? 0) > 1,
      );
      if (multiMemo) {
        return mockErrors.validation([
          {
            field: `values.${multiMemo}`,
            code: "NOT_ALLOWED",
            message: "합친 메모는 통째로 고칠 수 없습니다.",
          },
        ]);
      }
      demo.fixes[rowNumber] = { ...demo.fixes[rowNumber], ...values };
      const row = must(
        evaluate(batch, demo).find((item) => item.rowNumber === rowNumber),
        "교정한 줄",
      );
      return HttpResponse.json(rowObject(batch, demo, row));
    },
  ),

  http.get("/api/import-batches/:batchId/failed-rows.csv", ({ params }) => {
    const found = demoOf(params.batchId);
    if (!found) return undefined;
    const blocked = denied();
    if (blocked) return blocked;
    return new HttpResponse(failedRowsCsv(found.batch, found.demo), {
      headers: {
        "Content-Type": "text/csv; charset=UTF-8",
        "Content-Disposition": 'attachment; filename="failed-rows.csv"',
      },
    });
  }),

  http.post("/api/import-batches/:batchId/retry-failed", ({ params }) => {
    const found = demoOf(params.batchId);
    if (!found) return undefined;
    const blocked = denied();
    if (blocked) return blocked;
    const { batch, demo } = found;
    const failed = [...demo.results.entries()].filter(([, result]) => result.outcome === "FAILED");
    if (batch.detail.status !== "COMPLETED" || failed.length === 0) {
      return errorResponse(409, "INVALID_TRANSITION", "다시 처리할 실패 건이 없습니다.");
    }
    const total = sheetOf(batch, demo).rows.length;
    run(batch, demo, new Set(failed.map(([rowNumber]) => rowNumber)));
    batch.detail.updatedAt = MOCK_NOW();
    batch.detail.version += 1;
    void total;
    return HttpResponse.json({
      batchId: batch.detail.batchId,
      status: "COMPLETED",
      cancellableUntil: batch.detail.cancellableUntil ?? null,
      officeId: 12,
      createdAt: batch.detail.createdAt,
      updatedAt: batch.detail.updatedAt,
      version: batch.detail.version,
    });
  }),

  http.post("/api/import-batches/:batchId/cancel", ({ params }) => {
    const found = demoOf(params.batchId);
    if (!found) return undefined;
    const blocked = denied();
    if (blocked) return blocked;
    const { batch, demo } = found;
    if (batch.detail.status !== "COMPLETED") {
      return errorResponse(409, "IMPORT_NOT_CANCELLABLE", "취소할 수 없습니다.");
    }
    const cancelledCount = demo.created.length;
    for (const item of demo.created) {
      removeEntity(item.type, item.id);
      if (item.sourceKey) linkedIds.delete(item.sourceKey);
    }
    demo.created = [];
    batch.detail.status = "CANCELLED";
    batch.detail.cancelledAt = MOCK_NOW();
    batch.detail.cancelSummary = { cancelledCount, notCancelled: [] };
    batch.detail.version += 1;
    return HttpResponse.json({
      batchId: batch.detail.batchId,
      officeId: 12,
      status: "CANCELLED",
      cancelledCount,
      notCancelled: [],
      rowCount: null,
      executedAt: null,
      cancellableUntil: null,
      cancelledAt: batch.detail.cancelledAt,
      createdAt: batch.detail.createdAt,
      updatedAt: MOCK_NOW(),
      version: batch.detail.version,
    });
  }),
];

// ─── 내보내기 내려받기 ───────────────────────────────────────────────────────

/** 시연에서 실제로 내려받아지는 합성 내보내기 파일의 주소. 시연 주소와 같은 곳에서 정적으로 제공한다. */
export function demoExportUrl(): string {
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  return `${origin}/demo-test-data/export-sample.csv`;
}

export function patchDemoExports(): void {
  for (const item of supportState.exports) {
    if (item.downloadUrl) item.downloadUrl = demoExportUrl();
  }
}

export const demoExportHandlers = [
  http.get("/api/exports/:exportId", ({ params }) => {
    const item = supportState.exports.find(
      (entry) => String(entry.exportId) === String(params.exportId),
    );
    // 기본 핸들러가 완료 시점에 붙이는 가짜 주소(files.example.test)를 실제로 내려받아지는 합성 파일 주소로 바꾼 뒤 넘긴다.
    if (item?.downloadUrl) item.downloadUrl = demoExportUrl();
    return undefined;
  }),
];

/** 이 모듈의 customerKeys는 시험에서 중복 키를 대조할 때 쓴다. */
export { customerKeys };
