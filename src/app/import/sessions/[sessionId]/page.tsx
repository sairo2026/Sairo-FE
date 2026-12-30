import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { ImportSessionScreen } from "@/features/migration/components/import-session-screen";

export const metadata: Metadata = { title: "여러 파일 가져오기" };

export default async function Page({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;
  const id = Number(sessionId);
  if (!Number.isInteger(id) || id <= 0) notFound();
  return (
    <OfficeAccessShell activeKey="import">
      <ImportSessionScreen sessionId={id} />
    </OfficeAccessShell>
  );
}
