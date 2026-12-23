import { Suspense } from "react";
import {
  LaunchAvailability,
  LaunchUnavailable,
} from "@/shared/components/feedback/launch-availability";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { loadPublicLaunchAvailability } from "@/shared/lib/server-public-data";
import type { Metadata } from "next";
import { AuthEntry } from "@/features/auth/components/auth-entry";
import { SignedInRedirect } from "@/features/auth/components/signed-in-redirect";
import { INDEXABLE_ROBOTS, publicPageSocialMetadata } from "@/shared/lib/site-metadata";
import { LaunchOnboardingPricing, SignupPricingNote } from "@/app/_components/onboarding-pricing";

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

const back = { href: "/login", label: "기존 계정으로 로그인" };

async function SignupGate() {
  const availability = await loadPublicLaunchAvailability();
  const pricing = (
    <LaunchOnboardingPricing officeAdmission={availability?.officeAdmission ?? false} />
  );
  if (availability?.memberSignup)
    return <AuthEntry mode="signup" pricingDetails={<SignupPricingNote />} />;

  return (
    <LaunchUnavailable
      feature="memberSignup"
      failed={!availability}
      back={back}
      details={pricing}
      retry={
        !availability ? (
          <form method="get" action="/signup">
            <Button variant="ghost" size="sm" type="submit">
              다시 확인
            </Button>
          </form>
        ) : undefined
      }
    />
  );
}

export default function SignupPage() {
  return (
    <>
      <SignedInRedirect />
      {process.env.NEXT_PUBLIC_API_MOCKING === "enabled" ? (
        <LaunchAvailability
          feature="memberSignup"
          back={back}
          unavailableDetails={<LaunchOnboardingPricing />}
        >
          <AuthEntry mode="signup" pricingDetails={<SignupPricingNote />} />
        </LaunchAvailability>
      ) : (
        <Suspense
          fallback={
            <main>
              <PageSkeleton label="서비스 이용 가능 범위를 확인하는 중입니다." />
            </main>
          }
        >
          <SignupGate />
        </Suspense>
      )}
    </>
  );
}
