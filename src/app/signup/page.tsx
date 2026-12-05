import { LaunchAvailability } from "@/shared/components/feedback/launch-availability";
import type { Metadata } from "next";
import { AuthEntry } from "@/features/auth/components/auth-entry";
import { SignedInRedirect } from "@/features/auth/components/signed-in-redirect";
import { INDEXABLE_ROBOTS, publicPageSocialMetadata } from "@/shared/lib/site-metadata";
import { LaunchOnboardingPricing } from "@/app/_components/onboarding-pricing";

export const metadata: Metadata = {
  title: "회원가입",
  description: "카카오 또는 이메일로 사이로 회원가입을 시작합니다.",
  robots: INDEXABLE_ROBOTS,
  ...publicPageSocialMetadata(
    "회원가입",
    "카카오 또는 이메일로 사이로 회원가입을 시작합니다.",
    "/signup",
  ),
};

export default function SignupPage() {
  return (
    <>
      <SignedInRedirect />
      <LaunchAvailability
        feature="memberSignup"
        back={{ href: "/login", label: "기존 계정으로 로그인" }}
        unavailableDetails={<LaunchOnboardingPricing />}
      >
        <AuthEntry mode="signup" pricingDetails={<LaunchOnboardingPricing />} />
      </LaunchAvailability>
    </>
  );
}
