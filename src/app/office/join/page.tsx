import { LaunchAvailability } from "@/shared/components/feedback/launch-availability";
import type { Metadata } from "next";
import { AccountScreenFrame } from "@/features/auth/components/account-screen-frame";
import { OfficeSearchScreen } from "@/features/office/components/membership-screens";
import { OfficeJoinPricingNote } from "@/app/_components/onboarding-pricing";

export const metadata: Metadata = { title: "사무소 검색" };

export default function Page() {
  return (
    <AccountScreenFrame>
      <LaunchAvailability
        feature="officeAdmission"
        back={{ href: "/office/membership", label: "소속 상태 확인" }}
        unavailableDetails={<OfficeJoinPricingNote />}
      >
        <OfficeSearchScreen pricingNote={<OfficeJoinPricingNote />} />
      </LaunchAvailability>
    </AccountScreenFrame>
  );
}
