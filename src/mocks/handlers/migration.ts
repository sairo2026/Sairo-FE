import { http, HttpResponse } from "msw";
import type {
  ImportBatchDetail,
  ImportBatchItem,
  ImportBatchList,
  ImportReconciliation,
  ImportPreview,
  MappingSuggestionWire,
  LargeUploadLimits,
  Preservation,
  PreviewRow,
} from "@/features/migration/api/wire";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockAuthContext } from "./auth";
import { getMockOfficeState } from "./office";

const NOW = "2026-11-10T09:00:00+09:00";

/** 취소 가능 시한은 시험이 돌아가는 날짜에 관계없이 항상 미래여야 한다. */
function futureIso(hours: number): string {
  return new Date(Date.now() + hours * 3_600_000).toISOString();
}

export type MockBatch = {
  detail: ImportBatchDetail;
  sheets: Array<{ name: string; rowCount: number; columnCount: number }>;
  selectedSheetName: string;
  supportRequestId: number | null;
  supportRequestStatus: string | null;
  mappingSaved: boolean;
  /** 마지막으로 저장한 매핑(보존·제외 열 포함). 결과 화면의 보존 현황을 만드는 데 쓴다. */
  mapping: { mappings: Array<{ sourceColumn: string; targetField: string }> } | null;
  executeTicks: number;
  /** 요청한 직원이 올린 파일인지. 직원은 본인이 올린 파일만 본다. */
  isStaffUpload?: boolean;
  /** 멈춘 뒤 이어서 실행하는 중인지. 저장한 줄은 두고 처리하지 않은 줄만 처리한다. */
  resumed?: boolean;
  /** 실패한 줄의 파일 줄 번호. */
  failedRows: number[];
  /** 앱에서 고쳐 저장한 값(줄 번호, 항목, 값). */
  fixes: Record<number, Record<string, string>>;
  /** 줄만 고쳐서 오른 버전의 처음과 끝. 끝이 지금 버전과 같을 때만 뜻이 있다. */
  rowEdits?: { from: number; to: number };
};

export type MockMigrationState = {
  callerRole: "OWNER" | "AGENT" | "DEPUTY";
  /** 요청한 직원에게 대표가 가져오기를 허용했는지. 대표에게는 쓰지 않는다. */
  callerImportAllowed: boolean;
  /** 대표가 직원마다 바꾼 가져오기 권한(소속 번호별). 바꾼 적이 없으면 중개보조원만 허용하지 않는다. */
  importGrants: Record<number, boolean>;
  remainingThisMonth: number;
  /** 월 제한이 없는 서버의 응답을 흉내 낸다. 없으면 이 필드를 주지 않는 서버다. */
  monthlyLimitUnlimited?: boolean;
  /** 전화번호의 앞자리 0과 내선을 알아보고 고칠 값을 제안하는 서버인지. */
  phoneSuggestion: boolean;
  /** 서버가 알려 주는 가져올 수 있는 자료 종류. null이면 이 값을 보내지 않는 서버다. */
  targetTypes: string[] | null;
  /** 매물의 거래 조건과 담당자를 연결할 수 있는 서버인지. */
  dealFieldsSupported: boolean;
  batches: MockBatch[];
  /** 실행 중 건수·다시 처리 가능 여부·멈추기를 주는 새 서버인지. false면 그 필드를 보내지 않는다. */
  liveStatus: boolean;
  /** 실패한 줄이 있어도 다시 처리할 수 없다고 답하는지. */
  retryBlocked: boolean;
  /** 여러 파일 묶음을 받는 서버인지. 원본 대조도 이 서버에만 있다. 묶음 자체의 상태는 import-sessions 모의 서버가 갖는다. */
  sessions: boolean;
  largeUpload: LargeUploadLimits | null;
  nextBatchId: number;
  notCancelled: Array<{ entityType: string; entityId: number; reason: string }>;
  previewRowCount: number;
  /**
   * 서버가 미연결 열을 추가 정보로 보존하는 새 버전인지. false면 구버전 서버처럼 EXTRA_INFO와 제외 목록을
   * 400으로 거절하고 목록에도 내려 주지 않는다. 화면이 보존 현황을 못 받는 서버에서 완료로 보이지 않는지 시험하는 데 쓴다.
   */
  extraInfoSupported: boolean;
  /**
   * 실패한 줄이 보존 열(extra:열이름) 오류를 갖는 경우를 모의한다. SENSITIVE는 값이 가려져 내려오고,
   * TOO_LONG은 긴 값이 그대로 내려온다. 둘 다 열 단위로 고칠 수 있다. null이면 기존 모의 실패 줄을 쓴다.
   */
  extraFailure: "SENSITIVE" | "TOO_LONG" | null;
  /** true면 결과 completeness를 INCOMPLETE_VALUES_NOT_PRESERVED로 내려 준다(행 수정으로 값이 비워진 경우). */
  incompleteValues: boolean;
};

export const MOCK_HIDDEN_VALUE = "[저장할 수 없는 정보라 표시하지 않음]";
const EXTRA_FAILURE_COLUMN = "증빙 메모";

export function buildMockBatch(overrides: Partial<ImportBatchDetail> = {}): MockBatch {
  const batchId = overrides.batchId ?? 301;
  return {
    detail: {
      batchId,
      fileName: "고객목록.xlsx",
      targetType: "CUSTOMER",
      status: "UPLOADED",
      sheets: [
        { name: "고객", rowCount: 60, columnCount: 5 },
        { name: "메모", rowCount: 10, columnCount: 2 },
      ],
      selectedSheetName: "고객",
      rowCount: 60,
      counts: null,
      executedAt: null,
      cancellableUntil: null,
      cancelledAt: null,
      failureReason: null,
      cancelSummary: null,
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
      ...overrides,
    },
    sheets: [
      { name: "고객", rowCount: 60, columnCount: 5 },
      { name: "메모", rowCount: 10, columnCount: 2 },
    ],
    selectedSheetName: "고객",
    supportRequestId: null,
    supportRequestStatus: null,
    mappingSaved: false,
    mapping: null,
    executeTicks: 0,
    failedRows: [],
    fixes: {},
  };
}

function withFailedRows(batch: MockBatch): MockBatch {
  batch.failedRows = Array.from({ length: batch.detail.counts?.failed ?? 0 }, (_, i) => 8 + 7 * i);
  return batch;
}

function initialState(): MockMigrationState {
  return {
    callerRole: "OWNER",
    callerImportAllowed: false,
    importGrants: {},
    remainingThisMonth: 3,
    monthlyLimitUnlimited: false,
    phoneSuggestion: false,
    targetTypes: null,
    dealFieldsSupported: false,
    batches: [
      withFailedRows(
        buildMockBatch({
          batchId: 301,
          status: "COMPLETED",
          counts: { total: 60, succeeded: 55, failed: 5, skippedDuplicate: 0, unprocessed: 0 },
          executedAt: "2026-11-09T10:30:00+09:00",
          cancellableUntil: futureIso(48),
          failureReason: "5건이 형식 오류로 실패했습니다.",
          version: 3,
        }),
      ),
      buildMockBatch({ batchId: 302, fileName: "매물목록.csv", targetType: "PROPERTY" }),
    ],
    liveStatus: false,
    retryBlocked: false,
    sessions: false,
    largeUpload: null,
    nextBatchId: 400,
    notCancelled: [{ entityType: "CUSTOMER", entityId: 9001, reason: "EXTERNAL_LINK" }],
    previewRowCount: 60,
    extraInfoSupported: true,
    extraFailure: null,
    incompleteValues: false,
  };
}

