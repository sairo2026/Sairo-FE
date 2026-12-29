import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { OpenTasksScreen } from "@/features/home/components/open-tasks-screen";
import { WorkFeatureGate } from "@/shared/components/feedback/work-feature-gate";

export const metadata: Metadata = { title: "맡을 사람을 기다리는 업무" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="home">
      <WorkFeatureGate feature="openTasks">
        <OpenTasksScreen />
      </WorkFeatureGate>
    </OfficeAccessShell>
  );
}
