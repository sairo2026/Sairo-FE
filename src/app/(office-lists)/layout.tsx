import type { ReactNode } from "react";
import { OfficeAccessShell } from "@/features/auth/components/office-access-gate";

/** 고객·매물 목록 사이 이동에서는 같은 사무소 접근 판정과 화면 틀을 유지한다. */
export default function OfficeListsLayout({ children }: { children: ReactNode }) {
  return <OfficeAccessShell revalidateOnNavigate>{children}</OfficeAccessShell>;
}
