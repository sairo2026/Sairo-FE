"use client";

import { useEffect, useState } from "react";
import { Button } from "@/shared/components/ui/button";

/**
 * 서버가 알려 준 대기 시간(초)이 끝날 때까지 남은 초. 종료 시각을 기준으로 계산해 백그라운드 탭에서
 * 타이머가 늦게 불려도 대기가 길어지지 않고, 0초가 되면 타이머를 멈춘다.
 */
export function useCountdown(seconds: number): number {
  const [endAt] = useState(() => new Date().getTime() + Math.max(0, seconds) * 1000);
  const [remaining, setRemaining] = useState(Math.max(0, seconds));
  useEffect(() => {
    if (seconds <= 0) return;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((endAt - new Date().getTime()) / 1000));
      setRemaining(left);
      if (left === 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [seconds, endAt]);
  return remaining;
}

/**
 * 서버가 알려 준 대기 시간이 지나기 전에는 누르지 못하게 하고 남은 초를 보인다.
 * 버튼 이름은 그대로 두고 남은 초는 시각 표시로만 더하며, 대기가 시작될 때와 끝났을 때만 스크린리더에 알린다.
 * 키보드 초점을 잃지 않도록 disabled 대신 aria-disabled를 쓴다.
 */
export function WaitButton({
  waitSeconds,
  busy,
  label,
  busyLabel,
  onClick,
  variant = "outlined",
  size = "sm",
}: {
  waitSeconds: number;
  busy: boolean;
  label: string;
  busyLabel: string;
  onClick: () => void;
  variant?: "outlined" | "ghost" | "submit";
  size?: "sm" | "md";
}) {
  const remaining = useCountdown(waitSeconds);
  const isWaiting = remaining > 0;
  const announcement =
    waitSeconds <= 0
      ? ""
      : isWaiting
        ? `${waitSeconds}초 뒤에 다시 시도할 수 있습니다.`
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