export const migrationState: MockMigrationState = initialState();

export function resetMigrationState() {
  Object.assign(migrationState, initialState());
}

const CUSTOMER_FIELDS = [
  { field: "customerSourceId", label: "원본 고객 ID", type: "string", required: false },
  { field: "customerName", label: "고객명", type: "string", required: true },
  { field: "customerPhone", label: "연락처", type: "string", required: false },
  { field: "customerEmail", label: "이메일", type: "string", required: false },
  { field: "customerMemo", label: "고객 메모", type: "string", required: false },
];

const PROPERTY_FIELDS = [
  { field: "propertySourceId", label: "원본 매물 ID", type: "string", required: false },
  { field: "propertyName", label: "매물명", type: "string", required: true },
  { field: "propertyAddress", label: "기본주소", type: "string", required: false },
  { field: "propertyMemo", label: "매물 메모", type: "string", required: false },
];

const DEAL_FIELDS = [
  { field: "propertyDealType", label: "거래유형", type: "string", required: false },
  { field: "propertySalePrice", label: "매매가", type: "number", required: false },
  { field: "propertyDepositAmount", label: "보증금", type: "number", required: false },
  { field: "propertyMonthlyRentAmount", label: "월세", type: "number", required: false },
  { field: "propertyManagerName", label: "담당자", type: "string", required: false },
];

const MOCK_DEAL_COLUMNS: Array<{ name: string; samples: string[]; field: string }> = [
  { name: "거래유형", samples: ["월세", "전세"], field: "propertyDealType" },
  { name: "보증금(만원)", samples: ["1,000", "30000"], field: "propertyDepositAmount" },
  { name: "월세(만원)", samples: ["70", ""], field: "propertyMonthlyRentAmount" },
  { name: "담당자", samples: ["김대표"], field: "propertyManagerName" },
];

const CONTRACT_COLUMNS: Array<{
  name: string;
  samples: string[];
  field: string | null;
  label?: string;
  required?: boolean;
}> = [
  { name: "계약번호", samples: ["K-1"], field: "contractSourceId", label: "원본 계약 번호" },
  {
    name: "매물번호",
    samples: ["P-1"],
    field: "contractPropertySourceId",
    label: "원본 매물 번호",
  },
  {
    name: "거래유형",
    samples: ["월세"],
    field: "contractDealType",
    label: "거래유형",
    required: true,
  },
  {
    name: "체결일",
    samples: ["2026-03-05"],
    field: "contractSignedDate",
    label: "체결일",
    required: true,
  },
  { name: "보증금", samples: ["10000000"], field: "contractDepositAmount", label: "보증금" },
  { name: "월세", samples: ["700000"], field: "contractMonthlyRentAmount", label: "월세" },
  { name: "해지일", samples: ["2026-05-01"], field: "contractEndedDate", label: "실제 종료일" },
  {
    name: "임대인",
    samples: ["김가나"],
    field: "contractSellerName",
    label: "매도인·임대인 이름",
    required: true,
  },
  {
    name: "임차인",
    samples: ["이다라"],
    field: "contractBuyerName",
    label: "매수인·임차인 이름",
    required: true,
  },
  { name: "특이사항", samples: ["연장 협의"], field: null },
];

const EXCLUDE_CODES = ["EMPTY", "DUPLICATE", "NOT_NEEDED", "SENSITIVE"];
/** 모의 서버가 민감하다고 판정하는 열 제목(FE 코드와 공유하지 않는 모의 자체 목록). */
const MOCK_SENSITIVE_TITLES = [
  "주민등록번호",
  "외국인등록번호",
  "여권번호",
  "카드번호",
  "cvv",
  "otp",
  "ssn",
  "계좌번호",
  "비밀번호",
];
function isMockSensitive(name: string): boolean {
  const lower = name.toLowerCase();
  return MOCK_SENSITIVE_TITLES.some((title) => lower.includes(title));
}

/** 서버처럼 민감한 열을 disposition=EXCLUDED, excludedReason=SENSITIVE로 표시한다(새 서버 모드). */
export function withMockSensitiveFlags(suggestion: MappingSuggestionWire): MappingSuggestionWire {
  return {
    ...suggestion,
    sourceColumns: suggestion.sourceColumns.map((column) =>
      isMockSensitive(column.name)
        ? {
            ...column,
            mappedTargetField: null,
            disposition: "EXCLUDED",
            excludedReason: "SENSITIVE",
          }
        : column,
    ),
  };
}
const MEMO_TARGETS = ["customerMemo", "propertyMemo", "propertyDescription", "contractMemo"];

export function mockSuggestion(
  targetType: string,
  extraInfoSupported = migrationState.extraInfoSupported,
): MappingSuggestionWire {
  const base = mockSuggestionBase(targetType);
  if (!extraInfoSupported || base.availableTargetFields.length === 0) return base;
  return withMockSensitiveFlags({
    ...base,
    capabilities: {
      extraInfo: true,
      excludeReasons: EXCLUDE_CODES,
      multiColumnTargets: MEMO_TARGETS,
      memoMaxLength: 10_000,
    },
  });
}

/** 실제 BE의 규칙 기반 헤더 일치 점수(0.95 강한 유사어 · 0.60 약한 유사어)와 같은 값을 쓴다. AI 정확도가 아니다. */
function mockSuggestionBase(targetType: string): MappingSuggestionWire {
  if (targetType === "CONTRACT" && migrationState.targetTypes?.includes("CONTRACT")) {
    return contractSuggestion();
  }
  const base = basicSuggestion(targetType);
  if (targetType !== "PROPERTY" || !migrationState.dealFieldsSupported) return base;
  return {
    sourceColumns: [
      ...base.sourceColumns,
      ...MOCK_DEAL_COLUMNS.map(({ name, samples, field }) => ({
        name,
        sampleValues: samples,
        mappedTargetField: field,
      })),
    ],
    suggestedMappings: [
      ...base.suggestedMappings,
      ...MOCK_DEAL_COLUMNS.map(({ name, field }) => ({
        sourceColumn: name,
        targetField: field,
        confidence: 0.6,
        reason: "WEAK_ALIAS",
        needsConfirmation: true,
      })),
    ],
    availableTargetFields: [...base.availableTargetFields, ...DEAL_FIELDS],
  };
}

function contractSuggestion(): MappingSuggestionWire {
  const mapped = CONTRACT_COLUMNS.flatMap(({ name, field, label, required }) =>
    field ? [{ name, field, label: label ?? name, required: required === true }] : [],
  );
  return {
    sourceColumns: CONTRACT_COLUMNS.map(({ name, samples, field }) => ({
      name,
      sampleValues: samples,
      mappedTargetField: field,
    })),
    suggestedMappings: mapped.map(({ name, field }) => ({
      sourceColumn: name,
      targetField: field,
      confidence: 0.95,
      reason: "EXACT",
      needsConfirmation: false,
    })),
    availableTargetFields: [
      ...mapped.map(({ field, label, required }) => ({ field, label, type: "string", required })),
      { field: "contractEnded", label: "종료 여부", type: "boolean", required: false },
      { field: "contractMemo", label: "계약 메모", type: "string", required: false },
    ],
  };
}

