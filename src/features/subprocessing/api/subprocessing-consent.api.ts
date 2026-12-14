import { z } from "zod";
import { apiFetch } from "@/shared/api/client";

const BASE_PATH = "/api/offices/current/subprocessing-consent";

export const PURPOSE_STATES = [
  "NOT_CONSENTED",
  "CONSENTED",
  "WITHDRAWN",
  "RECONSENT_REQUIRED",
] as const;
export type PurposeStateName = (typeof PURPOSE_STATES)[number];

const PurposeSchema = z.object({
  purposeCode: z.string(),
  /** REQUIRED(필수) 또는 OPTIONAL(선택). */
  requirement: z.string(),
  /** 체크 항목 문구. 서버가 준 문구만 그대로 표시한다. */
  label: z.string(),
  /** 서버가 새 상태를 추가해도 화면이 깨지지 않도록 문자열로 받는다. */
  state: z.string(),
  /** 지금 이 동의로 기능을 쓸 수 있는지. 선택 항목은 필수도 유효해야 true다. */
  effective: z.boolean(),
  consentedNoticeVersion: z.string().nullish(),
  consentedProviderListVersion: z.string().nullish(),
  recordedAt: z.string().nullish(),
  /** 대표에게만 내려온다. */
  recordedByName: z.string().nullish(),
});

const CurrentDocumentsSchema = z.object({
  noticeVersion: z.string(),
  noticeBody: z.string(),
  noticeEffectiveAt: z.string().nullish(),
  providerListVersion: z.string(),
  providerListBody: z.string(),
  providerListEffectiveAt: z.string().nullish(),
});

export const SubprocessingStatusSchema = z.object({
  /** false면 동의 화면을 어디에도 보이지 않는다. */
  enabled: z.boolean(),
  /** 동의를 받을 수 있는 상태. false면 동의 버튼을 비활성으로 둔다. */
  open: z.boolean(),
  customerEmailGateEnforced: z.boolean().default(false),
  /** 이행 기간 종료일(yyyy-MM-dd, 서울 기준). */
  graceEndsOn: z.string().nullish(),
  graceActive: z.boolean().default(false),
  /** 종료 이후 방침 설정값. 서버는 값만 내려 주며 업무를 막는다는 뜻이 아니다. */
  postGracePolicy: z.string().nullish(),
  /** 지금 이 사무소의 새 개인정보 저장·새 방문 링크 발송이 재위탁 동의 부족으로 막혀 있는지. 서버 값만 믿는다. */
  restricted: z.boolean().default(false),
  allowedTasks: z.array(z.string()).nullish(),
  /** 신규 승인 사무소에 제한을 적용하는 시행일(yyyy-MM-dd, 서울 기준). */
  effectiveOn: z.string().nullish(),
  canManage: z.boolean(),
  current: CurrentDocumentsSchema.nullish(),
  copy: z.object({ version: z.string(), status: z.string() }),
  purposes: z.array(PurposeSchema),
});
export type SubprocessingStatus = z.infer<typeof SubprocessingStatusSchema>;
export type SubprocessingPurpose = SubprocessingStatus["purposes"][number];

const ChangeSchema = z.object({
  changed: z.boolean(),
  status: SubprocessingStatusSchema,
});
export type SubprocessingChange = z.infer<typeof ChangeSchema>;

const EventSchema = z.object({
  id: z.number(),
  purposeCode: z.string(),
  requirementType: z.string(),
  /** CONSENT 또는 WITHDRAWAL. */
  eventType: z.string(),
  noticeVersion: z.string(),
  providerListVersion: z.string(),
  copyVersion: z.string(),
  recordedByName: z.string().nullish(),
  recordedAt: z.string(),
});
export type SubprocessingEvent = z.infer<typeof EventSchema>;

const EventsSchema = z.object({ items: z.array(EventSchema) });

export type ConsentRequest = {
  noticeVersion: string;
  providerListVersion: string;
  copyVersion: string;
  purposeCodes: string[];
};

export function fetchSubprocessingStatus() {
  return apiFetch(BASE_PATH, { schema: SubprocessingStatusSchema, cache: "no-store" });
}

const UploadSubprocessingStatusSchema = SubprocessingStatusSchema.pick({
  enabled: true,
  open: true,
  canManage: true,
}).extend({ restricted: z.boolean() });

export function fetchUploadSubprocessingStatus(signal?: AbortSignal) {
  return apiFetch(BASE_PATH, {
    schema: UploadSubprocessingStatusSchema,
    cache: "no-store",
    timeoutMs: 5000,
    retry: false,
    signal,
  });
}

export function recordSubprocessingConsent(request: ConsentRequest) {
  return apiFetch(BASE_PATH, { method: "POST", body: request, schema: ChangeSchema });
}

export function withdrawSubprocessingConsent(purposeCodes: string[]) {
  return apiFetch(`${BASE_PATH}/withdrawals`, {
    method: "POST",
    body: { purposeCodes },
    schema: ChangeSchema,
  });
}

export function fetchSubprocessingEvents() {
  return apiFetch(`${BASE_PATH}/events`, { schema: EventsSchema, cache: "no-store" });
}
