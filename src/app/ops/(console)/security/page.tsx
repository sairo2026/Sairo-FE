import type { Metadata } from "next";
import { TrustedDeviceScreen } from "@/features/ops/trusted-device/trusted-device-screen";

export const metadata: Metadata = { title: "내 보안 | 사이로 운영" };

export default function Page() {
  return <TrustedDeviceScreen />;
}
