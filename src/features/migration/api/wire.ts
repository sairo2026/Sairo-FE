import { z } from "zod";
import { UPLOAD_MAX_BYTES } from "@/shared/lib/upload-limit";
import {
  ImportBatchDetailResponseSchema,
  ImportBatchListResponseSchema,
  ImportMappingSuggestionResponseSchema,
  ImportPreviewResponseSchema,
  ImportSupportRequestDetailResponseSchema,
} from "@/lib/api/contracts/migration.schema";
import type { ImportMappingConfirmRequest } from "@/lib/api/contracts/migration.schema";

/**
 * 가져오기 목록의 한 줄. 처리 전 건수(unprocessedCount)와 다시 처리 가능 여부(retryable)는 새 서버만 보낸다.
 * 여러 파일 묶음의 파일도 같은 모양이다.
 */
export const ImportBatchItemSchema = ImportBatchListResponseSchema.shape.items.element.extend({
  unprocessedCount: z.number().nullish(),
  retryable: z.boolean().nullish(),
});
export type ImportBatchItem = z.infer<typeof ImportBatchItemSchema>;

/** 큰 파일을 조각으로 올릴 수 있을 때만 서버가 보내는 한도. */
export const LargeUploadLimitsSchema = z.object({
  partBytes: z.number().int().positive().max(UPLOAD_MAX_BYTES),
  // XLS는 별도 상한과 확장자를 모두 알리는 서버만 지원한다.
  xlsMaxBytes: z.number().int().positive().nullish().catch(null),
  maxBytes: z.number().int().positive(),
  maxRows: z.number().int().positive(),
  extensions: z.array(z.string()),
});
export type LargeUploadLimits = z.infer<typeof LargeUploadLimitsSchema>;

export const ImportBatchListWireSchema = ImportBatchListResponseSchema.extend({
  items: z.array(ImportBatchItemSchema),
  /** 이 사용자가 가져올 수 있는 자료 종류. 구버전 서버는 보내지 않으며 그때는 고객과 매물뿐이다. */
  targetTypes: z.array(z.string()).nullish().catch(null),
  /** 여러 파일을 한 묶음으로 가져올 수 있는 서버만 true를 보낸다. 원본 대조도 이 서버에만 있다. */
  sessions: z.boolean().nullish(),
  // 한도를 읽을 수 없으면 큰 파일을 받지 않는 서버로 본다. 이력까지 못 보게 하지 않는다.
  largeUpload: LargeUploadLimitsSchema.nullish().catch(null),
});
export type ImportBatchList = z.infer<typeof ImportBatchListWireSchema>;

const DealAmountsSchema = z.object({
  salePrice: z.number(),
  depositAmount: z.number(),
  monthlyRentAmount: z.number(),
});
export type DealAmounts = z.infer<typeof DealAmountsSchema>;

/** 저장에 성공한 줄을 원본 파일에서 다시 읽은 건수·합계와 처음 저장한 값의 비교. */
export const ImportReconciliationSchema = z.object({
  executed: z.boolean(),
  matched: z.boolean(),
  savedRecords: z.number(),
  rows: z.object({ failed: z.number() }).nullish(),
  contracts: z
    .array(
      z.object({
        dealType: z.string(),
        sourceRows: z.number(),
        savedContracts: z.number(),
        endedContracts: z.number(),
        sellerLinked: z.number(),
        buyerLinked: z.number(),
        source: DealAmountsSchema,
        saved: DealAmountsSchema,
      }),
    )
    .nullish(),
  offers: z
    .array(
      z.object({
        dealType: z.string(),
        sourceRows: z.number(),
        savedOffers: z.number(),
        source: DealAmountsSchema,
        saved: DealAmountsSchema,
      }),
    )
    .nullish(),
  managers: z.object({ sourceRows: z.number(), savedRows: z.number() }).nullish(),
});
export type ImportReconciliation = z.infer<typeof ImportReconciliationSchema>;

/** 서버가 원본 열을 어떻게 다루는지(연결됨·추가 정보로 보존·제외). 구버전 서버는 보내지 않는다. */
export const ColumnDispositionSchema = z.enum(["MAPPED", "EXTRA_INFO", "EXCLUDED"]);

