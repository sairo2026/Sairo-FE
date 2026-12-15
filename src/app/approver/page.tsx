import type { Metadata } from "next";
import { GuestFragmentScreen } from "@/features/visit/components/guest-fragment-screen";
import { ApproverLayout } from "@/shared/layouts/layouts";

export const metadata: Metadata = {
  title: "방문 조건과 신청",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function Page() {
  return (
    <ApproverLayout>
      <GuestFragmentScreen role="approver" />
    </ApproverLayout>
  );
}
