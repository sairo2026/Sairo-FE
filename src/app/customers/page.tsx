import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { CustomerListScreen } from "@/features/customer/components/customer-list-screen";
import { prefetchInitialCustomerList } from "@/features/customer/hooks/customer-queries";

export const metadata: Metadata = { title: "고객 관리" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="customers" prefetch={prefetchInitialCustomerList}>
      <CustomerListScreen />
    </OfficeAccessShell>
  );
}
