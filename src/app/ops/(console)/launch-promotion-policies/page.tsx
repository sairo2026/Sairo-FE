import type { Metadata } from "next";
import { LaunchPromotionPolicyScreen } from "@/features/ops/promotions/launch-promotion-policy-screen";

export const metadata: Metadata = { title: "출시 프로모션 정책 | 사이로 운영" };

export default function Page() {
  return <LaunchPromotionPolicyScreen />;
}
