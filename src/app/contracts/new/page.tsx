import type { Metadata } from "next";
import { LaunchAvailability } from "@/shared/components/feedback/launch-availability";
import { Suspense } from "react";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { ContractCreateRoute } from "@/features/contract/components/contract-create-route";

export const metadata: Metadata = { title: "계약 등록" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="contracts">
      <LaunchAvailability
        feature="customerIntake"
        withinMain
        back={{ href: "/contracts", label: "계약 목록 보기" }}
      >
        <Suspense>
          <ContractCreateRoute />
        </Suspense>
      </LaunchAvailability>
    </OfficeAccessShell>
  );
}
