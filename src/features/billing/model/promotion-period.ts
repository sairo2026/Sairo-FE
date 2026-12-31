/** 첫 결제 동의 V2로 새로 확정할 수 있는 무료 기간. 과거 계약 조회에는 적용하지 않는다. */
export function supportsFirstPurchaseMonths(months: number) {
  return months === 1 || months === 3;
}
