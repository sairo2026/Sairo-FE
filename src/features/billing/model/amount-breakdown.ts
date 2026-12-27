import type { AmountBreakdown } from "@/lib/api/contracts/billing.schema";
import { amountWithSplitText, splitText, vatSplitOf, type VatSplit } from "./vat-breakdown";

export { amountWithSplitText, splitText };
export type AmountSplit = VatSplit;

/** 같은 응답에 이미 실린 기존 필드. 서버 분해가 이 값과 어긋나면 어느 쪽도 믿지 않고 분해를 쓰지 않는다. */
export type StoredAmountParts = { vat?: number | null; supply?: number | null };

function isWon(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * 서버가 준 공급가액·부가세·합계 분해가 믿을 수 있을 때만 그 값을 돌려준다.
 * 세 값이 음이 아닌 정수이고, 공급가액 + 부가세 = 합계이며, 합계가 같은 응답의 기존 금액(total)과 같아야 한다.
 * 같은 응답에 저장된 부가세·공급가액이 있으면 그 값과도 같아야 한다. 하나라도 어긋나면 null이다.
 * FE가 반올림 규칙을 추정해 값을 만들지 않으며, 맞는 서버 값은 그대로 쓴다.
 */
export function serverSplitOf(
  total: number | null | undefined,
  breakdown: AmountBreakdown | null | undefined,
  stored?: StoredAmountParts,
): AmountSplit | null {
  if (!breakdown || !isWon(total)) return null;
  const { supplyAmount, vatAmount, totalAmount } = breakdown;
  if (!isWon(supplyAmount) || !isWon(vatAmount) || !isWon(totalAmount)) return null;
  if (supplyAmount + vatAmount !== totalAmount || totalAmount !== total) return null;
  if (typeof stored?.vat === "number" && stored.vat !== vatAmount) return null;
  if (typeof stored?.supply === "number" && stored.supply !== supplyAmount) return null;
  return { supply: supplyAmount, vat: vatAmount };
}

/**
 * 표시할 분해를 정한다. 믿을 수 있는 서버 분해가 있으면 그것을, 없거나 어긋나면 기존 방식으로 되돌아간다.
 * 기존 방식은 같은 응답의 기존 부가세 필드(stored.vat)가 있으면 그 값, 없으면 승인된 6개 금액 대비 표다.
 * 표에 없는 금액은 null이며 이때 화면은 합계만 보인다.
 */
export function resolveAmountSplit(
  total: number,
  breakdown: AmountBreakdown | null | undefined,
  stored?: StoredAmountParts,
): AmountSplit | null {
  return serverSplitOf(total, breakdown, stored) ?? vatSplitOf(total, stored?.vat);
}
