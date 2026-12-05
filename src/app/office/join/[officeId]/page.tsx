import { LaunchAvailability } from "@/shared/components/feedback/launch-availability";
import type { Metadata } from "next";
import { AccountScreenFrame } from "@/features/auth/components/account-screen-frame";
import { notFound } from "next/navigation";
import { MembershipRequestForm } from "@/features/office/components/membership-screens";
import { OfficeJoinPricingNote } from "@/app/_components/onboarding-pricing";

export const metadata: Metadata = { title: "참여 요청" };

export default async function Page({ params }: { params: Promise<{ officeId: string }> }) {
  const { officeId } = await params;
  const id = Number(officeId);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  return (
    <AccountScreenFrame>
      <LaunchAvailability
        feature="officeAdmission"
        back={{ href: "/office/membership", label: "소속 상태 확인" }}
        unavailableDetails={<OfficeJoinPricingNote />}
      >
        <MembershipRequestForm officeId={id} pricingNote={<OfficeJoinPricingNote />} />
      </LaunchAvailability>
    </AccountScreenFrame>
  );
}
