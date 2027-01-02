import { z } from "zod";
import { apiFetch } from "@/shared/api/client";

const BASE_PATH = "/api/offices/current/subprocessing-consent";
// 이전 서버는 view를 무시하므로 두 경우 모두 화면에서 사용하는 필드만 해석한다.
const DISPLAY_PATH = `${BASE_PATH}?view=display`;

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

/**
 * 화면이 쓰는 값만 읽는다. 서버가 함께 주는 해시·이행 기간·방침 설정값은 여기에 두지 않아 화면 메모리에 남지 않고,
 * 서버가 그 값을 없애도 화면은 그대로 동작한다.
 */
export const SubprocessingStatusSchema = z.object({
  /** false면 동의 화면을 어디에도 보이지 않는다. */
  enabled: z.boolean(),
  /** 동의를 받을 수 있는 상태. false면 동의 버튼을 비활성으로 둔다. */
  open: z.boolean(),
  customerEmailGateEnforced: z.boolean().default(false),
  /** 지금 이 사무소의 새 개인정보 저장·새 방문 링크 발송이 재위탁 동의 부족으로 막혀 있는지. 서버 값만 믿고, 없으면 모르는 것으로 둔다. */
  restricted: z.boolean().nullish(),
  allowedTasks: z.array(z.string()).nullish(),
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

/** 이력 번호·기록자 내부 번호·목적 코드는 화면에 쓰지 않으므로 읽지 않는다. */
const EventSchema = z.object({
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
  return apiFetch(DISPLAY_PATH, { schema: SubprocessingStatusSchema, cache: "no-store" });
}

const UploadSubprocessingStatusSchema = SubprocessingStatusSchema.pick({
  enabled: true,
  open: true,
  canManage: true,
}).extend({ restricted: z.boolean() });

export function fetchUploadSubprocessingStatus(signal?: AbortSignal) {
  return apiFetch(`${BASE_PATH}?view=access`, {
    schema: UploadSubprocessingStatusSchema,
    cache: "no-store",
    timeoutMs: 5000,
    retry: false,
    signal,
  });
}

export function recordSubprocessingConsent(request: ConsentRequest) {
  return apiFetch(DISPLAY_PATH, { method: "POST", body: request, schema: ChangeSchema });
}

export function withdrawSubprocessingConsent(purposeCodes: string[]) {
  return apiFetch(`${BASE_PATH}/withdrawals?view=display`, {
    method: "POST",
    body: { purposeCodes },
    schema: ChangeSchema,
  });
}

export function fetchSubprocessingEvents() {
  return apiFetch(`${BASE_PATH}/events?view=display`, { schema: EventsSchema, cache: "no-store" });
}
