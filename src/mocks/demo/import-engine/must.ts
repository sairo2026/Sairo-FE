/** 값이 있어야 하는 자리를 확인하고 꺼낸다. 없으면 어디서 빠졌는지 알 수 있게 오류를 낸다. */
export function must<T>(value: T | null | undefined, what = "값"): T {
  if (value === null || value === undefined) throw new Error(`${what}이(가) 필요합니다.`);
  return value;
}
