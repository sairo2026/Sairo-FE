import type { Metadata } from "next";
import { Suspense } from "react";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { CoordinationListRoute } from "@/features/visit/components/coordination-list-route";

export const metadata: Metadata = { title: "방문 조율" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="coordinations">
      <Suspense>
        <CoordinationListRoute />
      </Suspense>
    </OfficeAccessShell>
  );
}
