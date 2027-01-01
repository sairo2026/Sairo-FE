import { http, HttpResponse } from "msw";
import type { RequestHandler } from "msw";
import { LEGAL_IDENTITIES } from "@/lib/api/contracts/member-legal-identity.schema";
import { errorResponse, mockErrors } from "../error-responses";
import { getMockOfficeState, setMockOfficeState } from "./office";

/** 서버(MembershipAdminService.recordLegalIdentity)와 같은 순서로 검사한다. */
export const legalIdentityHandlers: RequestHandler[] = [
  http.put(
    "/api/offices/:officeId/memberships/:membershipId/legal-identity",
    async ({ params, request }) => {
      const { detail } = getMockOfficeState();
      const body = (await request.json()) as { legalIdentity?: string; ownerConfirmed?: boolean };
      const identity = LEGAL_IDENTITIES.find((item) => item === body.legalIdentity);
      if (
        String(detail.officeId) !== params.officeId ||
        String(detail.membershipId) !== params.membershipId
      ) {
        return mockErrors.notFound();
      }
      if (!identity || body.ownerConfirmed !== true) {
        return mockErrors.validation([
          { field: "ownerConfirmed", code: "REQUIRED", message: "대표 확인이 필요합니다." },
        ]);
      }
      if (request.headers.get("If-Match") !== String(detail.version)) {
        return mockErrors.versionConflict(detail.version);
      }
      if (detail.status !== "APPROVED") {
        return errorResponse(409, "INVALID_TRANSITION", "지금 상태에서는 할 수 없는 처리입니다.");
      }
      if (
        (identity === "ASSISTANT" && detail.role !== "DEPUTY") ||
        (identity === "NOT_ASSISTANT" && detail.role !== "AGENT")
      ) {
        return errorResponse(
          409,
          "LEGAL_IDENTITY_ROLE_MISMATCH",
          "법적 신분과 계정 역할이 맞지 않습니다.",
        );
      }
      const next = {
        ...detail,
        legalIdentity: identity,
        legalIdentityConfirmedAt: "2026-11-10T09:00:00+09:00",
        legalIdentityNeedsConfirmation: identity === "UNCONFIRMED",
        version: detail.version + 1,
      };
      setMockOfficeState({ detail: next });
      return HttpResponse.json({
        membershipId: next.membershipId,
        officeId: next.officeId,
        role: next.role,
        roleGroup: "STAFF",
        legalIdentity: next.legalIdentity,
        legalIdentityConfirmedAt: next.legalIdentityConfirmedAt,
        legalIdentityNeedsConfirmation: next.legalIdentityNeedsConfirmation,
        updatedAt: next.updatedAt,
        version: next.version,
      });
    },
  ),
];
