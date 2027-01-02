import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { DelegationsScreen } from "@/features/office/components/delegations-screen";
import { WorkFeatureGate } from "@/shared/components/feedback/work-feature-gate";

export const metadata: Metadata = { title: "휴가 위임" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="office">
      <WorkFeatureGate feature="handoverPreview">
        <DelegationsScreen />
      </WorkFeatureGate>
    </OfficeAccessShell>
  );
}
