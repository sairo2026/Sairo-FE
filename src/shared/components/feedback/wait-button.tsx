"use client";

import { useEffect, useState } from "react";
import { Button } from "@/shared/components/ui/button";

/** 서버가 알려 준 대기 시간이 지나기 전에는 누르지 못하게 하고 남은 초를 버튼에 보인다. */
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
  return (
    <Button size="sm" variant={variant} disabled={busy || remaining > 0} onClick={onClick}>
      {busy ? busyLabel : remaining > 0 ? `${remaining}초 뒤 ${label}` : label}
    </Button>
  );
}
