"use client";

import { useEffect, useState } from "react";
import { isWithinServerWait } from "@/shared/api/error-kind";
import { type Boundaries, MAX_DELAY_MS, crossedBoundary } from "../model/promotion-boundary";

type State<TData> = {
  data: TData | undefined;
  dataUpdatedAt: number;
  error: unknown;
  errorUpdatedAt: number;
};

/**
 * 마지막으로 읽은 뒤 경계가 지났으면 아직 새것으로 보는 캐시라도 화면에 돌아오거나 다시 들어올 때 바로 읽는다.
 * 경계와 상관없이 매번 읽으면 결제창을 다녀올 때마다 보고 있던 조건이 사라졌다 다시 나온다.
 */
export function boundaryRefetchOptions<TData>(
  boundariesOf: (data: TData | undefined) => Boundaries,
) {
  const crossed = ({ data, dataUpdatedAt }: State<TData>) =>
    crossedBoundary(boundariesOf(data), dataUpdatedAt, new Date().getTime());
  return {
    refetchOnWindowFocus: ({ state }: { state: State<TData> }) =>
      !isWithinServerWait(state) && crossed(state) ? ("always" as const) : false,
    refetchOnMount: ({ state }: { state: State<TData> }) =>
      !isWithinServerWait(state) && (crossed(state) ? ("always" as const) : true),
  };
}

/**
 * 마감이 지났는데 그 뒤로 서버에서 다시 읽지 못한 상태인지. 이 동안에는 마감 전 응답으로 신청을 받지 않는다.
 * 기기 시계만으로 마감을 확정하지 않으며, 다시 읽은 응답이 아직 열려 있다고 하면 그대로 따른다.
 */
export function useUnverifiedDeadline(
  deadline: string | null | undefined,
  readAtMs: number,
): boolean {
  const [now, setNow] = useState(() => new Date().getTime());
  const endsAt = Date.parse(deadline ?? "");
  useEffect(() => {
    if (!Number.isFinite(endsAt) || now >= endsAt) return;
    const wait = Math.min(Math.max(endsAt - new Date().getTime(), 0), MAX_DELAY_MS);
    const timer = setTimeout(() => setNow(new Date().getTime()), wait);
    return () => clearTimeout(timer);
  }, [endsAt, now]);
  return crossedBoundary([deadline], readAtMs, now);
}
