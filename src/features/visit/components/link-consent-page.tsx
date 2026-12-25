import { PageHeader } from "@/shared/components/ui/page-header";
import {
  GUEST_LINK_CONSENT_APPROVER_1_0,
  GUEST_LINK_CONSENT_CUSTOMER_1_0,
} from "@/shared/legal/documents/notices";

type GuestLinkConsentAudience = "customer" | "approver";

const SOURCE: Record<GuestLinkConsentAudience, string> = {
  customer: GUEST_LINK_CONSENT_CUSTOMER_1_0,
  approver: GUEST_LINK_CONSENT_APPROVER_1_0,
};

const TITLE: Record<GuestLinkConsentAudience, string> = {
  customer: "고객 링크 개인정보 수집·이용 동의",
  approver: "승인자 링크 개인정보 수집·이용 동의",
};

/**
 * 링크 화면에서 "동의 내용 전문 보기"로 여는 동의 원문. 서버 카탈로그에 등록된 원문 그대로이며 {…} 자리는
 * 링크 화면에서 사무소 정보로 채워지므로 이 문서에서는 자리 표시를 그대로 둔다.
 */
export function LinkConsentPage({ audience }: { audience: GuestLinkConsentAudience }) {
  const [checkText, ...items] = SOURCE[audience].split("\n");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={TITLE[audience]}
        description="방문 조율 링크 화면에 표시되는 동의 원문입니다."
      />
      <section
        aria-label={TITLE[audience]}
        className="flex flex-col gap-3 rounded-card-flat border border-line bg-white px-5 py-4 text-caption text-ink-2"
      >
        <p className="text-body font-semibold text-ink">{checkText}</p>
        <ul className="flex list-disc flex-col gap-1 pl-5">
          {items.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
