import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { SubprocessingConsentScreen } from "@/features/subprocessing/components/subprocessing-consent-screen";

export const metadata: Metadata = { title: "재위탁 동의" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="office">
      <SubprocessingConsentScreen />
    </OfficeAccessShell>
  );
}
