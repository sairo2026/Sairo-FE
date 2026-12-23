import { LaunchAvailability } from "@/shared/components/feedback/launch-availability";
import type { Metadata } from "next";
import { AccountScreenFrame } from "@/features/auth/components/account-screen-frame";
import { OfficeRegistrationForm } from "@/features/office/components/office-registration-form";
import {
  LaunchOnboardingPricing,
  OfficeSetupPricingNote,
} from "@/app/_components/onboarding-pricing";

export const metadata: Metadata = { title: "사무소 등록 신청" };

export default function Page() {
  return (
    <AccountScreenFrame>
      <LaunchAvailability
        feature="officeAdmission"
        back={{ href: "/office/review", label: "심사 상태 확인" }}
        unavailableDetails={<LaunchOnboardingPricing />}
      >
        <OfficeRegistrationForm pricingDetails={<OfficeSetupPricingNote />} />
      </LaunchAvailability>
    </AccountScreenFrame>
  );
}
