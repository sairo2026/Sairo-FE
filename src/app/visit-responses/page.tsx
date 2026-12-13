import type { Metadata } from "next";
import { GuestFragmentScreen } from "@/features/visit/components/guest-fragment-screen";
import { CustomerSiteLayout } from "@/shared/layouts/layouts";

export const metadata: Metadata = {
  title: "방문 가능 시간",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function Page() {
  return (
    <CustomerSiteLayout>
      <GuestFragmentScreen role="customer" />
    </CustomerSiteLayout>
  );
}
