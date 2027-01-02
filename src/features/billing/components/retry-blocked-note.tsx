import { FormAlert } from "@/shared/components/feedback/form-frame";
import { TextLink } from "@/shared/components/feedback/page-parts";
import type { RetryBlockedReason } from "../model/retry-blocked";

/** 구매 동의를 받는 곳. 카드는 모두 구독 화면 아래에 있다. */
export type ConsentPath = "legacy" | "conversion-card" | "promotion-card" | "none";

/** 미납 뒤 재결제가 막힌 까닭과 고객이 할 일. */
export function RetryBlockedNote({
  reason,
  consentPath,
}: {
  reason: RetryBlockedReason;
  consentPath: ConsentPath;
}) {
  if (reason === "NEW_CONSENT_REQUIRED") {
    return (
      <FormAlert variant="notice">
        다시 결제하려면 결제 조건에 새로 동의해야 합니다.{" "}
        {consentPath === "legacy" ? (
          <TextLink href="/billing/consent">구독 구매 동의하기</TextLink>
        ) : consentPath === "conversion-card" ? (
          "아래 유료로 이어가기에서 확인하고 동의해 주세요."
        ) : consentPath === "promotion-card" ? (
          "아래 출시 프로모션에서 확인하고 동의해 주세요."
        ) : (
          <TextLink href="/support">새 동의 방법 문의하기</TextLink>
        )}
      </FormAlert>
    );
  }
  if (reason === "SEAT_LIMIT_EXCEEDED") {
    return (
      <FormAlert variant="notice">
        이용 인원이 요금제 정원보다 많아 다시 결제할 수 없습니다. 인원을 줄인 뒤 다시 확인해 주세요.{" "}
        <TextLink href="/members">구성원 보기</TextLink>
      </FormAlert>
    );
  }
  return (
    <FormAlert variant="notice">
      {reason === "BILLING_DAY_CHANGED"
        ? "동의하신 결제일이 지나 이 화면에서 다시 결제할 수 없습니다."
        : "결제 동의를 새로 받을 수 없어 이 화면에서 다시 결제할 수 없습니다."}{" "}
      <TextLink href="/support">고객지원에 문의해 주세요.</TextLink>
    </FormAlert>
  );
}
