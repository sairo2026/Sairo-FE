import { formatKrw } from "@/shared/lib/format";

export type VatSplit = { supply: number; vat: number };

/**
 * 서버 응답에 공급가액·부가세 분해가 없을 때만 쓰는 대비 표다. 대표가 승인한 6개 금액에 한해 아래 값을 쓴다.
 * 값은 BE·PG·회계 증빙의 원 단위 배분(정액 규칙, 반올림)과 같아야 하며 FE가 비율로 다시 계산하지 않는다.
 * 표에 없는 금액은 분해하지 않고 합계만 보인다. 서버가 분해를 주면 `amount-breakdown`이 서버 값을 먼저 쓰므로,
 * 운영 응답에 분해 필드가 모두 실린 것을 확인한 뒤에 이 표와 대비 경로를 제거한다.
 */
const APPROVED_VAT_SPLITS: Readonly<Record<number, VatSplit>> = {
  39000: { supply: 35455, vat: 3545 },
  59000: { supply: 53636, vat: 5364 },
  79000: { supply: 71818, vat: 7182 },
  19500: { supply: 17727, vat: 1773 },
  29500: { supply: 26818, vat: 2682 },
  39500: { supply: 35909, vat: 3591 },
};

/** 승인된 6개 금액의 분해. 표에 없는 금액은 null. */
export function approvedVatSplit(total: number): VatSplit | null {
  return APPROVED_VAT_SPLITS[total] ?? null;
}

/**
 * 합계와 서버가 준 부가세로 공급가액을 구한다. 서버 부가세가 없으면 승인된 6개 금액 표를 쓰고,
 * 표에 없는 금액은 분해하지 않는다(null).
 */
export function vatSplitOf(total: number, serverVat?: number | null): VatSplit | null {
  if (typeof serverVat === "number" && serverVat >= 0 && serverVat <= total) {
    return { supply: total - serverVat, vat: serverVat };
  }
  return approvedVatSplit(total);
}

/** "공급가액 35,455원 + 부가세 3,545원" 형태의 한 줄. */
export function splitText(split: VatSplit): string {
  return `공급가액 ${formatKrw(split.supply)} + 부가세 ${formatKrw(split.vat)}`;
}

/** 합계 금액에 부가세 포함 안내와 공급가액·부가세 분해를 붙인 문구. 분해가 없으면 "부가세 포함"만 붙인다. */
export function amountWithSplitText(total: number, split: VatSplit | null): string {
  return split
    ? `${formatKrw(total)} (부가세 포함 · ${splitText(split)})`
    : `${formatKrw(total)} (부가세 포함)`;
}

/** "공급가액 35,455원 + 부가세 3,545원" 형태의 한 줄. 분해할 수 없으면 null. */
export function vatBreakdownText(total: number, serverVat?: number | null): string | null {
  const split = vatSplitOf(total, serverVat);
  return split ? splitText(split) : null;
}

/** 합계 금액에 부가세 포함 안내와 공급가액·부가세 분해를 붙인 문구. 분해할 수 없으면 "부가세 포함"만 붙인다. */
export function amountWithVatText(total: number, serverVat?: number | null): string {
  return amountWithSplitText(total, vatSplitOf(total, serverVat));
}
