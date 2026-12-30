"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { SliceNavigationController, initialSliceNav } from "@/shared/lib/slice-navigation";
import type { SliceNavSnapshot, SliceObservation, SlicePlace } from "@/shared/lib/slice-navigation";

export type SliceNavigation = {
  nav: SliceNavSnapshot;
  first: () => void;
  goToPage: (n: number) => boolean;
  next: (nextCursor?: string | null) => void;
  previous: (prevCursor?: string | null) => void;
  last: () => void;
  observe: (observation: Omit<SliceObservation, "version">) => void;
  dismissNotice: () => void;
};

/**
 * 목록의 쪽 이동 상태. key에는 정렬·필터·검색어·보관 여부처럼 결과를 바꾸는 조건을 모두 넣는다.
 * key나 쪽 크기가 바뀌면 이전 cursor를 쓰지 않고 바로 처음 쪽으로 돌아간다.
 * restored는 뒤로 가기로 돌아왔을 때 처음 열 위치이며 화면을 처음 그릴 때만 쓴다.
 */
export function useSliceNavigation(
  key: string,
  size: number,
  restored?: SlicePlace,
): SliceNavigation {
  const [controller] = useState(() => new SliceNavigationController(key, size, restored));
  useEffect(() => {
    controller.configure(key, size);
  }, [controller, key, size]);

  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  // 조건이 바뀐 직후 한 번 그려질 때도 이전 조건의 cursor를 요청에 쓰지 않는다.
  const nav =
    snapshot.key === key && snapshot.size === size
      ? snapshot
      : initialSliceNav(key, size, snapshot.version + 1, snapshot.supportsCursor);

  return useMemo(
    () => ({
      nav,
      first: () => controller.first(),
      goToPage: (n) => controller.goToPage(n),
      next: (nextCursor) => controller.next(nextCursor),
      previous: (prevCursor) => controller.previous(prevCursor),
      last: () => controller.last(),
      observe: (observation) => controller.observe({ ...observation, version: nav.version }),
      dismissNotice: () => controller.dismissNotice(),
    }),
    [controller, nav],
  );
}
