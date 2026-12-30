"use client";

import Link from "next/link";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useWorkFeature } from "@/shared/session/work-features";
import { QUICK_RECORDS_PATH } from "../model/labels";

/** 홈에서 정리할 기록으로 가는 링크. 기능을 제공하는 서버의 대표·직원에게만 보인다. */
export function QuickRecordsLink() {
  const { role } = useOfficeAccess();
  const { status } = useWorkFeature("quickRecords");
  if (status !== "on" || (role !== "OWNER" && role !== "AGENT")) return null;
  return (
    <Link
      href={QUICK_RECORDS_PATH}
      className="flex h-10 items-center justify-between gap-3 rounded-control border border-line px-4 text-body font-semibold text-ink clickable-row"
    >
      정리할 기록 보기
      <span aria-hidden="true">›</span>
    </Link>
  );
}
