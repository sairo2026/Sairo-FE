"use client";

import { useState } from "react";

/**
 * 다음 쪽 cursor만 주는 목록의 쪽 이동. 지나온 cursor를 쌓아 두고 이전 쪽은 쌓인 값으로 되돌아간다.
 * key에는 결과를 바꾸는 조건과 쪽 크기를 모두 넣는다. key가 바뀌면 쌓인 cursor를 버리고 처음 쪽으로 돌아간다.
 * restored는 뒤로 가기로 돌아왔을 때 처음 열 위치(saved로 남긴 값)이며 화면을 처음 그릴 때만 쓴다.
 */
export function useCursorTrail(key: string, restored = "") {
  const [state, setState] = useState<{
    key: string;
    cursors: readonly string[];
    wasRejected?: boolean;
  }>(() => ({
    key,
    cursors: restored ? (JSON.parse(restored) as string[]) : [],
  }));
  if (state.key !== key) setState({ key, cursors: [] });
  const cursors = state.key === key ? state.cursors : [];
  const page = cursors.length + 1;
  const move = (next: readonly string[]) => setState({ key, cursors: next });
  const first = () => move([]);
  const next = (cursor: string | null | undefined) => {
    if (cursor) move([...cursors, cursor]);
  };
  return {
    cursor: cursors.at(-1) ?? null,
    page,
    /** cursor에는 이름이 들어 있을 수 있으므로 주소가 아니라 탭 메모리에만 남긴다. */
    saved: cursors.length > 0 ? JSON.stringify(cursors) : "",
    first,
    next,
    /** 서버가 이어 보던 위치를 거절했을 때 처음 쪽으로 돌아간다. 다시 옮기거나 first를 부르면 표시가 사라진다. */
    restart: () => setState({ key, cursors: [], wasRejected: true }),
    wasRejected: state.key === key && state.wasRejected === true,
    /** DataTable의 앞뒤 단추. 전체 건수를 몰라 번호로는 이동하지 않는다. */
    changePage: (target: number, nextCursor: string | null | undefined) => {
      if (target > page) next(nextCursor);
      else if (target < page) move(cursors.slice(0, -1));
    },
    paging: { hasPrevious: page > 1, onFirst: page > 1 ? first : undefined },
  };
}
