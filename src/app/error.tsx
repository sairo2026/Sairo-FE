"use client";

import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { Button } from "@/shared/components/ui/button";
import { CHUNK_COPY, isChunkLoadError } from "@/shared/lib/chunk-load-error";

export default function RootError({
  error,
  retry,
  reset,
}: {
  error: Error & { digest?: string };
  /** Next 16.3부터 안정화된 다시 불러오기. 없으면(구 호출) reset으로 대신한다. */
  retry?: () => void;
  reset?: () => void;
}) {
  // 화면 파일을 불러오지 못한 경우는 다시 렌더링해도 같은 파일을 못 받을 수 있어 문서를 새로 연다.
  if (isChunkLoadError(error)) {
    return (
      <main>
        <ErrorScreen
          kind="unavailable"
          title={CHUNK_COPY.title}
          description={CHUNK_COPY.description}
          traceId={error.digest ?? undefined}
          actions={
            <Button variant="submit" onClick={() => window.location.reload()}>
              새로고침
            </Button>
          }
        />
      </main>
    );
  }
  return (
    <main>
      <ErrorScreen
        kind={toErrorScreenKind(error)}
        error={error}
        traceId={error instanceof ApiError ? undefined : (error.digest ?? undefined)}
        onRetry={retry ?? reset}
      />
    </main>
  );
}
