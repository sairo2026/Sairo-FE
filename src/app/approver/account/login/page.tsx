import type { Metadata } from "next";
import { ApproverLayout } from "@/shared/layouts/layouts";
import { ApproverLoginFromFragment } from "@/features/visit/components/approver-login-screen";

export const metadata: Metadata = {
  title: "승인자 번호 인증",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function Page() {
  return (
    <ApproverLayout>
      <ApproverLoginFromFragment />
    </ApproverLayout>
  );
}