/** 제외 사유 코드. 매핑 요청의 targetField를 "EXCLUDED:사유코드"로 보낸다. */
export const EXCLUDE_REASON_CODES = ["EMPTY", "DUPLICATE", "NOT_NEEDED", "SENSITIVE"] as const;
export type ExcludeReasonCode = (typeof EXCLUDE_REASON_CODES)[number];

/**
 * 매핑 제안 응답. 추천 점수(confidence)는 AI 정확도나 이전 성공 확률이 아니라 열 이름이 사이로 항목과
 * 규칙상 얼마나 비슷한지를 나타내는 값이다. 새 서버가 주는 항목은 모두 선택값이라 구버전 서버 응답도 읽힌다.
 */
export const MappingSuggestionWireSchema = ImportMappingSuggestionResponseSchema.extend({
  sourceColumns: z.array(
    ImportMappingSuggestionResponseSchema.shape.sourceColumns.element.extend({
      disposition: ColumnDispositionSchema.nullish(),
      excludedReason: z.string().nullish(),
    }),
  ),
  suggestedMappings: z.array(
    ImportMappingSuggestionResponseSchema.shape.suggestedMappings.element.extend({
      reason: z.string().nullish(),
      needsConfirmation: z.boolean().nullish(),
    }),
  ),
  /** 서버가 지원하는 기능. 이 값이 없으면 구버전 서버로 본다. */
  capabilities: z
    .object({
      extraInfo: z.boolean().nullish(),
      excludeReasons: z.array(z.string()).nullish(),
      multiColumnTargets: z.union([z.boolean(), z.array(z.string())]).nullish(),
      memoMaxLength: z.number().nullish(),
    })
    .nullish(),
});
export type MappingSuggestionWire = z.infer<typeof MappingSuggestionWireSchema>;

/**
 * 매핑 확정 요청. 보존은 targetField="EXTRA_INFO", 제외는 "EXCLUDED:사유코드"로 mappings에 담는다.
 * 구버전 서버에는 이 값들을 보내지 않는다.
 */
export type MappingConfirmWire = ImportMappingConfirmRequest;

/** 원본 열별 보존 현황. 서버가 알려 주는 항목만 보이고, 없으면 화면에 그리지 않는다. */
export const PreservationSchema = z.object({
  columns: z
    .array(
      z.object({
        sourceColumn: z.string(),
        disposition: z.string().nullish(),
        targetField: z.string().nullish(),
        nonEmptyRows: z.number().nullish(),
        preservedRows: z.number().nullish(),
        notPreservedRows: z.number().nullish(),
        excludedReason: z.string().nullish(),
      }),
    )
    .nullish(),
});
export type Preservation = z.infer<typeof PreservationSchema>;

/** GET /api/import-batches/{id}/preservation (대표만). completeness가 COMPLETE일 때만 전체 이전 완료라고 말한다. */
export const PreservationResponseSchema = PreservationSchema.extend({
  completeness: z.string().nullish(),
  /** 실행 결과의 줄 수. 중복으로 건너뛴 줄 수(skippedRows)를 완료 문구에 쓴다. 구버전 서버는 보내지 않는다. */
  skippedRows: z.number().nullish(),
});
export type PreservationResponse = z.infer<typeof PreservationResponseSchema>;

const PreviewRowSchema = z.object({
  sourceRowNumber: z.number(),
  sourceValues: z.record(z.string(), z.string().nullable()),
  normalizedValues: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  unitConversions: z
    .array(
      z.object({
        field: z.string(),
        sourceValue: z.string(),
        targetValue: z.union([z.string(), z.number()]),
        ruleCode: z.string(),
      }),
    )
    .nullish(),
  relationMatches: z
    .array(
      z.object({
        sourceField: z.string(),
        targetType: z.string(),
        targetId: z.number().nullable(),
        confidence: z.number(),
      }),
    )
    .nullish(),
  warnings: z
    .array(
      z.object({
        code: z.string(),
        field: z.string().nullable(),
        message: z.string(),
        severity: z.string(),
        /** 서버가 제안하는 고친 값. 스스로 저장하지 않으며, 제안할 수 없으면 null이다. */
        suggestedValue: z.string().nullish(),
      }),
    )
    .nullish(),
  duplicateJudgement: z.string().default("NEW"),
  matchedTargetId: z.number().nullish(),
});

