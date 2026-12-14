import type { Metadata } from "next";
import { RequesterNoticeQueueScreen } from "@/features/ops/privacy-requests/requester-notice-queue";

export const metadata: Metadata = { title: "요청자 안내 대기 | 사이로 운영" };

export default function Page() {
  return <RequesterNoticeQueueScreen />;
}
