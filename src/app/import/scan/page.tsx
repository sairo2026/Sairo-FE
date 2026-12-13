import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";

export const metadata: Metadata = { title: "종이 장부 자료 준비" };
export const dynamic = "force-dynamic";

export default async function Page() {
  if (process.env.VERCEL) notFound();

  const port = process.env.SAIRO_LOCAL_SCAN_PORT;
  if (!port || !/^\d{1,5}$/.test(port)) notFound();
  if ((await headers()).get("host") !== `127.0.0.1:${port}`) notFound();

  const { ScanIntakeScreen } = await import("@/features/migration/components/scan-intake-screen");
  return (
    <OfficeAccessShell activeKey="import">
      <ScanIntakeScreen />
    </OfficeAccessShell>
  );
}
