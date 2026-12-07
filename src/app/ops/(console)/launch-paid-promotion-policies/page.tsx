import type { Metadata } from "next";
import { LaunchPaidPromotionScreen } from "@/features/ops/paid-promotions/launch-paid-promotion-screen";

export const metadata: Metadata = { title: "출시 유료 프로모션 정책 | 사이로 운영" };

export default function Page() {
  return <LaunchPaidPromotionScreen />;
}
