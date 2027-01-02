import { z } from "zod";

export const API_ERROR_CODES = {
  invalidRequest: "INVALID_REQUEST",
  unauthenticated: "UNAUTHENTICATED",
  invalidCredentials: "INVALID_CREDENTIALS",
  stepUpRequired: "STEP_UP_REQUIRED",
  forbidden: "FORBIDDEN",
  reconsentRequired: "RECONSENT_REQUIRED",
  officeWriteRestricted: "OFFICE_WRITE_RESTRICTED",
  subprocessingConsentRequired: "SUBPROCESSING_CONSENT_REQUIRED",
  resourceNotFound: "RESOURCE_NOT_FOUND",
  versionConflict: "VERSION_CONFLICT",
  termsVersionChanged: "TERMS_VERSION_CHANGED",
  rateLimited: "RATE_LIMITED",
  loginLocked: "LOGIN_LOCKED",
  visitRequestQuotaExceeded: "VISIT_REQUEST_QUOTA_EXCEEDED",
  unknown: "UNKNOWN_ERROR",
} as const;

export const FieldErrorSchema = z.object({
  field: z.string(),
  code: z.string().optional(),
  message: z.string(),
});
export type FieldError = z.infer<typeof FieldErrorSchema>;

export const QuotaScopeSchema = z.enum(["MEMBERSHIP", "APPROVAL"]);

/** 합치기에 동의하면 닫히는 계정. 이름을 받지 못한 계정이면 가입일만 온다. */
export const MergeAccountSchema = z.object({
  maskedName: z.string().nullish(),
  joinedOn: z.iso.date(),
});
export type MergeAccount = z.infer<typeof MergeAccountSchema>;

/** 모든 오류 응답의 공통 본문과 상태별로 덧붙는 선택 필드. */
export const ApiErrorBodySchema = z.object({
  code: z.string(),
  message: z.string(),
  traceId: z.string().optional(),
  actionUrl: z.string().nullable().optional(),
  fieldErrors: z.array(FieldErrorSchema).optional(),
  retryAfterSeconds: z.number().optional(),
  /** 서버가 다시 보내면 풀릴 수 있다고 알려 준 경우 true, 같은 요청은 소용없다고 알려 준 경우 false. 필드가 없으면 알 수 없다. */
  retryable: z.boolean().optional().catch(undefined),
  /** 429에서만: 제한이 걸린 사유(예: COUNT_JOB_BUSY). 알 수 없는 값이 와도 본문 전체가 거절되지 않도록 문자열로만 받는다. */
  reason: z.string().optional().catch(undefined),
  quotaScope: QuotaScopeSchema.optional(),
  limit: z.number().optional(),
  current: z.number().nullable().optional(),
  remainingAttempts: z.number().optional(),
  failedAttempts: z.number().optional(),
  maxAttempts: z.number().optional(),
  lockMinutes: z.number().optional(),
  currentVersion: z.number().optional(),
  changedItems: z.array(z.record(z.string(), z.unknown())).optional(),
  /** 여러 파일 묶음의 409에서만: 확인한 뒤 바뀌었거나 실행할 수 없는 파일. 읽을 수 없는 값이면 없는 것으로 본다. */
  changedFiles: z.array(z.record(z.string(), z.unknown())).optional().catch(undefined),
  /** 409 IMPORT_UPLOAD_ALREADY_EXISTS에서만: 같은 내용을 앞서 올린 큰 파일의 번호. */
  existingUploadId: z.number().int().positive().optional().catch(undefined),
  violatedRules: z.array(z.string()).optional(),
  candidatePropertyIds: z.array(z.number()).optional(),
  /** 409 SCHEDULE_CONFLICT에서만: 직접 기록하려는 방문과 겹치는 확정 방문. 화면이 모양을 다시 확인한다. */
  overlaps: z.array(z.record(z.string(), z.unknown())).optional().catch(undefined),
  affectedItems: z.array(z.record(z.string(), z.unknown())).optional(),
  missingItems: z.array(z.string()).optional(),
  /** 403 SUBPROCESSING_CONSENT_REQUIRED에서만: 막힌 업무 종류(CUSTOMER_DATA_SAVE, NEW_VISIT_LINK)와 제한 중에도 쓸 수 있는 업무 코드. */
  restrictedKind: z.string().optional(),
  allowedTasks: z.array(z.string()).optional(),
  /** 로그인 방식 연결의 409에서만: 닫을 계정과 카카오 합치기에 한 번만 쓰는 토큰. 토큰은 화면 메모리 밖에 두지 않는다. */
  mergeTicket: z.string().optional().catch(undefined),
  mergeTicketExpiresAt: z.iso.datetime({ offset: true }).optional().catch(undefined),
  mergeAccount: MergeAccountSchema.optional().catch(undefined),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;
