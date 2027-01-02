import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { DirectRecordScreen } from "@/features/visit/components/direct-record-screen";

export const metadata: Metadata = { title: "다녀온 방문 기록" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="coordinations">
      <DirectRecordScreen />
    </OfficeAccessShell>
  );
}
