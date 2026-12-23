"use client";

import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";

export default function RootError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main>
      <ErrorScreen
        kind={toErrorScreenKind(error)}
        error={error}
        traceId={error instanceof ApiError ? undefined : (error.digest ?? undefined)}
        onRetry={reset}
      />
    </main>
  );
}
