import { LaunchAvailability } from "@/shared/components/feedback/launch-availability";
import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { CustomerCreateScreen } from "@/features/customer/components/customer-form-screen";

export const metadata: Metadata = { title: "고객 등록" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="customers">
      <LaunchAvailability
        feature="customerIntake"
        withinMain
        back={{ href: "/customers", label: "고객 목록 보기" }}
      >
        <CustomerCreateScreen />
      </LaunchAvailability>
    </OfficeAccessShell>
  );
}