function basicSuggestion(targetType: string): MappingSuggestionWire {
  const isProperty = targetType === "PROPERTY";
  return {
    sourceColumns: isProperty
      ? [
          { name: "번호", sampleValues: ["P-1", "P-2"], mappedTargetField: "propertySourceId" },
          {
            name: "건물명",
            sampleValues: ["해든빌", "서울타워"],
            mappedTargetField: "propertyName",
          },
          {
            name: "비고",
            sampleValues: ["집주인과 협의 필요"],
            mappedTargetField: "propertyMemo",
          },
          { name: "급매", sampleValues: ["예"], mappedTargetField: null },
          { name: "주차", sampleValues: ["2대 가능"], mappedTargetField: null },
          { name: "수리 상태", sampleValues: ["전체 리모델링"], mappedTargetField: null },
        ]
      : [
          {
            name: "고객번호",
            sampleValues: ["C-1", "C-2", "C-3"],
            mappedTargetField: "customerSourceId",
          },
          { name: "성명", sampleValues: ["김가나", "이다라"], mappedTargetField: "customerName" },
          {
            name: "연락처",
            sampleValues: ["010-1234-5678"],
            mappedTargetField: "customerPhone",
          },
          { name: "기타", sampleValues: ["참고"], mappedTargetField: null },
        ],
    suggestedMappings: isProperty
      ? [
          {
            sourceColumn: "번호",
            targetField: "propertySourceId",
            confidence: 0.6,
            reason: "WEAK_ALIAS",
            needsConfirmation: true,
          },
          {
            sourceColumn: "건물명",
            targetField: "propertyName",
            confidence: 0.95,
            reason: "EXACT",
            needsConfirmation: false,
          },
          {
            sourceColumn: "비고",
            targetField: "propertyMemo",
            confidence: 0.6,
            reason: "WEAK_ALIAS",
            needsConfirmation: true,
          },
        ]
      : [
          { sourceColumn: "고객번호", targetField: "customerSourceId", confidence: 0.95 },
          { sourceColumn: "성명", targetField: "customerName", confidence: 0.95 },
          { sourceColumn: "연락처", targetField: "customerPhone", confidence: 0.95 },
        ],
    availableTargetFields:
      targetType === "CONTRACT" ? [] : isProperty ? PROPERTY_FIELDS : CUSTOMER_FIELDS,
  };
}

/** 계약 줄. 7행마다 이을 매물이 없는 오류, 5행마다 실제 종료일이 없는 끝난 계약 오류를 준다. */
function contractPreviewRow(index: number): PreviewRow {
  const number = index + 1;
  const hasError = number % 7 === 0;
  const lacksEndDate = !hasError && number % 5 === 0;
  return {
    sourceRowNumber: number + 1,
    sourceValues: { 계약번호: `K-${number}`, 거래유형: "월세", 보증금: "10000000" },
    normalizedValues: {
      contractSourceId: `K-${number}`,
      contractDealType: "MONTHLY",
      contractDepositAmount: 10_000_000,
      contractEnded: lacksEndDate,
    },
    unitConversions: [],
    relationMatches: hasError
      ? []
      : [
          {
            sourceField: "contractPropertySourceId",
            targetType: "PROPERTY",
            targetId: 500 + number,
            confidence: 1,
          },
          {
            sourceField: "contractSellerName",
            targetType: "CUSTOMER",
            targetId: 700 + number,
            confidence: 1,
          },
        ],
    warnings: hasError
      ? [
          {
            code: "PROPERTY_NOT_FOUND",
            field: "contractPropertySourceId",
            message: "이을 매물을 찾지 못했습니다.",
            severity: "ERROR",
          },
        ]
      : lacksEndDate
        ? [
            {
              code: "CONTRACT_END_DATE_REQUIRED",
              field: "contractEndedDate",
              message: "끝난 계약인데 실제로 언제 끝났는지 적혀 있지 않습니다.",
              severity: "ERROR",
            },
          ]
        : [],
    duplicateJudgement: "NEW",
    matchedTargetId: null,
  };
}

const NO_AMOUNTS = { salePrice: 0, depositAmount: 0, monthlyRentAmount: 0 };

function mockReconciliation(batch: MockBatch): ImportReconciliation {
  const executed = ["COMPLETED", "FAILED", "CANCELLED"].includes(batch.detail.status);
  const saved = batch.detail.counts?.succeeded ?? 0;
  const amounts = {
    ...NO_AMOUNTS,
    depositAmount: saved * 10_000_000,
    monthlyRentAmount: saved * 700_000,
  };
  const row = { dealType: "MONTHLY", sourceRows: saved, source: amounts, saved: amounts };
  const mapped = (field: string) =>
    batch.mapping?.mappings.some(({ targetField }) => targetField === field) === true;
  return {
    executed,
    matched: executed && batch.detail.status !== "CANCELLED",
    savedRecords: saved,
    contracts:
      executed && batch.detail.targetType === "CONTRACT"
        ? [
            {
              ...row,
              savedContracts: saved,
              endedContracts: 3,
              sellerLinked: saved,
              buyerLinked: 2,
            },
          ]
        : [],
    offers: executed && mapped("propertyDealType") ? [{ ...row, savedOffers: saved }] : [],
    managers:
      executed && mapped("propertyManagerName") ? { sourceRows: saved, savedRows: saved } : null,
  };
}

/** 앞자리 0이 빠진 오류 줄과 내선을 나눈 경고 줄. */
function phonePreviewRow(number: 1 | 2): PreviewRow {
  const missingZero = number === 1;
  return {
    sourceRowNumber: number + 1,
    sourceValues: {
      성명: `고객${number}`,
      연락처: missingZero ? "1012345678" : "02-1234-5678 내선 123",
    },
    normalizedValues: {
      customerName: `고객${number}`,
      customerPhone: missingZero ? null : "02-1234-5678",
      ...(missingZero ? {} : { customerMemo: "연락처(원본값): 02-1234-5678 내선 123" }),
    },
    unitConversions: [],
    relationMatches: [],
    warnings: [
      missingZero
        ? {
            code: "PHONE_LEADING_ZERO_MISSING",
            field: "customerPhone",
            message: "전화번호 맨 앞 0이 빠졌습니다.",
            severity: "ERROR",
            suggestedValue: "010-1234-5678",
          }
        : {
            code: "PHONE_EXTENSION_SEPARATED",
            field: "customerPhone",
            message: "전화번호에서 내선을 나눴습니다.",
            severity: "WARNING",
            suggestedValue: null,
          },
    ],
    duplicateJudgement: "NEW",
    matchedTargetId: null,
  };
}

