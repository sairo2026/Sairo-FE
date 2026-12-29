import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { WorkTransferScreen } from "@/features/office/components/work-transfer-screen";
import { WorkFeatureGate } from "@/shared/components/feedback/work-feature-gate";

export const metadata: Metadata = { title: "업무 골라 넘기기" };

export default async function Page({ params }: { params: Promise<{ membershipId: string }> }) {
  const { membershipId } = await params;
  const id = Number(membershipId);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  return (
    <OfficeAccessShell activeKey="office">
      <WorkFeatureGate feature="handoverPreview">
        <WorkTransferScreen membershipId={id} />
      </WorkFeatureGate>
    </OfficeAccessShell>
  );
}
