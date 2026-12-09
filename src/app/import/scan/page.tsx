import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";

export const metadata: Metadata = { title: "종이 장부 자료 준비" };

export default async function Page() {
  if (process.env.NEXT_PUBLIC_API_MOCKING !== "enabled" && process.env.NODE_ENV !== "development") {
    notFound();
  }
  const { ScanIntakeScreen } = await import("@/features/migration/components/scan-intake-screen");
  return (
    <OfficeAccessShell activeKey="import">
      <ScanIntakeScreen />
    </OfficeAccessShell>
  );
}
