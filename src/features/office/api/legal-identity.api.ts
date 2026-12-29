import { LegalIdentityRecordResponseSchema } from "@/lib/api/contracts/member-legal-identity.schema";
import type { LegalIdentity } from "@/lib/api/contracts/member-legal-identity.schema";
import { apiFetch } from "@/shared/api/client";

/** 대표가 확인한 구성원의 법적 신분을 기록한다. 계정 역할과 이용 권한은 바뀌지 않는다. */
export function recordLegalIdentity(input: {
  officeId: number;
  membershipId: number;
  version: number;
  legalIdentity: LegalIdentity;
}) {
  return apiFetch(
    `/api/offices/${input.officeId}/memberships/${input.membershipId}/legal-identity`,
    {
      method: "PUT",
      headers: { "If-Match": String(input.version) },
      body: { legalIdentity: input.legalIdentity, ownerConfirmed: true },
      schema: LegalIdentityRecordResponseSchema,
    },
  );
}
