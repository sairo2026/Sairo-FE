import type { Metadata } from "next";
import { InternalTestOfficesScreen } from "@/features/ops/billing/internal-test-offices";

export const metadata: Metadata = { title: "내부 시험 사무소 | 사이로 운영" };

export default function Page() {
  return <InternalTestOfficesScreen />;
}
