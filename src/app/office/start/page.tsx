import { LaunchAvailability } from "@/shared/components/feedback/launch-availability";
import type { Metadata } from "next";
import { AccountScreenFrame } from "@/features/auth/components/account-screen-frame";
import { OfficeStartScreen } from "@/features/office/components/office-start-screen";
import {
  LaunchOnboardingPricing,
  OfficeSetupPricingNote,
} from "@/app/_components/onboarding-pricing";

export const metadata: Metadata = { title: "사무소 생성·참여" };

export default function Page() {
  return (
    <AccountScreenFrame>
      <LaunchAvailability
        feature="officeAdmission"
        back={{ href: "/access", label: "이용 상태 확인" }}
        unavailableDetails={<LaunchOnboardingPricing />}
      >
        <OfficeStartScreen pricingDetails={<OfficeSetupPricingNote />} />
      </LaunchAvailability>
    </AccountScreenFrame>
  );
}
