import { findLegalNoticeSource } from "@/shared/legal/documents/notices";
import { findLegalDocumentByTermsCodeAndVersion } from "@/shared/legal/registry";

const HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
  "Content-Type": "text/plain; charset=utf-8",
} as const;

/**
 * 서버의 약관 원문 해시 점검이 읽는 버전별 원문이다. 약관 카탈로그의 content_hash는 화면 값으로 채우기 전의 본문 상수와 고지 원문을
 * 개행 LF, UTF-8로 인코딩한 SHA-256이므로 같은 상수를 그대로 돌려준다. 배포된 본문이 바뀌면 바로 드러나도록 캐시하지 않는다.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ termsCode: string; version: string }> },
) {
  const { termsCode, version } = await params;
  const body =
    findLegalDocumentByTermsCodeAndVersion(termsCode, version)?.body ??
    findLegalNoticeSource(termsCode, version);
  if (body === undefined) {
    return new Response("게시된 원문이 없습니다.", { status: 404, headers: HEADERS });
  }
  return new Response(body, { headers: HEADERS });
}
