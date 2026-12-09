import type { Metadata } from "next";
import { CustomerListScreen } from "@/features/customer/components/customer-list-screen";

export const metadata: Metadata = { title: "고객 관리" };

export default function Page() {
  return <CustomerListScreen />;
}
