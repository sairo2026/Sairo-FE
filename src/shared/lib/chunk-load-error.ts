/**
 * 새 버전이 배포된 뒤 예전 화면이 더 이상 없는 화면 파일(JS 조각)을 요청하면 불러오기가 실패한다.
 * 이 경우는 앱 오류가 아니라 새로고침으로 해결되므로 따로 구분해 안내한다.
 */
const CHUNK_ERROR_PATTERNS: readonly RegExp[] = [
  /loading chunk [\w-]+ failed/i,
  /loading css chunk [\w-]+ failed/i,
  /failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /importing a module script failed/i,
  /failed to load chunk/i,
];

export function isChunkLoadError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  // 판별에만 쓰고 화면에는 내지 않는다(오류 본문 비노출 원칙).
  const { name, message } = error as { name?: unknown; message?: unknown };
  if (name === "ChunkLoadError") return true;
  return (
    typeof message === "string" && CHUNK_ERROR_PATTERNS.some((pattern) => pattern.test(message))
  );
}
