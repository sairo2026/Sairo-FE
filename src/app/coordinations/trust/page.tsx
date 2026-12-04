import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { TrustSummaryScreen } from "@/features/visit/components/trust-summary-screen";

export const metadata: Metadata = { title: "받은 평가와 이의 내역" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="coordinations">
      <TrustSummaryScreen />
    </OfficeAccessShell>
  );
}