const PreviewSummaryWireSchema = ImportPreviewResponseSchema.shape.summary.extend({
  recoveryManagerRequired: z.boolean().nullish(),
  newCount: z.number().optional(),
  alreadyImportedCount: z.number().optional(),
  duplicateInFileCount: z.number().optional(),
  duplicateExistingCount: z.number().optional(),
});

export const PreviewWireSchema = ImportPreviewResponseSchema.extend({
  rows: z.array(PreviewRowSchema),
  summary: PreviewSummaryWireSchema,
  preservation: PreservationSchema.nullish(),
  completeness: z.string().nullish(),
  duplicateWarnings: z
    .array(
      z.object({
        sourceRowNumber: z.number(),
        sourceSystem: z.string(),
        sourceType: z.string(),
        sourceId: z.string().nullish(),
        existingTargetId: z.number(),
        reason: z.string().optional(),
        existingArchived: z.boolean().optional(),
      }),
    )
    .nullish(),
});
export type ImportPreview = z.infer<typeof PreviewWireSchema>;
export type PreviewRow = ImportPreview["rows"][number];

const SkippedByReasonWireSchema = z.object({
  alreadyImported: z.number(),
  duplicateInFile: z.number(),
  duplicateExisting: z.number(),
});

export const BatchDetailWireSchema = ImportBatchDetailResponseSchema.extend({
  preservation: PreservationSchema.nullish(),
  /** 미처리 업무정보가 있으면 COMPLETE가 아니다. 구버전 서버는 보내지 않는다. */
  completeness: z.string().nullish(),
  /** 실패했거나 처리하지 못한 줄을 다시 처리할 수 있는지. 이 값을 보내는 서버는 실행 멈추기도 받는다. */
  retryable: z.boolean().nullish(),
  /** 들어 있는 묶음. 묶음에 없으면 null이고, 이 값을 보내지 않는 서버도 있다. */
  sessionId: z.number().int().positive().nullish(),
  counts: z
    .object({
      total: z.number(),
      succeeded: z.number(),
      failed: z.number(),
      skippedDuplicate: z.number().default(0),
      skippedByReason: SkippedByReasonWireSchema.nullish(),
      unprocessed: z.number(),
    })
    .nullish(),
  cancelSummary: z
    .object({
      cancelledCount: z.number(),
      notCancelled: z.array(
        z.object({ entityType: z.string(), entityId: z.number(), reason: z.string() }),
      ),
    })
    .nullish(),
});
export type ImportBatchDetail = z.infer<typeof BatchDetailWireSchema>;

export const SupportDetailWireSchema = ImportSupportRequestDetailResponseSchema.extend({
  executionResult: z
    .object({
      succeeded: z.number(),
      failed: z.number(),
      skippedDuplicate: z.number().default(0),
      unprocessed: z.number(),
    })
    .nullish(),
});
export type ImportSupportDetail = z.infer<typeof SupportDetailWireSchema>;

const RowIssueSchema = z.object({
  code: z.string(),
  field: z.string().nullish(),
  fieldLabel: z.string().nullish(),
  message: z.string(),
  fix: z.string(),
  correctable: z.boolean(),
});

const RowFieldSchema = z.object({
  field: z.string(),
  label: z.string(),
  value: z.string().nullish(),
  corrected: z.boolean(),
  /** 서버가 제안하는 고친 값. 사용자가 확인해 저장해야 반영된다. */
  suggestedValue: z.string().nullish(),
});

export const ImportRowSchema = z.object({
  rowNumber: z.number(),
  outcome: z.enum(["SUCCEEDED", "FAILED", "SKIPPED"]),
  label: z.string().nullish(),
  sourceId: z.string().nullish(),
  issues: z.array(RowIssueSchema),
  skipReason: z.string().nullish(),
  targetId: z.number().nullish(),
  fields: z.array(RowFieldSchema),
  readyToRetry: z.boolean(),
});
export type ImportRow = z.infer<typeof ImportRowSchema>;
export type ImportRowIssue = z.infer<typeof RowIssueSchema>;

export const ContractEndDatesSchema = z.object({ applied: z.number(), skipped: z.number() });

export const ImportRowResultsSchema = z.object({
  rows: z.array(ImportRowSchema),
  summary: z.object({ succeeded: z.number(), failed: z.number(), skipped: z.number() }),
  page: z.number(),
  size: z.number(),
  totalElements: z.number(),
});
export type ImportRowResults = z.infer<typeof ImportRowResultsSchema>;
