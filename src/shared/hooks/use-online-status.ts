"use client";

import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/**
 * 이 컴퓨터의 인터넷 연결 상태(브라우저가 알려 주는 값)다. 서버 접속 가능 여부와는 다르다.
 * `false`면 이 기기가 네트워크에 연결되어 있지 않다는 뜻이다. `true`여도 서버에 닿는다는 보장은 없다.
 * 서버 렌더링과 첫 화면은 연결된 것으로 본다.
 */
export function useOnlineStatus(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}
