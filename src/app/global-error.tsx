"use client";

import { GlobalErrorView } from "./global-error-view";

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="ko">
      <head>
        <title>화면을 표시하지 못했습니다 | 사이로</title>
      </head>
      <body style={{ margin: 0 }}>
        <GlobalErrorView error={error} onReload={() => window.location.reload()} />
      </body>
    </html>
  );
}
