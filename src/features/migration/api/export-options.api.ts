import { z } from "zod";
import {
  ExportListResponseSchema,
  ExportResultResponseSchema,
  ExportCreateResponseSchema,
} from "@/lib/api/contracts/migration.schema";
import type { ExportCreateRequest } from "@/lib/api/contracts/migration.schema";
import { ApiError, apiFetch } from "@/shared/api/client";

/** 기간·취소·다시 만들기를 제공하는 서버만 보내는 항목. 이전 서버의 응답에는 없다. */
const optionFields = {
  tables: z.array(z.string()).nullable().optional(),
  from: z.string().nullable().optional(),
  to: z.string().nullable().optional(),
  cancellable: z.boolean().optional(),
  retryable: z.boolean().optional(),
  scheduled: z.boolean().optional(),
};

export const ExportListWireSchema = ExportListResponseSchema.extend({
  items: z.array(
    ExportListResponseSchema.shape.items.element.extend({
      ...optionFields,
      failureReason: z.string().nullable().optional(),
    }),
  ),
});
export type ExportListWire = z.infer<typeof ExportListWireSchema>;

export const ExportDetailWireSchema = ExportResultResponseSchema.extend(optionFields);
export type ExportDetailWire = z.infer<typeof ExportDetailWireSchema>;

export type ExportCreateWire = ExportCreateRequest & { from?: string; to?: string };

const ExportSummarySchema = z.object({
  lastCompletedAt: z.iso.datetime({ offset: true }).nullable(),
  inProgress: z.number(),
});
export type ExportSummary = z.infer<typeof ExportSummarySchema>;

const ExportEventsSchema = z.object({
  items: z.array(
    z.object({
      action: z.string(),
      actorMembershipId: z.number().nullable().optional(),
      occurredAt: z.iso.datetime({ offset: true }),
    }),
  ),
});

/**
 * 내보내기 요약. 서버가 기능 이름을 알려 주지 않으므로 이 조회의 답으로 제공 여부를 안다.
 * 이전 서버는 summary를 내보내기 번호로 읽어 404가 아니라 400으로 답하므로 둘 다 '기능 없음'(null)이다.
 */
export async function fetchExportSummary(signal?: AbortSignal): Promise<ExportSummary | null> {
  try {
    return await apiFetch("/api/exports/summary", {
      schema: ExportSummarySchema,
      signal,
      retry: false,
      skipAuthEvents: true,
      skipStepUp: true,
    });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 400 || error.status === 404)) return null;
    throw error;
  }
}

export function cancelExport(exportId: number) {
  return apiFetch(`/api/exports/${exportId}/cancel`, {
    method: "POST",
    schema: ExportDetailWireSchema,
  });
}

/** 같은 건을 여러 번 눌러도 서버가 새 내보내기 하나만 만들고 같은 번호를 돌려준다. */
export function retryExport(exportId: number) {
  return apiFetch(`/api/exports/${exportId}/retry`, {
    method: "POST",
    schema: ExportCreateResponseSchema,
  });
}

export function fetchExportEvents(exportId: number) {
  return apiFetch(`/api/exports/${exportId}/events`, { schema: ExportEventsSchema });
}

const ExportScheduleSchema = z.object({
  saved: z.boolean(),
  enabled: z.boolean(),
  frequency: z.string().nullable(),
  tables: z.array(z.string()),
  nextRunAt: z.iso.datetime({ offset: true }).nullable(),
  scheduledByMembershipId: z.number().nullable(),
  stoppedReason: z.string().nullable(),
  version: z.number(),
  lastRun: z
    .object({
      exportId: z.number(),
      status: z.string(),
      tables: z.array(z.string()),
      scheduledFor: z.iso.datetime({ offset: true }),
      completedAt: z.iso.datetime({ offset: true }).nullable(),
      fileExpiresAt: z.iso.datetime({ offset: true }),
      failureReason: z.string().nullable(),
      downloadable: z.boolean(),
      retryable: z.boolean(),
    })
    .nullable(),
});
export type ExportSchedule = z.infer<typeof ExportScheduleSchema>;
export type ExportScheduleRun = NonNullable<ExportSchedule["lastRun"]>;
export type ExportScheduleInput = { enabled: boolean; frequency: string; tables: string[] };

/** 기능이 꺼진 서버는 404, 기능이 없는 이전 서버는 400으로 답한다. 둘 다 null로 본다. */
export async function fetchExportSchedule(signal?: AbortSignal): Promise<ExportSchedule | null> {
  try {
    return await apiFetch("/api/exports/schedule", {
      schema: ExportScheduleSchema,
      signal,
      retry: false,
      skipAuthEvents: true,
      skipStepUp: true,
    });
  } catch (error) {
    if (error instanceof ApiError && (error.status === 400 || error.status === 404)) return null;
    throw error;
  }
}

/** 처음 저장할 때(version이 null)만 If-Match 없이 보낸다. */
export function saveExportSchedule(input: ExportScheduleInput, version: number | null) {
  return apiFetch("/api/exports/schedule", {
    method: "PUT",
    body: input,
    headers: version === null ? undefined : { "If-Match": String(version) },
    schema: ExportScheduleSchema,
  });
}
