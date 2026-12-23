/**
 * 서버가 게시한 문서 본문 안의 `{버전}`·`{시행일}` 자리를 문서의 버전과 시행일로 채운다.
 * 서버는 본문을 원문 그대로 주므로 화면이 값을 넣는다. 그 밖의 글자는 바꾸지 않는다.
 * 시행일을 모르면 날짜를 지어내지 않고 "시행일 미정"으로 적는다.
 */
export const UNKNOWN_EFFECTIVE_DATE_TEXT = "시행일 미정";

export function fillDocumentPlaceholders(
  body: string,
  values: { version: string; effectiveDate: string | null },
): string {
  return body
    .split("{버전}")
    .join(values.version)
    .split("{시행일}")
    .join(values.effectiveDate ?? UNKNOWN_EFFECTIVE_DATE_TEXT);
}
