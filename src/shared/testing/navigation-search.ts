import { useSyncExternalStore } from "react";

/**
 * 시험에서 next/navigation의 useSearchParams를 대신한다. Next처럼 window.history.replaceState와 뒤로 가기로 바뀐
 * 주소를 따라간다. `vi.mock("next/navigation", ...)`에서 쓴다.
 */
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTestSearchParams(): URLSearchParams {
  return new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search));
}

/** 주소의 조건 이름과 값을 사람이 읽는 글자로 풀어 돌려준다. 공백을 뜻하는 `+`도 공백으로 푼다. */
export function testUrlSearchText(): string {
  return [...new URLSearchParams(window.location.search)].flat().join("\n");
}

/** 주소를 바꾸고 useTestSearchParams를 쓰는 화면에 알린다. */
export function visitTestUrl(url: string): void {
  window.history.pushState(null, "", url);
  for (const listener of [...listeners]) listener();
}

/** 화면이 직접 부르는 replaceState도 주소 변경으로 알리게 한다. 되돌리는 함수를 돌려준다. */
export function trackHistoryReplace(): () => void {
  const original = window.history.replaceState;
  window.history.replaceState = function replaceState(...args) {
    original.apply(window.history, args);
    for (const listener of [...listeners]) listener();
  };
  return () => {
    window.history.replaceState = original;
  };
}
