import Link from "next/link";

export function PurchasePolicyLinks({ termsVersion }: { termsVersion?: string | null }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-2 text-caption">
      {termsVersion ? (
        <Link
          href={{ pathname: "/legal/subscription-terms", query: { version: termsVersion } }}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-primary underline"
        >
          구독·결제 약관 {termsVersion}
        </Link>
      ) : null}
      <Link
        href="/legal/refund-policy"
        target="_blank"
        rel="noopener noreferrer"
        className="font-semibold text-primary underline"
      >
        청약철회·해지·환불 기준
      </Link>
    </div>
  );
}
