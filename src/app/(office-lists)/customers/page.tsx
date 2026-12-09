import type { Metadata } from "next";
import { CustomerListScreen } from "@/features/customer/components/customer-list-screen";
import { PrefetchPropertyRoute } from "@/app/customers/prefetch-property-route";

export const metadata: Metadata = { title: "고객 관리" };

export default function Page() {
  return (
    <>
      <PrefetchPropertyRoute />
      <CustomerListScreen />
    </>
  );
}
