// Spring sends a UUID and Next.js sends a decimal digest for server errors.
const SUPPORT_REFERENCE = /^(?:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}|\d{1,10})$/i;

/** 서버 추적 번호(UUID)나 Next 오류 번호(숫자) 형식만 화면에 보인다. 진단 문구가 섞여 들어오는 것을 막는다. */
export function isSupportReference(value: string | undefined): value is string {
  return value !== undefined && SUPPORT_REFERENCE.test(value);
}
