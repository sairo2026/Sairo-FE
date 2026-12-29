import type { Metadata } from "next";
import { Suspense } from "react";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { CustomerListRoute } from "@/features/customer/components/customer-list-route";

export const metadata: Metadata = { title: "고객 관리" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="customers">
      <Suspense>
        <CustomerListRoute />
      </Suspense>
    </OfficeAccessShell>
  );
}
