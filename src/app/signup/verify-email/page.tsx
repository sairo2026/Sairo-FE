import { LaunchAvailability } from "@/shared/components/feedback/launch-availability";
import type { Metadata } from "next";
import { SignupEmailFlow } from "@/features/auth/components/signup-email-flow";
import { normalizeLinkToken } from "@/shared/lib/link-token";
import { LaunchOnboardingPricing, SignupPricingNote } from "@/app/_components/onboarding-pricing";

export const metadata: Metadata = { title: "이메일 인증", referrer: "no-referrer" };

type Props = { searchParams: Promise<{ token?: string }> };

export default async function Page({ searchParams }: Props) {
  const { token } = await searchParams;
  return (
    <LaunchAvailability
      feature="memberSignup"
      back={{ href: "/login", label: "기존 계정으로 로그인" }}
      unavailableDetails={<LaunchOnboardingPricing />}
    >
      <SignupEmailFlow
        token={normalizeLinkToken(token) ?? undefined}
        pricingNote={<SignupPricingNote />}
      />
    </LaunchAvailability>
  );
}
