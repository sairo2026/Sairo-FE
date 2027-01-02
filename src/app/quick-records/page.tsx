import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { PendingRecordsScreen } from "@/features/quick-records/components/pending-records-screen";
import { WorkFeatureGate } from "@/shared/components/feedback/work-feature-gate";

export const metadata: Metadata = { title: "정리할 기록" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="home">
      <WorkFeatureGate feature="quickRecords">
        <PendingRecordsScreen />
      </WorkFeatureGate>
    </OfficeAccessShell>
  );
}
