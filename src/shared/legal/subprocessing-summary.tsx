import { useId } from "react";
import { cn } from "@/shared/lib/cn";

/**
 * 필수 동의가 없을 때의 안내. 게시 본문이 정한 내용과 지금 실제로 막혀 있는지는 다르므로 나눠 적는다.
 * - DOCUMENT: 막혀 있는지 모르는 곳(공개 화면, 이미 동의한 사무소, 제한 여부를 받지 못한 응답). 본문이 정한 내용만 전한다.
 * - BLOCKED / NOT_BLOCKED: 필수 동의가 없는 사무소에 서버가 알려 준 현재 상태다.
 */
export type RequiredConsentEffect = "DOCUMENT" | "BLOCKED" | "NOT_BLOCKED";

const DOCUMENT_RULE =
  "아래 문서는 대표가 동의하지 않거나 철회하면 새 고객 정보 저장, 자료 가져오기, 새 방문 링크 만들기, 고객 이메일 인증을 새로 처리하지 않는다고 정하고 있습니다. 조회, 내보내기, 권리 요청 처리, 구독 해지는 동의와 관계없이 할 수 있습니다.";

export const REQUIRED_CONSENT_EFFECT: Record<RequiredConsentEffect, string> = {
  DOCUMENT: DOCUMENT_RULE,
  BLOCKED: `필수 동의가 없어 지금 새 고객 정보 저장과 새 방문 링크 발송을 할 수 없습니다. ${DOCUMENT_RULE}`,
  NOT_BLOCKED: `지금은 필수 동의가 없어도 새 고객 정보 저장과 새 방문 링크 발송이 막혀 있지 않습니다. ${DOCUMENT_RULE}`,
};

/**
 * 처리위탁 안내를 처음 읽는 사람을 위한 요약이다. 게시 본문이 아니며 본문을 바꾸거나 대신하지 않는다.
 * 업체 이름·국가·기간처럼 버전마다 달라지는 값은 적지 않고 본문을 가리킨다.
 */
export const SUBPROCESSING_SUMMARY = {
  title: "쉽게 보는 요약",
  items: [
    {
      term: "맡기는 일",
      text: "사이로는 사무소가 입력한 고객 등의 개인정보를 저장하고, 화면에 보여 주고, 안전하게 전송하는 일의 일부를 외부 업체(수탁사)에 다시 맡깁니다.",
    },
    {
      term: "맡기는 이유",
      text: "서비스를 운영하고, 사무소가 원하면 고객에게 이메일 인증번호를 보내기 위해서입니다.",
    },
    {
      term: "필수 동의",
      text: "서비스 운영에 필요한 재위탁입니다.",
    },
    {
      term: "선택 동의",
      text: "고객에게 이메일 인증번호를 보내기 위한 재위탁입니다. 아래 문서는 동의하지 않거나 철회하면 그 사무소의 고객에게 인증번호 이메일을 보내지 않는다고 정하고 있습니다. 다른 기능은 그대로 쓸 수 있습니다.",
    },
    {
      term: "꼭 확인할 내용",
      text: "업체 이름, 맡기는 정보, 처리 국가(국외 처리 가능성 포함), 보관 기간, 업체가 바뀔 때의 절차는 아래 문서에 있습니다.",
    },
  ],
  basis: "이 요약은 이해를 돕기 위한 것이며, 동의와 계약의 기준은 아래 문서입니다.",
} as const;

export function SubprocessingSummary({
  className,
  requiredEffect = "DOCUMENT",
}: {
  className?: string;
  requiredEffect?: RequiredConsentEffect;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "flex flex-col gap-3 rounded-card-flat border border-line bg-white px-6 py-5",
        className,
      )}
    >
      <h2 id={headingId} className="text-h3 font-semibold text-ink">
        {SUBPROCESSING_SUMMARY.title}
      </h2>
      <dl className="flex flex-col gap-3 text-body">
        {SUBPROCESSING_SUMMARY.items.map((item) => (
          <div key={item.term} className="flex flex-col gap-0.5">
            <dt className="font-semibold text-ink">{item.term}</dt>
            <dd className="text-ink-2">
              {item.term === "필수 동의"
                ? `${item.text} ${REQUIRED_CONSENT_EFFECT[requiredEffect]}`
                : item.text}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-caption text-ink-2">{SUBPROCESSING_SUMMARY.basis}</p>
    </section>
  );
}
