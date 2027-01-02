import type { Metadata } from "next";
import { Suspense } from "react";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { CalendarScreen } from "@/features/calendar/components/calendar-screen";
import { WorkFeatureGate } from "@/shared/components/feedback/work-feature-gate";

export const metadata: Metadata = { title: "달력" };

export default function Page() {
  return (
    <OfficeAccessShell activeKey="home">
      <WorkFeatureGate feature="calendarRange">
        <Suspense>
          <CalendarScreen />
        </Suspense>
      </WorkFeatureGate>
    </OfficeAccessShell>
  );
}
