import { LaunchAvailability } from "@/shared/components/feedback/launch-availability";
import type { Metadata } from "next";
import { KakaoSignupForm } from "@/features/auth/components/kakao-signup-form";
import { LaunchOnboardingPricing, SignupPricingNote } from "@/app/_components/onboarding-pricing";

export const metadata: Metadata = { title: "카카오 가입" };

export default function SignupKakaoPage() {
  return (
    <LaunchAvailability
      feature="memberSignup"
      back={{ href: "/login", label: "기존 계정으로 로그인" }}
      unavailableDetails={<LaunchOnboardingPricing />}
    >
      <KakaoSignupForm pricingNote={<SignupPricingNote />} />
    </LaunchAvailability>
  );
}
