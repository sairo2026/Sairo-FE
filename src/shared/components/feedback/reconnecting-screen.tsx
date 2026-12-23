"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useOnlineStatus } from "@/shared/hooks/use-online-status";
import { Button } from "@/shared/components/ui/button";

/** 이 시간이 지나도 연결되지 않으면 고객지원 안내를 함께 보여 준다. */
const SUPPORT_HINT_AFTER_MS = 60_000;

/**
 * 서버와 연결되지 않아 자동으로 다시 시도하고 있음을 알린다. 연결되면 이 화면은 저절로 사라진다.
 * 이 기기의 인터넷이 끊긴 경우와 그렇지 않은 경우를 나누되, 서버 점검이나 재시작이라고 단정하지 않는다.
 */
export function ReconnectingScreen({ onRetry }: { onRetry: () => void }) {
  const online = useOnlineStatus();
  const [showSupport, setShowSupport] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setShowSupport(true), SUPPORT_HINT_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <section
      role="status"
      aria-live="polite"
      aria-labelledby="reconnecting-title"
      className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-4 py-16 text-center"
    >
      <h1 id="reconnecting-title" className="text-h1 font-bold text-ink">
        서비스에 다시 연결하는 중입니다
      </h1>
      {online ? (
        <p className="text-body text-ink-2">
          서버와 연결되지 않았습니다. 원인은 아직 확인되지 않았습니다. 자동으로 다시 시도하고
          있으며, 연결되면 이어서 보여 드립니다. 이미 저장한 내용은 영향을 받지 않습니다.
        </p>
      ) : (
        <p className="text-body text-ink-2">
          이 컴퓨터의 인터넷 연결이 끊긴 것으로 보입니다. 와이파이나 유선 연결을 확인해 주세요.
          연결되면 자동으로 이어서 보여 드립니다.
        </p>
      )}
      {showSupport ? (
        <p className="text-caption text-ink-2">
          계속 연결되지 않으면 고객지원에 문의해 주세요.{" "}
          <Link href="/support" className="font-semibold text-primary underline clickable-link">
            고객지원 문의하기
          </Link>
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <Button variant="submit" onClick={onRetry}>
          지금 다시 시도
        </Button>
      </div>
    </section>
  );
}
