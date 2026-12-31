import { formatSeoulDateTime } from "@/shared/lib/format";
import type { InvoiceList } from "../api/wire";

type FirstPaidPeriod = Pick<
  InvoiceList["items"][number],
  "firstPaidServiceStart" | "firstPaidServiceEnd"
>;

export function firstPaidPeriodItem({
  firstPaidServiceStart: start,
  firstPaidServiceEnd: end,
}: FirstPaidPeriod) {
  if ((start === null || start === undefined) && (end === null || end === undefined)) return null;
  const label = "첫 승인 기준 유료 이용 기간";
  if (!start || !end || !(Date.parse(start) < Date.parse(end))) {
    return { label, value: "확인 필요" };
  }
  return { label, value: `${formatSeoulDateTime(start)} ~ ${formatSeoulDateTime(end)} (한국시간)` };
}
