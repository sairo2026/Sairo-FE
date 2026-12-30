"use client";

import Link from "next/link";
import { useWorkFeature } from "@/shared/session/work-features";

/** 홈의 작은 캘린더에서 큰 달력으로 가는 링크. 기능을 제공하는 서버에서만 보인다. */
export function WorkCalendarLink() {
  const { status } = useWorkFeature("calendarRange");
  if (status !== "on") return null;
  return (
    <Link
      href="/calendar"
      className="inline-flex min-h-8 items-center gap-1 rounded-control px-1 text-caption font-semibold text-primary clickable-link"
    >
      큰 달력 보기
      <span aria-hidden="true">›</span>
    </Link>
  );
}
