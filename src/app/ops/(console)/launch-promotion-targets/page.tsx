import type { Metadata } from "next";
import { LaunchPromotionTargetsScreen } from "@/features/ops/promotions/launch-promotion-targets-screen";

export const metadata: Metadata = { title: "출시 프로모션 특별 대상 | 사이로 운영" };

export default function Page() {
  return <LaunchPromotionTargetsScreen />;
}
