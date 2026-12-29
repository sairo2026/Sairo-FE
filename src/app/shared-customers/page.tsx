import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { SharedCustomersScreen } from "@/features/home/components/shared-customers-screen";

export const metadata: Metadata = { title: "공유받은 고객" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="shared-customers">
      <SharedCustomersScreen />
    </OfficeAccessShell>
  );
}
