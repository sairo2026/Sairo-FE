"use client";

import { useState } from "react";
import type { ContactDates } from "../api/wire";
import { isContactOverdue, lastContactText } from "../model/contact-dates";

/** 다음 연락일. 지난 날짜는 색만으로 나타내지 않고 글자로도 알린다. */
export function NextContactValue({ dates }: { dates: ContactDates }) {
  const [now] = useState(() => new Date());
  if (!dates.nextContactOn) return <>정하지 않음</>;
  return isContactOverdue(dates, now) ? (
    <span className="font-semibold text-status-danger-text">{dates.nextContactOn} 지남</span>
  ) : (
    <>{dates.nextContactOn}</>
  );
}

/** 고객 목록의 연락일 칸. */
export function ContactDateCell({ dates }: { dates: ContactDates }) {
  if (!dates.lastContactAt && !dates.nextContactOn) return <>-</>;
  return (
    <span className="flex flex-col whitespace-nowrap text-caption">
      <span>최근 {lastContactText(dates)}</span>
      <span>
        다음 <NextContactValue dates={dates} />
      </span>
    </span>
  );
}
