import { normalizeLinkToken } from "@/shared/lib/link-token";

let consumedInThisDocument = false;

/**
 * 문서를 처음 연 주소의 fragment 토큰을 한 번만 읽고 주소에서 지운다.
 *
 * Next 라우터는 문서를 처음 열 때의 주소를 fragment까지 포함해 경로 캐시에 기억하고, 같은 문서에서
 * 그 경로로 다시 이동하면 그 주소로 기록을 남긴다. 그래서 이미 쓴 토큰이 해지·로그아웃 뒤 로그인
 * 화면에서 되살아날 수 있다. 같은 문서에서 두 번째로 보이는 fragment는 쓰지 않고 주소에서만 지운다.
 * 새 토큰은 승인자 링크의 일반 링크로 문서를 새로 열 때만 전달된다.
 */
export function takeDocumentFragmentToken(cleanPath: string): string | null {
  const fragment = window.location.hash.slice(1);
  if (fragment !== "") window.history.replaceState(null, "", cleanPath);
  if (consumedInThisDocument) return null;
  consumedInThisDocument = true;
  return normalizeLinkToken(fragment);
}

/** 단위 시험에서 문서를 새로 연 상태로 되돌린다. */
export function resetDocumentFragmentTokenForTest(): void {
  consumedInThisDocument = false;
}
