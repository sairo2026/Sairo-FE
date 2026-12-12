"use client";

import { useState } from "react";
import { formatSeoulDate } from "@/shared/lib/format";

/** 화면을 연 시점의 서울 기준 오늘 날짜(yyyy-MM-dd). 렌더 중에는 Date.now()를 쓰지 않는다. */
export function useSeoulToday(): string {
  const [today] = useState(() => formatSeoulDate(new Date(new Date().getTime())));
  return today;
}
