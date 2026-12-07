import { z } from "zod";

/** 방문 연락 기록의 종류. 예약 없이 찾아온 방문, 긴급 방문, 전화로 새로 합의한 방문이다. */
export const CONTACT_RECORD_KINDS = ["EMERGENCY", "WALK_IN", "PHONE_AGREED"] as const;
/** 연락한 상대. */
export const CONTACT_PARTIES = ["APPROVER", "CUSTOMER", "BOTH"] as const;
/** 연락 방법. 승인자 동의를 받은 방법에도 같은 값을 쓴다. */
export const CONTACT_METHODS = ["PHONE", "IN_PERSON", "MESSAGE"] as const;

export const ContactRecordKindSchema = z.enum(CONTACT_RECORD_KINDS);
export const ContactPartySchema = z.enum(CONTACT_PARTIES);
export const ContactMethodSchema = z.enum(CONTACT_METHODS);

export type ContactRecordKind = z.infer<typeof ContactRecordKindSchema>;
export type ContactParty = z.infer<typeof ContactPartySchema>;
export type ContactMethod = z.infer<typeof ContactMethodSchema>;

export const CONTACT_MEMO_MAX_LENGTH = 300;

/** outsideApprovedTime은 사용자가 정한 값이며 항상 보낸다. true이면 동의 방법과 일시가 함께 필요하다. */
export const VisitContactRecordCreateRequestSchema = z.object({
  recordKind: ContactRecordKindSchema,
  contactParty: ContactPartySchema,
  contactMethod: ContactMethodSchema,
  visitStartsAt: z.iso.datetime({ offset: true }),
  outsideApprovedTime: z.boolean(),
  approverConsentMethod: ContactMethodSchema.optional(),
  approverConsentedAt: z.iso.datetime({ offset: true }).optional(),
  propertyId: z.number().int().optional(),
  memo: z.string().max(CONTACT_MEMO_MAX_LENGTH).optional(),
});
export type VisitContactRecordCreateRequest = z.infer<typeof VisitContactRecordCreateRequestSchema>;

/**
 * 응답의 종류·대상·방법은 문자열로 받아 서버가 값을 늘려도 목록 전체가 깨지지 않게 한다.
 * 기록자 이름은 없을 수 있어 optional/null로 받는다.
 */
export const VisitContactRecordSchema = z.object({
  id: z.number(),
  coordinationId: z.number(),
  propertyId: z.number().nullish(),
  recordKind: z.string(),
  contactParty: z.string(),
  contactMethod: z.string(),
  visitStartsAt: z.iso.datetime({ offset: true }),
  outsideApprovedTime: z.boolean().nullish(),
  approverConsentMethod: z.string().nullish(),
  approverConsentedAt: z.iso.datetime({ offset: true }).nullish(),
  memo: z.string().nullish(),
  recordedByMembershipId: z.number().nullish(),
  /** 구성원 이름을 찾지 못하면 null이다. */
  recordedByName: z.string().nullish(),
  recordedAt: z.iso.datetime({ offset: true }),
});
export type VisitContactRecord = z.infer<typeof VisitContactRecordSchema>;

export const VisitContactRecordListResponseSchema = z.object({
  items: z.array(VisitContactRecordSchema),
});
export type VisitContactRecordListResponse = z.infer<typeof VisitContactRecordListResponseSchema>;
