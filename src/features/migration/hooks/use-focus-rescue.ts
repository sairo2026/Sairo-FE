"use client";

import { useEffect } from "react";
import type { RefObject } from "react";

/**
 * 화면 안에서 키보드 초점을 가진 요소가 상태 전환으로 사라지면(초점이 문서로 떨어지면) 지정한 요소로 초점을 옮긴다.
 * 사용자가 초점을 직접 다른 곳으로 옮겼거나 빈 곳을 눌러 초점을 내려놓았다면 가로채지 않는다.
 * 요소가 사라지는 때마다 판단해야 하므로 화면 전체의 DOM 변화를 지켜본다(자식 컴포넌트만 다시 그려지는 전환도 포함).
 */
export function useFocusRescue(
  containerRef: RefObject<HTMLElement | null>,
  landingRef: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let lastFocused: Element | null = null;
    const onFocusIn = (event: FocusEvent) => {
      lastFocused = event.target instanceof Element ? event.target : null;
    };
    const onFocusOut = (event: FocusEvent) => {
      const target = event.target;
      // 요소가 그대로 있는데 초점이 나갔다면 사용자가 옮긴 것이다. 사라지는 중인 요소의 초점 해제는 무시한다.
      queueMicrotask(() => {
        if (target === lastFocused && target instanceof Element && target.isConnected) {
          lastFocused = null;
        }
      });
    };
    const rescue = () => {
      const previous = lastFocused;
      if (!previous || previous.isConnected) return;
      lastFocused = null;
      const active = document.activeElement;
      if (!active || active === document.body) landingRef.current?.focus();
    };
    container.addEventListener("focusin", onFocusIn);
    container.addEventListener("focusout", onFocusOut);
    const observer = new MutationObserver(rescue);
    observer.observe(container, { childList: true, subtree: true });
    return () => {
      container.removeEventListener("focusin", onFocusIn);
      container.removeEventListener("focusout", onFocusOut);
      observer.disconnect();
    };
  }, [containerRef, landingRef]);
}
