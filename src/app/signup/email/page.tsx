import { LaunchAvailability } from "@/shared/components/feedback/launch-availability";
import type { Metadata } from "next";
import { SignedInRedirect } from "@/features/auth/components/signed-in-redirect";
import { SignupEmailFlow } from "@/features/auth/components/signup-email-flow";
import { LaunchOnboardingPricing, SignupPricingNote } from "@/app/_components/onboarding-pricing";

export const metadata: Metadata = { title: "이메일 가입" };

export default function SignupEmailPage() {
  return (
    <>
      <SignedInRedirect />
      <LaunchAvailability
        feature="memberSignup"
        back={{ href: "/login", label: "기존 계정으로 로그인" }}
        unavailableDetails={<LaunchOnboardingPricing />}
      >
        <SignupEmailFlow pricingNote={<SignupPricingNote />} />
      </LaunchAvailability>
    </>
  );
}
