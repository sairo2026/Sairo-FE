import type { Metadata } from "next";
import { SpecialIssuanceScreen } from "@/features/ops/paid-promotions/special-issuance-screen";

export const metadata: Metadata = { title: "특별 혜택 발급 관리 | 사이로 운영" };

export default function Page() {
  return <SpecialIssuanceScreen />;
}
