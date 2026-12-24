"use client";

import { useEffect, useState } from "react";
import type { ComponentType, ReactNode } from "react";

const loadMockWorker =
  process.env.NEXT_PUBLIC_API_MOCKING === "enabled" ? () => import("@/mocks/browser") : null;
// 시연 빌드(NEXT_PUBLIC_DEMO_MODE=enabled)에서만 시연 데이터와 표시를 불러온다. 켜지 않으면 이 줄이 null이 되어 번들에 들어가지 않는다.
const loadDemo =
  process.env.NEXT_PUBLIC_API_MOCKING === "enabled" &&
  process.env.NEXT_PUBLIC_DEMO_MODE === "enabled"
    ? () => import("@/mocks/demo")
    : null;
let mockWorkerReady: Promise<unknown> | undefined;

/** NEXT_PUBLIC_API_MOCKING=enabled일 때만 브라우저에서 모의 API를 켠다. 켜지 않으면 아무 일도 하지 않는다. */
export function MockProvider({ children }: { children: ReactNode }) {
  const [isReady, setIsReady] = useState(loadMockWorker === null);
  const [Badge, setBadge] = useState<ComponentType | null>(null);

  useEffect(() => {
    if (loadMockWorker === null) return;
    let isActive = true;
    mockWorkerReady ??= loadMockWorker().then(async ({ worker }) => {
      // browser.ts가 저장된 역할을 읽은 뒤, 모의 서버를 켜기 전에 시연 데이터를 채운다.
      if (loadDemo !== null) {
        const demo = await loadDemo();
        demo.applyDemoSeed();
        // 시연 자료 이전 엔진: 올린 파일을 실제로 읽는 모의 API를 기본 모의 핸들러보다 앞에 둔다.
        if ("demoHandlers" in demo) worker.use(...demo.demoHandlers);
      }
      return worker.start({
        // 모의 응답 로그에도 공개 링크 토큰이 포함된 요청 본문을 남기지 않는다.
        quiet: true,
        onUnhandledRequest(request, print) {
          if (!new URL(request.url).pathname.startsWith("/api/")) return;
          if (loadDemo !== null) print.error();
          else print.warning();
        },
      });
    });
    void mockWorkerReady.then(() => {
      if (isActive) setIsReady(true);
    });
    return () => {
      isActive = false;
    };
  }, []);

  useEffect(() => {
    if (loadDemo === null) return;
    let isActive = true;
    void loadDemo().then(({ DemoBadge }) => {
      if (isActive) setBadge(() => DemoBadge);
    });
    return () => {
      isActive = false;
    };
  }, []);

  if (!isReady) return null;
  return (
    <>
      {children}
      {Badge ? <Badge /> : null}
    </>
  );
}
