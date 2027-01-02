import { z } from "zod";
import { MembershipDetailResponseSchema } from "./office.schema";

/** 대표가 확인해 기록하는 구성원의 법적 신분. 서비스가 자격을 인증한 값이 아니다. */
export const LEGAL_IDENTITIES = ["ASSISTANT", "NOT_ASSISTANT", "UNCONFIRMED"] as const;
export type LegalIdentity = (typeof LEGAL_IDENTITIES)[number];

/** 이전 서버는 세 값을 보내지 않는다. needsConfirmation이 없으면 기록 기능이 없는 서버로 본다. */
export const MembershipDetailWithIdentitySchema = MembershipDetailResponseSchema.extend({
  legalIdentity: z.enum(LEGAL_IDENTITIES).nullish().catch(null),
  legalIdentityConfirmedAt: z.iso.datetime({ offset: true }).nullish(),
  legalIdentityNeedsConfirmation: z.boolean().optional(),
});
export type MembershipDetailWithIdentity = z.infer<typeof MembershipDetailWithIdentitySchema>;

export const LegalIdentityRecordResponseSchema = z.object({
  membershipId: z.number(),
  legalIdentity: z.string(),
  legalIdentityNeedsConfirmation: z.boolean(),
  version: z.number(),
});
