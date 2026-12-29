import { describe, expect, it } from "vitest";
import { ContractRevisionResponseSchema } from "./contract.schema";
import {
  ApproverConditionResponseSchema,
  ApproverProfileResponseSchema,
  ApproverSelectionResponseSchema,
  ApproverSessionResponseSchema,
  ApproverVisitRequestCompareResponseSchema,
  AssistantNoticeConfirmResponseSchema,
  AssistantNoticeResponseSchema,
  GuestConsentPurposeStateSchema,
  VisitAccessRevocationResponseSchema,
} from "./visit.schema";

/** 화면이 쓰지 않는 내부 번호와 정책 값이다. 서버가 비우거나 빼도 화면이 응답을 읽을 수 있어야 한다. */
describe("화면이 쓰지 않는 내부 값", () => {
  it.each([
    ["계약 정정 기록자", ContractRevisionResponseSchema.shape.recordedByMembershipId],
    ["고지 확인의 기록자", AssistantNoticeConfirmResponseSchema.shape.recordedByMembershipId],
    ["고지 등록의 기록자", AssistantNoticeResponseSchema.shape.recordedByMembershipId],
    ["출입승인 철회자", VisitAccessRevocationResponseSchema.shape.revokedByUserId],
    ["신뢰 정책 버전", ApproverVisitRequestCompareResponseSchema.shape.trustPolicyVersion],
    ["승인자 선택 번호", ApproverSelectionResponseSchema.shape.selectionId],
    ["승인자 프로필 번호", ApproverProfileResponseSchema.shape.profileId],
    ["승인자 세션의 프로필 번호", ApproverSessionResponseSchema.shape.profileId],
    ["승인자 조건 번호", ApproverConditionResponseSchema.shape.conditionId],
    ["승인자 조건의 승인 번호", ApproverConditionResponseSchema.shape.approvalId],
    ["동의 문구 해시", GuestConsentPurposeStateSchema.shape.copy.shape.sha256],
  ])("%s가 없거나 null이어도 읽는다", (_, field) => {
    expect(field.safeParse(undefined).success).toBe(true);
    expect(field.safeParse(null).success).toBe(true);
  });
});
