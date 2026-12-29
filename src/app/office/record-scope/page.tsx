import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { RecordScopeScreen } from "@/features/office/components/record-scope-screen";
import { WorkFeatureGate } from "@/shared/components/feedback/work-feature-gate";

export const metadata: Metadata = { title: "직원 업무 범위" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="office-info">
      <WorkFeatureGate feature="recordScope">
        <RecordScopeScreen />
      </WorkFeatureGate>
    </OfficeAccessShell>
  );
}
