import type { Metadata } from "next";
import { OfficeAccessOptionalShell } from "@/features/auth/components/office-access-gate";
import { HelpScreen } from "@/features/help";

export const metadata: Metadata = { title: "사용법" };

export default function Page() {
  return (
    <OfficeAccessOptionalShell activeKey="help">
      <HelpScreen />
    </OfficeAccessOptionalShell>
  );
}
