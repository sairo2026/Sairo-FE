"use client";

import { useSyncExternalStore, type ReactNode } from "react";

declare global {
  interface Window {
    /** 사이로 앱이 문서보다 먼저 넣는 값. 앱 안에서 열린 화면인지 구분하는 데만 쓰고 권한 판단에는 쓰지 않는다. */
    __SAIRO_APP__?: { platform?: string; version?: string };
  }
}

const subscribe = () => () => {};

/** 사이로 앱 안에서 열렸는지. 서버가 그린 화면과 맞추기 위해 첫 그림에서는 항상 거짓이다. */
export function useIsNativeApp(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.__SAIRO_APP__ !== undefined,
    () => false,
  );
}

/** 브라우저에서만 의미가 있는 설치 안내를 앱 안에서는 숨긴다. */
export function BrowserOnly({ children }: { children: ReactNode }) {
  return useIsNativeApp() ? null : children;
}
