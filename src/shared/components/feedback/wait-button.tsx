"use client";

import { useEffect, useState } from "react";
import { ApiError } from "@/shared/api/api-error";
import { errorInstanceId, errorObservedAt } from "@/shared/api/error-kind";
import { Button } from "@/shared/components/ui/button";

type CountdownState = { resetKey: string; endAt: number; now: number; startedAt: number };

/**
 * 서버가 알려 준 대기 시간(초)이 끝날 때까지 남은 초. 종료 시각을 기준으로 계산해 백그라운드 탭에서
 * 타이머가 늦게 불려도 대기가 길어지지 않고, 0초가 되면 타이머를 멈춘다.
 * `error`를 주면 그 오류 객체를 처음 본 시각부터 세므로 화면을 다시 열어도 남은 시간만 보인다.
 * 새 오류(다른 오류 객체·다른 대기 시간)가 오면 컴포넌트를 다시 만들지 않고 종료 시각만 새로 정한다.
 */
export function useCountdown(seconds: number, error?: unknown): number {
  return useCountdownState(seconds, error).remaining;
}

/** 남은 초와, 이 대기를 처음 보인 시점의 남은 초(스크린리더 시작 안내가 매초 바뀌지 않게 쓴다). */
export function useCountdownState(
  seconds: number,
  error?: unknown,
): { remaining: number; initial: number } {
  const wait = Math.max(0, seconds);
  const errors: readonly unknown[] = Array.isArray(error) ? error : [error];
  const resetKey = `${wait}:${errors.map((item) => errorInstanceId(item)).join(",")}`;
  const start = () => {
    const now = new Date().getTime();
    return {
      resetKey,
      endAt: waitEndsAt(error, wait, now),
      now,
      startedAt: now,
    } satisfies CountdownState;
  };
  const [state, setState] = useState<CountdownState>(start);
  let current = state;
  if (state.resetKey !== resetKey) {
    current = start();
    setState(current);
  }
  const { endAt } = current;
  useEffect(() => {
    if (endAt <= new Date().getTime()) {
      // 렌더 뒤 effect가 실행되기 전에 대기가 끝났다면(탭 정지 등) 바로 0초로 갱신해 버튼 잠금을 푼다.
      const expired = setTimeout(() => {
        const now = new Date().getTime();
        setState((prev) => (prev.endAt === endAt && prev.now < endAt ? { ...prev, now } : prev));
      }, 0);
      return () => clearTimeout(expired);
    }
    const timer = setInterval(() => {
      const now = new Date().getTime();
      setState((prev) => (prev.endAt === endAt ? { ...prev, now } : prev));
      if (now >= endAt) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [endAt]);
  return {
    remaining: Math.max(0, Math.ceil((endAt - current.now) / 1000)),
    initial: Math.max(0, Math.ceil((endAt - current.startedAt) / 1000)),
  };
}

/**
 * 대기가 끝나는 시각(ms). 오류 하나면 그 오류를 처음 본 시각 + 대기 시간이다.
 * 여러 조회의 오류 배열이면 각 오류의 (처음 본 시각 + 그 오류의 Retry-After) 중 가장 늦은 시각이라,
 * 나중에 다른 조회가 새 대기를 받으면 그 기준으로 다시 기다린다.
 */
export function waitEndsAt(error: unknown, seconds: number, now: number): number {
  if (Array.isArray(error)) {
    let latest = now;
    for (const item of error) {
      if (item instanceof ApiError && (item.retryAfterSeconds ?? 0) > 0) {
        latest = Math.max(latest, errorObservedAt(item) + (item.retryAfterSeconds ?? 0) * 1000);
      }
    }
    return latest;
  }
  const base = error === undefined || error === null ? now : errorObservedAt(error);
  return base + seconds * 1000;
}

/** 긴 대기는 초 단위로 읽으면 부담스러우므로 1분 이상이면 분 단위로 알린다. */
export function describeWait(seconds: number): string {
  if (seconds < 60) return `${seconds}초`;
  const minutes = Math.ceil(seconds / 60);
  return `약 ${minutes}분`;
}

/**
 * 서버가 알려 준 대기 시간이 지나기 전에는 누르지 못하게 하고 남은 초를 보인다.
 * 버튼 이름은 그대로 두고 남은 초는 시각 표시로만 더하며, 대기가 시작될 때와 끝났을 때만 스크린리더에 알린다.
 * 키보드 초점을 잃지 않도록 disabled 대신 aria-disabled를 쓴다.
 */
export function WaitButton({
  waitSeconds,
  error,
  busy,
  label,
  busyLabel,
  onClick,
  variant = "outlined",
  size = "sm",
}: {
  waitSeconds: number;
  /** 대기를 알려 준 오류(여러 조회면 배열). 주면 새 오류가 올 때 버튼을 다시 만들지 않고 카운트다운만 새로 시작한다. */
  error?: unknown;
  busy: boolean;
  label: string;
  busyLabel: string;
  onClick: () => void;
  variant?: "outlined" | "ghost" | "submit";
  size?: "sm" | "md";
}) {
  const { remaining, initial } = useCountdownState(waitSeconds, error);
  const isWaiting = remaining > 0;
  const announcement =
    waitSeconds <= 0
      ? ""
      : isWaiting
        ? `${describeWait(initial)} 뒤에 다시 시도할 수 있습니다.`
        : "다시 시도할 수 있습니다.";
  return (
    <>
      <Button size={size} variant={variant} isSoftDisabled={busy || isWaiting} onClick={onClick}>
        {busy ? busyLabel : label}
        {isWaiting ? <span aria-hidden="true"> ({remaining}초)</span> : null}
      </Button>
      <span role="status" className="sr-only">
        {announcement}
      </span>
    </>
  );
}
