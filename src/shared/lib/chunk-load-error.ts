/**
 * 화면 파일(JS 조각)을 불러오지 못하면 이 오류가 난다. 새 버전이 배포되어 예전 파일이 사라졌거나
 * 연결이 잠시 끊겼을 때 생기며, 어느 쪽인지는 알 수 없다. 앱 오류가 아니라 새로고침으로 풀리는 경우가
 * 대부분이므로 따로 구분해 안내한다.
 */
export const CHUNK_COPY = {
  title: "화면 파일을 불러오지 못했습니다",
  description:
    "사이로가 새 버전으로 바뀌었거나 연결이 잠시 불안정할 때 생길 수 있습니다. 새로고침하면 대개 해결됩니다. 입력하던 내용은 저장되지 않았을 수 있으니 새로고침 전에 확인해 주세요.",
} as const;

const CHUNK_ERROR_PATTERNS: readonly RegExp[] = [
  /loading chunk \S+ failed/i,
  /loading css chunk \S+ failed/i,
  /failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /importing a module script failed/i,
  /failed to load chunk \S*\/\S+/i,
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