function previewRow(index: number): PreviewRow {
  if (migrationState.phoneSuggestion && (index === 0 || index === 1)) {
    return phonePreviewRow(index === 0 ? 1 : 2);
  }
  const number = index + 1;
  const hasError = number % 7 === 0;
  const hasWarning = !hasError && number % 5 === 0;
  const isDuplicate = number === 11;
  return {
    sourceRowNumber: number + 1,
    sourceValues: { 고객번호: `C-${number}`, 성명: hasError ? null : `고객${number}` },
    normalizedValues: {
      customerSourceId: `C-${number}`,
      customerName: hasError ? null : `고객${number}`,
    },
    unitConversions: [],
    relationMatches:
      number % 10 === 0
        ? [{ sourceField: "성명", targetType: "CUSTOMER", targetId: 77, confidence: 0.8 }]
        : [],
    warnings: hasError
      ? [
          {
            code: "REQUIRED_VALUE_MISSING",
            field: "customerName",
            message: "고객명이 비어 있습니다.",
            severity: "ERROR",
          },
        ]
      : hasWarning
        ? [
            {
              code: "PHONE_FORMAT",
              field: "customerPhone",
              message: "연락처 형식을 바꿨습니다.",
              severity: "WARNING",
            },
          ]
        : [],
    duplicateJudgement: isDuplicate ? "DUPLICATE_EXISTING" : "NEW",
    matchedTargetId: isDuplicate ? 88 : null,
  };
}

function isExtraInfo(item: { targetField: string }) {
  return item.targetField === "EXTRA_INFO";
}

function isExcluded(item: { targetField: string }) {
  return item.targetField.startsWith("EXCLUDED:");
}

/** 저장한 매핑으로 원본 열별 보존 현황을 만든다. 보존 경로가 없는 서버를 흉내 내려면 null(404)이다. */
function mockPreservation(
  batch: MockBatch,
): (Preservation & { completeness: string; skippedRows: number }) | null {
  if (!migrationState.extraInfoSupported || !batch.mapping) return null;
  const rows = migrationState.previewRowCount;
  const failed = batch.detail.counts?.failed ?? 0;
  const unprocessed = batch.detail.counts?.unprocessed ?? 0;
  const skipped = batch.detail.counts?.skippedDuplicate ?? 0;
  const columns = mockSuggestionBase(batch.detail.targetType).sourceColumns.map((column) => {
    const mapped = batch.mapping?.mappings.find((item) => item.sourceColumn === column.name);
    if (mapped && isExcluded(mapped)) {
      return {
        sourceColumn: column.name,
        disposition: "EXCLUDED",
        targetField: null,
        nonEmptyRows: rows,
        preservedRows: 0,
        notPreservedRows: rows,
        excludedReason: mapped.targetField.split(":")[1] ?? null,
      };
    }
    const asExtra = mapped === undefined || isExtraInfo(mapped);
    return {
      sourceColumn: column.name,
      disposition: asExtra ? "EXTRA_INFO" : "MAPPED",
      targetField: asExtra ? null : mapped.targetField,
      nonEmptyRows: rows,
      // BE는 성공한 줄만 보존으로 세므로 실패·중복으로 건너뛴 줄·미처리 줄의 값은 보존되지 않은 줄로 센다.
      preservedRows: rows - failed - skipped - unprocessed,
      notPreservedRows: failed + skipped + unprocessed,
      excludedReason: null,
    };
  });
  const hasExcluded = columns.some((column) => column.disposition === "EXCLUDED");
  // BE ImportPreservationService.completeness()와 같은 우선순위: 실패 → 미처리 → 값 손실 → 제외 열 → 중복 건너뜀 → 완료.
  const completeness =
    failed > 0
      ? "INCOMPLETE_FAILED_ROWS"
      : unprocessed > 0
        ? "INCOMPLETE_UNPROCESSED"
        : migrationState.incompleteValues
          ? "INCOMPLETE_VALUES_NOT_PRESERVED"
          : hasExcluded
            ? "COMPLETE_WITH_EXCLUDED_COLUMNS"
            : skipped > 0
              ? "COMPLETE_WITH_SKIPPED_DUPLICATES"
              : "COMPLETE";
  return {
    columns,
    completeness,
    skippedRows: skipped,
  };
}

export function findBatch(id: string | readonly string[] | undefined): MockBatch | undefined {
  return visibleBatches().find((batch) => String(batch.detail.batchId) === String(id));
}

function isOwnerCaller() {
  return migrationState.callerRole === "OWNER";
}

function visibleBatches(): MockBatch[] {
  if (isOwnerCaller()) return migrationState.batches;
  return migrationState.batches.filter((batch) => batch.isStaffUpload);
}

export function denied() {
  return isOwnerCaller() || migrationState.callerImportAllowed ? null : mockErrors.forbidden();
}

/** 대표만 직원의 가져오기 권한을 읽고 바꾼다. 거절할 때는 거절 응답을, 아니면 직원을 돌려준다. */
function permissionTarget(id: string | readonly string[] | undefined) {
  if (!isOwnerCaller()) return { refused: mockErrors.forbidden() };
  const member = getMockOfficeState().members.find(
    (item) => String(item.membershipId) === String(id) && item.status === "APPROVED",
  );
  if (!member) return { refused: mockErrors.notFound() };
  if (member.role !== "AGENT" && member.role !== "DEPUTY") {
    return { refused: errorResponse(400, "INVALID_REQUEST", "직원이 아닙니다.") };
  }
  return { member };
}

/** 줄만 고쳤으면 고치기 전의 버전도 받는다. 파일 하나의 다시 처리와 취소에만 쓴다. */
function acceptsVersion({ detail, rowEdits }: MockBatch, version: number): boolean {
  return (
    version === detail.version ||
    (rowEdits?.to === detail.version && version >= rowEdits.from && version < rowEdits.to)
  );
}

/** BE 계약: 줄을 고치거나 만기일을 종료일로 써도 버전이 오르지만 응답에는 새 버전이 없다. */
function raiseEditedVersion(batch: MockBatch) {
  const { version } = batch.detail;
  const from = batch.rowEdits?.to === version ? batch.rowEdits.from : version;
  batch.detail.version = version + 1;
  batch.rowEdits = { from, to: version + 1 };
}

export function isRetryable({ detail }: MockBatch): boolean {
  const counts = detail.counts;
  if (migrationState.retryBlocked || !counts || !["COMPLETED", "FAILED"].includes(detail.status))
    return false;
  return counts.failed > 0 || (detail.status === "FAILED" && counts.unprocessed > 0);
}

export function toListItem(batch: MockBatch): ImportBatchItem {
  const { detail } = batch;
  return {
    batchId: detail.batchId,
    fileName: detail.fileName,
    targetType: detail.targetType,
    status: detail.status,
    createdAt: detail.createdAt,
    rowCount: detail.rowCount ?? null,
    executedAt: detail.executedAt ?? null,
    cancellableUntil: detail.cancellableUntil ?? null,
    supportRequestId: batch.supportRequestId,
    supportRequestStatus: batch.supportRequestStatus,
    eligibleForSupport:
      ["UPLOADED", "MAPPING", "PREVIEW"].includes(detail.status) && batch.supportRequestId === null,
    officeId: detail.officeId,
    updatedAt: detail.updatedAt,
    version: detail.version,
    ...(migrationState.liveStatus
      ? {
          succeededCount: detail.counts?.succeeded ?? null,
          failedCount: detail.counts?.failed ?? null,
          skippedDuplicateCount: detail.counts?.skippedDuplicate ?? null,
          unprocessedCount: detail.counts?.unprocessed ?? null,
          retryable: isRetryable(batch),
        }
      : {}),
  };
}

export function isManaged(batch: MockBatch) {
  return (
    batch.supportRequestId !== null &&
    !["CANCELLED", "REJECTED"].includes(batch.supportRequestStatus ?? "")
  );
}

