import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { HomeScreen } from "@/features/home";

export const metadata: Metadata = { title: "홈" };

export default function HomePage() {
  return (
    <OfficeAccessShell activeKey="home">
      <HomeScreen />
    </OfficeAccessShell>
  );
}
