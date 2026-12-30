import type { Metadata } from "next";
import { Suspense } from "react";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { PropertyListRoute } from "@/features/property/components/property-list-route";

export const metadata: Metadata = { title: "매물 관리" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="properties">
      <Suspense>
        <PropertyListRoute />
      </Suspense>
    </OfficeAccessShell>
  );
}
