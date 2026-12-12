import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";

export const metadata: Metadata = { title: "종이 장부 자료 준비" };

export default async function Page() {
  if (process.env.NEXT_PUBLIC_API_MOCKING !== "enabled" && process.env.NODE_ENV !== "development") {
    // This test branch can exercise the exact browser UI against an isolated API.
    const host = (await headers()).get("host");
    if (
      process.env.SAIRO_ISOLATED_SCAN_E2E !== "1" ||
      !host ||
      !/^(?:localhost|127\.0\.0\.1):\d+$/.test(host)
    ) {
      notFound();
    }
  }
  const { ScanIntakeScreen } = await import("@/features/migration/components/scan-intake-screen");
  return (
    <OfficeAccessShell activeKey="import">
      <ScanIntakeScreen />
    </OfficeAccessShell>
  );
}
