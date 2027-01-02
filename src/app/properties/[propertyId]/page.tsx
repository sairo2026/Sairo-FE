import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { RecordRecentView } from "@/features/home/components/record-recent-view";
import { PropertyDetailScreen } from "@/features/property/components/property-detail-screen";

export const metadata: Metadata = { title: "매물 상세" };

export default async function Page({ params }: { params: Promise<{ propertyId: string }> }) {
  const { propertyId } = await params;
  const id = Number(propertyId);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  return (
    <OfficeAccessShell activeKey="properties">
      <PropertyDetailScreen propertyId={id} />
      <RecordRecentView targetType="PROPERTY" targetId={id} />
    </OfficeAccessShell>
  );
}
