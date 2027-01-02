import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { RecordRecentView } from "@/features/home/components/record-recent-view";
import { CoordinationDetailScreen } from "@/features/visit/components/coordination-detail-screen";

export const metadata: Metadata = { title: "방문 조율 상세" };

export default async function Page({ params }: { params: Promise<{ coordinationId: string }> }) {
  const { coordinationId } = await params;
  const id = Number(coordinationId);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  return (
    <OfficeAccessShell activeKey="coordinations">
      <CoordinationDetailScreen coordinationId={id} />
      <RecordRecentView targetType="VISIT" targetId={id} />
    </OfficeAccessShell>
  );
}
