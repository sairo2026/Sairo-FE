import type { Metadata } from "next";
import { FileRetentionScreen } from "@/features/ops/file-retention/file-retention-screen";

export const metadata: Metadata = { title: "원본 파일 보관 | 사이로 운영" };

export default function Page() {
  return <FileRetentionScreen />;
}
