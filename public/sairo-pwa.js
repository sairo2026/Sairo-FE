const offlinePage = `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>네트워크 연결 확인 | 사이로</title>
  </head>
  <body>
    <main>
      <h1>네트워크 연결을 확인해 주세요</h1>
      <p>연결이 복구되면 화면을 다시 열 수 있습니다.</p>
      <a href="">다시 시도</a>
    </main>
  </body>
</html>`;

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// Only a top-level, same-origin document can receive the generic fallback.
// Leave API calls, uploads, form writes, and RSC requests to the browser.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (
    request.method !== "GET" ||
    request.mode !== "navigate" ||
    request.destination !== "document"
  ) {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  event.respondWith(
    fetch(request).catch(
      () =>
        new Response(offlinePage, {
          status: 503,
          headers: {
            "Cache-Control": "no-store",
            "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy":
              "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
            "Referrer-Policy": "no-referrer",
          },
        }),
    ),
  );
});