export function advanceExecution(batch: MockBatch) {
  if (batch.detail.status !== "EXECUTING") return;
  const total = batch.detail.counts?.total ?? 60;
  if (batch.resumed && batch.detail.counts) {
    const counts = batch.detail.counts;
    const step = Math.min(30, counts.unprocessed);
    batch.detail.counts = {
      ...counts,
      succeeded: counts.succeeded + step,
      unprocessed: counts.unprocessed - step,
    };
    if (batch.detail.counts.unprocessed === 0) {
      batch.resumed = false;
      batch.detail.status = "COMPLETED";
      batch.detail.executedAt = NOW;
      batch.detail.cancellableUntil = futureIso(48);
      batch.detail.failureReason =
        counts.failed > 0 ? `${counts.failed}건이 형식 오류로 실패했습니다.` : null;
    }
    return;
  }
  batch.executeTicks += 1;
  const done = Math.min(total, batch.executeTicks * 30);
  const failed = Math.floor(done / 12);
  const skippedDuplicate = done > 0 ? 1 : 0;
  batch.detail.counts = {
    total,
    succeeded: done - failed - skippedDuplicate,
    failed,
    skippedDuplicate,
    unprocessed: total - done,
  };
  if (done >= total) {
    withFailedRows(batch);
    batch.detail.status = "COMPLETED";
    batch.detail.executedAt = NOW;
    batch.detail.cancellableUntil = futureIso(48);
    batch.detail.failureReason = failed > 0 ? `${failed}건이 형식 오류로 실패했습니다.` : null;
  }
}

const EDITABLE = ["UPLOADED", "MAPPING", "PREVIEW"];

