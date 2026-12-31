import { WebPurchaseOnly } from "@/shared/lib/native-app";
import { SubscriptionScreen } from "@/features/billing/components/subscription-screen";
import type { Metadata } from "next";
import { Suspense } from "react";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { CardResultRoute } from "@/features/billing/components/card-result-route";

export const metadata: Metadata = { title: "카드 등록 결과" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="billing">
      <Suspense>
        <WebPurchaseOnly fallback={<SubscriptionScreen />}>
          <CardResultRoute />
        </WebPurchaseOnly>
      </Suspense>
    </OfficeAccessShell>
  );
}
