import { TextLink } from "@/shared/components/feedback/page-parts";
import type { SubscriptionCurrent } from "../api/wire";
import { cardRegistrationClosedCopy } from "../model/messages";

/** 서버가 카드 등록을 막은 동안 등록 버튼 대신 이유와 다음에 할 일을 보인다. */
export function CardRegistrationClosedNote({
  readiness,
}: {
  readiness: SubscriptionCurrent["readiness"];
}) {
  return (
    <p className="text-caption leading-6 text-ink-2">
      {cardRegistrationClosedCopy(readiness.cardRegistrationBlockedReason)}{" "}
      <TextLink href="/support">이용 가능 시점 문의하기</TextLink>
    </p>
  );
}
