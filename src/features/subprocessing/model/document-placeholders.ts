import { legalDocumentPath } from "@/shared/legal/registry";
import { SITE_URL } from "@/shared/lib/site-metadata";

/**
 * 서버가 게시한 문서 본문 안의 `{버전}`·`{시행일}`·`{운영사 상호}`·`{위탁업무 목록 링크}` 자리를 채운다.
 * 서버는 본문을 원문 그대로 주므로 화면이 값을 넣는다. 그 밖의 글자는 바꾸지 않는다.
 * 시행일을 모르면 날짜를 지어내지 않고 "시행일 미정"으로 적는다. 상호를 아직 읽지 못했으면 그 자리는 그대로 둔다.
 */
/** 로그인 없이 볼 수 있는 최신 수탁사 목록. 사무소가 문안을 옮겨 붙여도 열리도록 전체 주소로 적는다. */
export const PROVIDER_LIST_URL = `${SITE_URL}${legalDocumentPath("processing-outsourcing")}`;

export const UNKNOWN_EFFECTIVE_DATE_TEXT = "시행일 미정";

export function fillDocumentPlaceholders(
  body: string,
  values: { version: string; effectiveDate: string | null; businessName?: string | null },
): string {
  return body
    .split("{버전}")
    .join(values.version)
    .split("{시행일}")
    .join(values.effectiveDate ?? UNKNOWN_EFFECTIVE_DATE_TEXT)
    .split("{운영사 상호}")
    .join(values.businessName || "{운영사 상호}")
    .split("{위탁업무 목록 링크}")
    .join(PROVIDER_LIST_URL);
}