export const migrationHandlers = [
  http.get("/api/import-permissions/me", () =>
    HttpResponse.json({
      allowed: getMockAuthContext()?.role === "OWNER" || migrationState.callerImportAllowed,
    }),
  ),
  http.get("/api/import-permissions/:membershipId", ({ params }) => {
    const { member, refused } = permissionTarget(params.membershipId);
    if (!member) return refused;
    return HttpResponse.json({
      allowed: migrationState.importGrants[member.membershipId] ?? member.role === "AGENT",
    });
  }),
  http.put("/api/import-permissions/:membershipId", async ({ params, request }) => {
    const { member, refused } = permissionTarget(params.membershipId);
    if (!member) return refused;
    const { allowed } = (await request.json()) as { allowed: boolean };
    migrationState.importGrants[member.membershipId] = allowed;
    return HttpResponse.json({ allowed });
  }),
  // 활성 등록을 서버가 통째로 맡는 기능은 지금 서버에 없다.
  http.get("/api/property-activations", () => mockErrors.notFound()),

  http.get("/api/import-batches", () => {
    const blocked = denied();
    if (blocked) return blocked;
    const body: ImportBatchList = {
      items: visibleBatches().map(toListItem),
      remainingThisMonth: migrationState.remainingThisMonth,
      ...(migrationState.monthlyLimitUnlimited ? { monthlyLimitUnlimited: true } : {}),
      ...(migrationState.targetTypes ? { targetTypes: migrationState.targetTypes } : {}),
      ...(migrationState.sessions
        ? { sessions: true, largeUpload: migrationState.largeUpload }
        : {}),
    };
    return HttpResponse.json(body);
  }),

  http.post("/api/import-batches", async ({ request }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    const targetType = String(form?.get("targetType") ?? "CUSTOMER");
    const fileName = file && typeof file !== "string" ? file.name : "업로드한 파일.xlsx";
    const name = fileName.toLowerCase();
    if (!/\.(xls|xlsx|csv)$/.test(name)) {
      return errorResponse(400, "UNSUPPORTED_FILE_TYPE", "지원하지 않는 형식입니다.");
    }
    const batch = buildMockBatch({
      batchId: migrationState.nextBatchId,
      fileName,
      targetType,
    });
    batch.isStaffUpload = !isOwnerCaller();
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
        createdAt: NOW,
        updatedAt: NOW,
        version: 1,
      },
      { status: 201 },
    );
  }),

  http.get("/api/import-batches/:batchId", ({ params }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch) return mockErrors.notFound();
    advanceExecution(batch);
    return HttpResponse.json({
      ...batch.detail,
      sheets: batch.sheets,
      selectedSheetName: batch.selectedSheetName,
      ...(migrationState.liveStatus ? { retryable: isRetryable(batch) } : {}),
    });
  }),

  http.post("/api/import-batches/:batchId/stop", ({ params, request }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch || !migrationState.liveStatus) return mockErrors.notFound();
    if (batch.detail.status !== "EXECUTING") {
      return errorResponse(409, "INVALID_TRANSITION", "실행 중이 아닙니다.");
    }
    const seen = request.headers.get("If-Match");
    if (seen !== null && Number(seen) !== batch.detail.version) {
      return errorResponse(409, "VERSION_CONFLICT", "그사이 바뀌었습니다.");
    }
    batch.detail.status = "FAILED";
    batch.detail.failureReason = "실행을 멈췄습니다. 저장한 줄은 그대로 있습니다.";
    batch.detail.version += 1;
    return HttpResponse.json({
      batchId: batch.detail.batchId,
      status: "FAILED",
      cancellableUntil: null,
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: batch.detail.version,
    });
  }),

  http.get("/api/import-batches/:batchId/property-activation", () => mockErrors.notFound()),
  http.get("/api/import-batches/:batchId/preservation", ({ params }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch) return mockErrors.notFound();
    const body = mockPreservation(batch);
    return body ? HttpResponse.json(body) : mockErrors.notFound();
  }),

  http.get("/api/import-batches/:batchId/reconciliation", ({ params }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch || !migrationState.sessions) return mockErrors.notFound();
    return HttpResponse.json(mockReconciliation(batch));
  }),

  http.put("/api/import-batches/:batchId/sheet", async ({ params, request }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch) return mockErrors.notFound();
    if (isManaged(batch)) {
      return errorResponse(409, "IMPORT_MANAGED_BY_SUPPORT", "지원 신청 중입니다.");
    }
    if (!EDITABLE.includes(batch.detail.status)) {
      return errorResponse(409, "INVALID_TRANSITION", "변경할 수 없는 상태입니다.");
    }
    const match = request.headers.get("If-Match");
    if (match === null) return errorResponse(400, "INVALID_REQUEST", "If-Match가 필요합니다.");
    if (Number(match) !== batch.detail.version) {
      return mockErrors.versionConflict(batch.detail.version);
    }
    const body = (await request.json()) as { sheetName: string };
    const sheet = batch.sheets.find((item) => item.name === body.sheetName);
    if (!sheet) return mockErrors.validation([{ field: "sheetName", message: "없는 시트입니다." }]);
    batch.selectedSheetName = sheet.name;
    batch.detail.rowCount = sheet.rowCount;
    batch.detail.version += 1;
    return HttpResponse.json({
      batchId: batch.detail.batchId,
      status: batch.detail.status,
      fileName: batch.detail.fileName,
      sheets: batch.sheets,
      selectedSheetName: batch.selectedSheetName,
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: batch.detail.version,
    });
  }),

  http.get("/api/import-batches/:batchId/mapping-suggestion", ({ params }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch) return mockErrors.notFound();
    return HttpResponse.json(mockSuggestion(batch.detail.targetType));
  }),

  http.put("/api/import-batches/:batchId/mapping", async ({ params, request }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch) return mockErrors.notFound();
    if (isManaged(batch)) {
      return errorResponse(409, "IMPORT_MANAGED_BY_SUPPORT", "지원 신청 중입니다.");
    }
    if (!EDITABLE.includes(batch.detail.status)) {
      return errorResponse(409, "INVALID_TRANSITION", "변경할 수 없는 상태입니다.");
    }
    const mappingMatch = request.headers.get("If-Match");
    if (mappingMatch === null) {
      return mockErrors.validation([
        { field: "If-Match", code: "REQUIRED", message: "버전 정보가 필요합니다." },
      ]);
    }
    if (Number(mappingMatch) !== batch.detail.version) {
      return mockErrors.versionConflict(batch.detail.version);
    }
    const body = (await request.json()) as {
      mappings: Array<{ sourceColumn: string; targetField: string }>;
      sourceSystem: string;
    };
    if (!body.sourceSystem?.trim()) {
      return mockErrors.validation([
        { field: "sourceSystem", message: "원본 시스템 이름이 필요합니다." },
      ]);
    }
    const preserves = migrationState.extraInfoSupported;
    // 구버전 서버는 보존·제외 값을 모르므로 거절한다. 새 서버는 메모 항목에만 여러 열을 허용하고,
    // 민감한 제목의 열을 보존으로 보내면 거절한다.
    if (!preserves && body.mappings.some((item) => isExtraInfo(item) || isExcluded(item))) {
      return mockErrors.validation([{ field: "mappings", message: "알 수 없는 대상 항목입니다." }]);
    }
    const badReason = body.mappings.find(
      (item) => isExcluded(item) && !EXCLUDE_CODES.includes(item.targetField.split(":")[1] ?? ""),
    );
    if (badReason) {
      return mockErrors.validation([
        { field: "mappings", message: "제외 사유 코드가 올바르지 않습니다." },
      ]);
    }
    if (
      preserves &&
      body.mappings.some((item) => !isExcluded(item) && isMockSensitive(item.sourceColumn))
    ) {
      return mockErrors.validation([
        {
          field: "mappings[].targetField",
          code: "NOT_ALLOWED",
          message: "저장할 수 없는 정보로 보이는 열은 제외만 할 수 있습니다.",
        },
      ]);
    }
    const counts = new Map<string, number>();
    for (const item of body.mappings) {
      if (isExtraInfo(item) || isExcluded(item)) continue;
      counts.set(item.targetField, (counts.get(item.targetField) ?? 0) + 1);
    }
    const repeated = [...counts].find(
      ([field, count]) => count > 1 && !(preserves && MEMO_TARGETS.includes(field)),
    );
    if (repeated) {
      return mockErrors.validation([
        { field: "mappings", message: "같은 대상 항목을 두 열에 연결할 수 없습니다." },
      ]);
    }
    batch.mapping = { mappings: body.mappings };
    batch.mappingSaved = true;
    batch.detail.status = "MAPPING";
    batch.detail.version += 1;
    return HttpResponse.json({
      batchId: batch.detail.batchId,
      officeId: 12,
      status: "MAPPING",
      rowCount: null,
      executedAt: null,
      cancellableUntil: null,
      cancelledAt: null,
      createdAt: NOW,
      updatedAt: NOW,
      version: batch.detail.version,
    });
  }),

  http.get("/api/import-batches/:batchId/preview", ({ params, request }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch) return mockErrors.notFound();
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? 0);
    const size = Number(url.searchParams.get("size") ?? 25);
    const total = migrationState.previewRowCount;
    const all = Array.from({ length: total }, (_, index) =>
      batch.detail.targetType === "CONTRACT" ? contractPreviewRow(index) : previewRow(index),
    );
    const errorRows = all.filter((row) => row.warnings?.some((w) => w.severity === "ERROR")).length;
    const warningRows = all.filter((row) =>
      row.warnings?.some((w) => w.severity === "WARNING"),
    ).length;
    const body: ImportPreview = {
      rows: all.slice(page * size, page * size + size),
      duplicateWarnings: [
        {
          sourceRowNumber: 12,
          sourceSystem: "양셀-2026",
          sourceType: "CUSTOMER",
          sourceId: "C-11",
          existingTargetId: 88,
          reason: "DUPLICATE_EXISTING",
          existingArchived: false,
        },
      ],
      summary: {
        rowCount: total,
        errorRowCount: errorRows,
        warningCount: warningRows,
        duplicateCount: 1,
        newCount: total - errorRows - 1,
        alreadyImportedCount: 0,
        duplicateInFileCount: 0,
        duplicateExistingCount: 1,
        relationMatchCount: all.filter((row) => (row.relationMatches?.length ?? 0) > 0).length,
      },
      page,
      size,
      totalElements: total,
    };
    return HttpResponse.json(body);
  }),

  http.post("/api/import-batches/:batchId/execute", ({ params, request }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch) return mockErrors.notFound();
    // BE 계약: If-Match는 보내면 검사한다(ImportBatchController execute).
    const ifMatch = request.headers.get("If-Match");
    if (ifMatch !== null && Number(ifMatch) !== batch.detail.version) {
      return mockErrors.versionConflict(batch.detail.version);
    }
    if (isManaged(batch)) {
      return errorResponse(409, "IMPORT_MANAGED_BY_SUPPORT", "지원 신청 중입니다.");
    }
    if (!["MAPPING", "PREVIEW"].includes(batch.detail.status) || !batch.mappingSaved) {
      return errorResponse(409, "INVALID_TRANSITION", "매핑을 먼저 확정해 주세요.");
    }
    if (!migrationState.monthlyLimitUnlimited) {
      if (migrationState.remainingThisMonth <= 0) {
        return errorResponse(429, "IMPORT_QUOTA_EXCEEDED", "이번 달 한도를 모두 사용했습니다.");
      }
      migrationState.remainingThisMonth -= 1;
    }
    batch.detail.status = "EXECUTING";
    batch.detail.counts = {
      total: migrationState.previewRowCount,
      succeeded: 0,
      failed: 0,
      skippedDuplicate: 0,
      unprocessed: migrationState.previewRowCount,
    };
    batch.executeTicks = 0;
    batch.detail.version += 1;
    return HttpResponse.json({
      batchId: batch.detail.batchId,
      status: "EXECUTING",
      cancellableUntil: null,
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: batch.detail.version,
    });
  }),

  http.post("/api/import-batches/:batchId/cancel", ({ params, request }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch) return mockErrors.notFound();
    const expected = request.headers.get("If-Match");
    if (expected !== null && !acceptsVersion(batch, Number(expected))) {
      return errorResponse(409, "VERSION_CONFLICT", "다른 곳에서 먼저 바뀌었습니다.");
    }
    if (batch.detail.status !== "COMPLETED") {
      return errorResponse(409, "IMPORT_NOT_CANCELLABLE", "취소할 수 없습니다.");
    }
    const cancelledCount = batch.detail.counts?.succeeded ?? 0;
    batch.detail.status = "CANCELLED";
    batch.detail.cancelledAt = NOW;
    batch.detail.cancelSummary = { cancelledCount, notCancelled: migrationState.notCancelled };
    batch.detail.version += 1;
    return HttpResponse.json({
      batchId: batch.detail.batchId,
      officeId: 12,
      status: "CANCELLED",
      cancelledCount,
      notCancelled: migrationState.notCancelled,
      rowCount: null,
      executedAt: null,
      cancellableUntil: null,
      cancelledAt: NOW,
      createdAt: NOW,
      updatedAt: NOW,
      version: batch.detail.version,
    });
  }),

  http.get("/api/import-batches/:batchId/rows", ({ params, request }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch) return mockErrors.notFound();
    if (!["COMPLETED", "FAILED", "CANCELLED", "EXECUTING"].includes(batch.detail.status)) {
      return errorResponse(409, "INVALID_TRANSITION", "아직 실행하지 않았습니다.");
    }
    const url = new URL(request.url);
    const outcome = url.searchParams.get("outcome") ?? "FAILED";
    const page = Number(url.searchParams.get("page") ?? 0);
    const size = Number(url.searchParams.get("size") ?? 50);
    const all = mockRows(batch, outcome);
    return HttpResponse.json({
      rows: all.slice(page * size, page * size + size),
      summary: summarizeRows(batch),
      page,
      size,
      totalElements: all.length,
    });
  }),

  http.put(
    "/api/import-batches/:batchId/rows/:rowNumber/correction",
    async ({ params, request }) => {
      const blocked = denied();
      if (blocked) return blocked;
      const batch = findBatch(params.batchId);
      if (!batch) return mockErrors.notFound();
      const rowNumber = Number(params.rowNumber);
      if (
        !batch.failedRows.includes(rowNumber) ||
        !["COMPLETED", "FAILED"].includes(batch.detail.status)
      ) {
        return errorResponse(409, "INVALID_TRANSITION", "고칠 수 없는 줄입니다.");
      }
      const body = (await request.json()) as { values?: Record<string, string> };
      const values = body.values ?? {};
      if (Object.values(values).some((value) => value.includes(MOCK_HIDDEN_VALUE))) {
        return errorResponse(400, "INVALID_REQUEST", "가려진 문구는 저장할 수 없습니다.");
      }
      if (Object.keys(values).some((key) => key === "customerMemo" || key === "propertyMemo")) {
        return mockErrors.validation([
          {
            field: "values.customerMemo",
            code: "NOT_ALLOWED",
            message: "합친 메모는 통째로 고칠 수 없습니다.",
          },
        ]);
      }
      batch.fixes[rowNumber] = { ...batch.fixes[rowNumber], ...(body.values ?? {}) };
      raiseEditedVersion(batch);
      return HttpResponse.json(failedRow(batch, rowNumber));
    },
  ),

  http.post("/api/import-batches/:batchId/rows/contract-end-dates", async ({ params, request }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch) return mockErrors.notFound();
    const { source, rowNumbers } = (await request.json()) as {
      source?: string;
      rowNumbers?: number[];
    };
    if (source !== "TERM" || !rowNumbers?.length) return mockErrors.validation([]);
    if (
      batch.detail.targetType !== "CONTRACT" ||
      !["COMPLETED", "FAILED"].includes(batch.detail.status)
    ) {
      return errorResponse(409, "INVALID_TRANSITION", "종료일을 적을 수 없습니다.");
    }
    let applied = 0;
    for (const row of new Set(rowNumbers)) {
      const { termDate } = mockContractRow(row);
      if (!batch.failedRows.includes(row) || isFixed(batch, row) || termDate > MOCK_TODAY) continue;
      batch.fixes[row] = {
        ...batch.fixes[row],
        contractEnded: "예",
        contractEndedDate: termDate,
      };
      applied += 1;
    }
    if (applied > 0) raiseEditedVersion(batch);
    return HttpResponse.json({ applied, skipped: new Set(rowNumbers).size - applied });
  }),

  http.get("/api/import-batches/:batchId/failed-rows.csv", ({ params }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch) return mockErrors.notFound();
    const lines = ["﻿원본 행 번호,고객번호,성명,실패 원인,고치는 방법"];
    for (const row of batch.failedRows) {
      lines.push(
        `${row},C-${row},고객${row},이메일 형식이 올바르지 않습니다.,name@example.com 형식으로 고쳐 주세요.`,
      );
    }
    return new HttpResponse(lines.join("\r\n"), {
      headers: {
        "Content-Type": "text/csv; charset=UTF-8",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent("이전_실패한_줄.csv")}`,
      },
    });
  }),

  http.post("/api/import-batches/:batchId/retry-failed", ({ params, request }) => {
    const blocked = denied();
    if (blocked) return blocked;
    const batch = findBatch(params.batchId);
    if (!batch) return mockErrors.notFound();
    const expected = request.headers.get("If-Match");
    if (expected !== null && !acceptsVersion(batch, Number(expected))) {
      return mockErrors.versionConflict(batch.detail.version);
    }
    const unprocessed = batch.detail.counts?.unprocessed ?? 0;
    const isStopped = batch.detail.status === "FAILED" && unprocessed > 0;
    if (!isStopped && (batch.detail.status !== "COMPLETED" || batch.failedRows.length === 0)) {
      return errorResponse(409, "INVALID_TRANSITION", "다시 처리할 실패 건이 없습니다.");
    }
    const stillFailed = batch.failedRows.filter((row) => !isFixed(batch, row));
    const counts = batch.detail.counts;
    if (counts) {
      batch.detail.counts = {
        ...counts,
        succeeded: counts.succeeded + (batch.failedRows.length - stillFailed.length),
        failed: stillFailed.length,
      };
    }
    batch.failedRows = stillFailed;
    if (isStopped) {
      // BE 계약: 멈춘 파일은 저장한 줄을 두고 처리하지 않은 줄을 이어서 실행한다.
      batch.detail.status = "EXECUTING";
      batch.resumed = true;
    }
    batch.detail.failureReason =
      stillFailed.length > 0 ? `${stillFailed.length}건이 실패했습니다.` : null;
    batch.detail.version += 1;
    return HttpResponse.json({
      batchId: batch.detail.batchId,
      status: batch.detail.status,
      cancellableUntil: batch.detail.cancellableUntil ?? null,
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: batch.detail.version,
    });
  }),
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^0\d{1,2}-?\d{3,4}-?\d{4}$/;

function failedKind(row: number): "email" | "phone" | "name" {
  const kinds = ["email", "phone", "name"] as const;
  return kinds[Math.floor((row - 8) / 7) % 3] ?? "email";
}

function fieldFor(kind: "email" | "phone" | "name") {
  if (kind === "email") return { field: "customerEmail", label: "이메일", bad: "이메일아님" };
  if (kind === "phone") return { field: "customerPhone", label: "연락처", bad: "12-34" };
  return { field: "customerName", label: "고객명", bad: "" };
}

const MOCK_TODAY = NOW.slice(0, 10);

/** 실패한 계약 줄. 종료일이 없는 임대, 종료 여부가 없는 매매, 만기 전에 끝난 임대를 번갈아 준다. */
function mockContractRow(row: number) {
  const kind = Math.floor((row - 8) / 7) % 3;
  const isSale = kind === 1;
  return {
    isSale,
    isUnclear: kind === 1,
    termDate: kind === 2 ? "2028-03-31" : isSale ? "2026-03-31" : "2026-04-01",
  };
}

function contractFailedRow(batch: MockBatch, row: number) {
  const { isSale, isUnclear, termDate } = mockContractRow(row);
  const fix = batch.fixes[row] ?? {};
  const fixed = isFixed(batch, row);
  const field = (name: string, label: string, value: string | null) => ({
    field: name,
    label,
    value: fix[name] ?? value,
    corrected: fix[name] !== undefined,
  });
  return {
    rowNumber: row,
    outcome: "FAILED" as const,
    label: null,
    sourceId: `K-${row}`,
    issues: fixed
      ? []
      : [
          isUnclear
            ? {
                code: "CONTRACT_END_UNCLEAR",
                field: "contractEnded",
                fieldLabel: "종료 여부",
                message: "날짜는 지났는데 끝난 계약인지 적혀 있지 않습니다.",
                fix: "끝난 계약이면 '종료 여부'에 예를, 계속되는 계약이면 아니오를 적어 주세요.",
                correctable: true,
              }
            : {
                code: "CONTRACT_END_DATE_REQUIRED",
                field: "contractEndedDate",
                fieldLabel: "실제 종료일",
                message: "끝난 계약인데 실제로 언제 끝났는지 적혀 있지 않습니다.",
                fix: "실제 종료일을 적어 주세요.",
                correctable: true,
              },
        ],
    skipReason: null,
    targetId: null,
    fields: [
      field("contractDealType", "거래유형", isSale ? "매매" : "월세"),
      field("contractBalanceDueDate", "잔금일", isSale ? termDate : null),
      field("contractLeaseEndDate", "임대 만기일", isSale ? null : termDate),
      field("contractEnded", "종료 여부", isUnclear ? null : "예"),
      field("contractEndedDate", "실제 종료일", null),
    ],
    readyToRetry: fixed,
  };
}

function isFixed(batch: MockBatch, row: number): boolean {
  if (migrationState.extraFailure) {
    const value = batch.fixes[row]?.[`extra:${EXTRA_FAILURE_COLUMN}`];
    return value !== undefined && !value.includes(MOCK_HIDDEN_VALUE);
  }
  if (batch.detail.targetType === "CONTRACT") {
    const fix = batch.fixes[row];
    return Boolean(fix?.contractEndedDate) || fix?.contractEnded === "아니오";
  }
  const kind = failedKind(row);
  const value = batch.fixes[row]?.[fieldFor(kind).field];
  if (value === undefined) return false;
  if (kind === "email") return EMAIL.test(value);
  if (kind === "phone") return PHONE.test(value);
  return value.trim() !== "";
}

function extraFailedRow(batch: MockBatch, row: number) {
  const tooLong = migrationState.extraFailure === "TOO_LONG";
  const key = `extra:${EXTRA_FAILURE_COLUMN}`;
  const draft = batch.fixes[row]?.[key];
  const fixed = isFixed(batch, row);
  return {
    rowNumber: row,
    outcome: "FAILED" as const,
    label: `고객${row}`,
    sourceId: `C-${row}`,
    issues: fixed
      ? []
      : [
          {
            code: tooLong ? "EXTRA_INFO_TOO_LONG" : "EXTRA_INFO_SENSITIVE",
            field: "customerMemo",
            fieldLabel: "고객 메모",
            message: tooLong
              ? "표준 항목에 연결되지 않은 열을 메모에 합치면 10000자를 넘습니다(현재 10300자). 값이 긴 열을 줄이거나 필요 없는 열을 제외해 주세요. 글자를 자르지 않습니다."
              : `'${EXTRA_FAILURE_COLUMN}' 열에서 주민등록번호·카드번호·계좌번호 같은 민감 번호가 감지됐습니다.`,
            fix: "서버가 주는 고치는 방법",
            correctable: true,
          },
        ],
    skipReason: null,
    targetId: null,
    fields: [
      {
        field: key,
        label: EXTRA_FAILURE_COLUMN,
        value: draft ?? (tooLong ? "긴 내용" : MOCK_HIDDEN_VALUE),
        corrected: draft !== undefined,
      },
    ],
    readyToRetry: fixed,
  };
}

function failedRow(batch: MockBatch, row: number) {
  if (migrationState.extraFailure) return extraFailedRow(batch, row);
  if (batch.detail.targetType === "CONTRACT") return contractFailedRow(batch, row);
  const kind = failedKind(row);
  const target = fieldFor(kind);
  const draft = batch.fixes[row]?.[target.field];
  const fixed = isFixed(batch, row);
  const missingZero = migrationState.phoneSuggestion && kind === "phone";
  const digits = `${String(row).padStart(2, "0")}345678`;
  const message =
    kind === "email"
      ? "이메일 형식이 올바르지 않습니다."
      : kind === "phone"
        ? "전화번호 형식이 올바르지 않습니다."
        : "필수 값이 비어 있습니다.";
  const fix =
    kind === "email"
      ? "name@example.com 형식으로 고쳐 주세요."
      : kind === "phone"
        ? "010-1234-5678 형식의 번호로 고쳐 주세요."
        : "'고객명' 칸이 비어 있습니다. 값을 입력해 주세요.";
  return {
    rowNumber: row,
    outcome: "FAILED" as const,
    label: kind === "name" ? null : `고객${row}`,
    sourceId: `C-${row}`,
    issues: fixed
      ? []
      : [
          {
            code: missingZero ? "PHONE_LEADING_ZERO_MISSING" : "MOCK",
            field: target.field,
            fieldLabel: target.label,
            message,
            fix,
            correctable: true,
          },
        ],
    skipReason: null,
    targetId: null,
    fields: [
      {
        field: target.field,
        label: target.label,
        value: draft ?? (missingZero ? `10${digits}` : target.bad),
        corrected: draft !== undefined,
        ...(missingZero ? { suggestedValue: `010-${digits.slice(0, 4)}-${digits.slice(4)}` } : {}),
      },
    ],
    readyToRetry: fixed,
  };
}

function summarizeRows(batch: MockBatch) {
  const counts = batch.detail.counts;
  return {
    succeeded: counts?.succeeded ?? 0,
    failed: counts?.failed ?? 0,
    skipped: counts?.skippedDuplicate ?? 0,
  };
}

function mockRows(batch: MockBatch, outcome: string) {
  if (outcome === "FAILED") return batch.failedRows.map((row) => failedRow(batch, row));
  const counts = batch.detail.counts;
  const total = counts?.total ?? 0;
  const failed = new Set(batch.failedRows);
  const wanted =
    outcome === "SUCCEEDED" ? (counts?.succeeded ?? 0) : (counts?.skippedDuplicate ?? 0);
  const rows = [];
  for (let n = 2; n <= total + 1 && rows.length < wanted; n += 1) {
    if (failed.has(n)) continue;
    const skipped = n === 12;
    if ((outcome === "SKIPPED") !== skipped) continue;
    rows.push({
      rowNumber: n,
      outcome: outcome as "SUCCEEDED" | "SKIPPED",
      label: `고객${n}`,
      sourceId: `C-${n}`,
      issues: [],
      skipReason: skipped ? "DUPLICATE_EXISTING" : null,
      targetId: 1000 + n,
      fields: [],
      readyToRetry: false,
    });
  }
  return rows;
}
