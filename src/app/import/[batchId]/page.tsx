import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { ImportBatchScreen } from "@/features/migration/components/import-batch-screen";

export const metadata: Metadata = { title: "데이터 가져오기 진행" };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ batchId: string }>;
  searchParams: Promise<{ session?: string | string[] }>;
}) {
  const [{ batchId }, { session }] = await Promise.all([params, searchParams]);
  const id = Number(batchId);
  if (!Number.isInteger(id) || id <= 0) notFound();
  // 여러 파일 묶음에서 열었으면 그 묶음으로 돌아갈 수 있게 한다.
  const sessionId = Number(session);
  return (
    <OfficeAccessShell activeKey="import">
      <ImportBatchScreen
        batchId={id}
        sessionId={Number.isSafeInteger(sessionId) && sessionId > 0 ? sessionId : undefined}
      />
    </OfficeAccessShell>
  );
}
