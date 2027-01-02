"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { isNativeAppAgent } from "./native-app-agent";

declare global {
  interface Window {
    /** 사이로 앱이 문서보다 먼저 넣는 값. 앱 안에서 열린 화면인지 구분하는 데만 쓰고 권한 판단에는 쓰지 않는다. */
    __SAIRO_APP__?: { platform?: string; version?: string };
  }
}

const subscribe = () => () => {};

function nativeShell() {
  // 원점과 권한은 서버와 셸에서 별도로 확인한다. 초기 문서 표식이 누락돼도 앱 UA를 인식한다.
  return window.__SAIRO_APP__ !== undefined || isNativeAppAgent(window.navigator.userAgent);
}

/** 서버 렌더와 첫 수화 동안에는 구매 조작을 만들지 않는다. */
export function useCanOfferWebPurchase(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => !nativeShell(),
    () => false,
  );
}

export function WebPurchaseOnly({
  children,
  fallback = null,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  return useCanOfferWebPurchase() ? children : fallback;
}

/** 사이로 앱 안에서 열렸는지. 서버가 그린 화면과 맞추기 위해 첫 그림에서는 항상 거짓이다. */
export function useIsNativeApp(): boolean {
  return useSyncExternalStore(subscribe, nativeShell, () => false);
}

/** 브라우저에서만 의미가 있는 설치 안내를 앱 안에서는 숨긴다. */
export function BrowserOnly({ children }: { children: ReactNode }) {
  return useIsNativeApp() ? null : children;
}
