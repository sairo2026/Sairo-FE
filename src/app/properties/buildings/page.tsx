import type { Metadata } from "next";
import { Suspense } from "react";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { BuildingListRoute } from "@/features/property/components/building-list-screen";

export const metadata: Metadata = { title: "건물별 매물" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="properties">
      <Suspense>
        <BuildingListRoute />
      </Suspense>
    </OfficeAccessShell>
  );
}
