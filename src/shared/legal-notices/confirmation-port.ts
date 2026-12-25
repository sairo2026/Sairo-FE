import { z } from "zod";
import { apiFetch, withQuery } from "@/shared/api/client";
import { LEGAL_NOTICE_PATH } from "./notices";
import type { LegalNoticeCatalogItem } from "./catalog";

/**
 * 서버에 법적 고지 확인을 기록하는 연동 지점.
 *
 * - ①~⑤는 각 요청 본문의 `legalNoticeConfirmation`으로만 기록된다(별도 호출 없음). 값은 카탈로그가 준
 *   항목 코드·버전·내용 해시를 그대로 돌려보낸 것이다.
 * - ⑥ 기존 이용자 변경 고지만 단독 POST /api/legal-notices/confirmations로 기록한다.
 * - 확인 시각은 서버가 찍으므로 클라이언트에서 만들지 않는다.
 */
export type LegalNoticeConfirmationInput = {
  itemCode: string;
  version: string;
  contentHash: string;
};

/** 카탈로그 항목에서 확인 기록 값만 그대로 옮긴다. 해시는 계산하지 않는다. */
export function toConfirmationInput(item: LegalNoticeCatalogItem): LegalNoticeConfirmationInput {
  return { itemCode: item.itemCode, version: item.version, contentHash: item.contentHash };
}

/** 요청 본문에 확인 기록을 덧붙인다. 값이 없으면(SHOW_ONLY) 필드 자체를 보내지 않는다. */
export function withLegalNotice<T extends object>(
  body: T,
  confirmation: LegalNoticeConfirmationInput | undefined,
): T & { legalNoticeConfirmation?: LegalNoticeConfirmationInput } {
  return confirmation ? { ...body, legalNoticeConfirmation: confirmation } : body;
}

const ConfirmationResponseSchema = z.object({
  routeCode: z.string(),
  itemCode: z.string(),
  version: z.string(),
  contentHash: z.string(),
  officeId: z.number().nullable().optional(),
  confirmationKind: z.string(),
  confirmedAt: z.string(),
  alreadyConfirmed: z.boolean(),
});
export type LegalNoticeConfirmationResult = z.infer<typeof ConfirmationResponseSchema>;

/** ⑥ 기존 이용자 변경 고지 단독 확인. 이미 확인한 현행 버전이면 200과 alreadyConfirmed=true다. */
export function confirmExistingUserNotice(input: LegalNoticeConfirmationInput) {
  return apiFetch("/api/legal-notices/confirmations", {
    method: "POST",
    body: { routeCode: LEGAL_NOTICE_PATH.EXISTING_USER_NOTICE, ...input },
    schema: ConfirmationResponseSchema,
  });
}

const StatusSchema = z.object({
  legalNoticePending: z.boolean(),
  routes: z
    .array(
      z.object({
        routeCode: z.string(),
        itemCode: z.string(),
        currentVersion: z.string(),
        confirmedCurrent: z.boolean(),
        confirmedVersion: z.string().nullable().optional(),
        reconfirmationRequired: z.boolean(),
      }),
    )
    .default([]),
});
export type LegalNoticeStatus = z.infer<typeof StatusSchema>;

export function fetchLegalNoticeStatus(officeId?: number, signal?: AbortSignal) {
  return apiFetch(
    withQuery("/api/legal-notices/status", officeId === undefined ? {} : { officeId }),
    { signal, schema: StatusSchema, skipAuthEvents: true },
  );
}
