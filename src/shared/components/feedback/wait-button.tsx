"use client";

import { useEffect, useState } from "react";
import { Button } from "@/shared/components/ui/button";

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
}: {
  waitSeconds: number;
  busy: boolean;
  label: string;
  busyLabel: string;
  onClick: () => void;
  variant?: "outlined" | "ghost";
}) {
  const [remaining, setRemaining] = useState(waitSeconds);
  useEffect(() => {
    if (waitSeconds <= 0) return;
    const timer = setInterval(() => setRemaining((value) => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [waitSeconds]);
  const isWaiting = remaining > 0;
  const announcement =
    waitSeconds <= 0
      ? ""
      : isWaiting
        ? `${waitSeconds}초 뒤에 다시 시도할 수 있습니다.`
        : "다시 시도할 수 있습니다.";
  return (
    <>
      <Button size="sm" variant={variant} isSoftDisabled={busy || isWaiting} onClick={onClick}>
        {busy ? busyLabel : label}
        {isWaiting ? <span aria-hidden="true"> ({remaining}초)</span> : null}
      </Button>
      <span role="status" className="sr-only">
        {announcement}
      </span>
    </>
  );
}
