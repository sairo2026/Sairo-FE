import type { Metadata } from "next";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";
import { HomeDashboard } from "@/features/home";
import { PrefetchPropertyRoute } from "./prefetch-property-route";

export const metadata: Metadata = { title: "홈" };

export default function HomePage() {
  return (
    <OfficeAccessShell activeKey="home">
      <PrefetchPropertyRoute />
      <HomeDashboard />
    </OfficeAccessShell>
  );
}
