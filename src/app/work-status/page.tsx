import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { WorkStatusScreen } from "@/features/home/components/work-status-screen";

export const metadata: Metadata = { title: "업무 현황" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="work-status">
      <WorkStatusScreen />
    </OfficeAccessShell>
  );
}
