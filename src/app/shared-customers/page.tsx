import type { Metadata } from "next";
import { Suspense } from "react";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { SharedCustomersRoute } from "@/features/home/components/shared-customers-route";

export const metadata: Metadata = { title: "공유받은 고객" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="shared-customers">
      <Suspense>
        <SharedCustomersRoute />
      </Suspense>
    </OfficeAccessShell>
  );
}
