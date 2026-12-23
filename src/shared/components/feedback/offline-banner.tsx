"use client";

import { useEffect, useState } from "react";
import { useOnlineStatus } from "@/shared/hooks/use-online-status";

/** 연결이 돌아왔다는 안내를 보여 주는 시간(ms). 이 시간이 지나면 저절로 사라진다. */
const RECOVERED_NOTICE_MS = 5_000;

/**
 * 이 컴퓨터의 인터넷 연결이 끊기면 화면 위에 안내를 한 개만 보여 주고, 돌아오면 짧게 알린 뒤 닫는다.
 * 연결이 자주 끊겼다 돌아와도 안내가 쌓이지 않고 같은 자리에서 문구만 바뀐다.
 * 서버에 닿는지는 알 수 없으므로 서버 장애라고 말하지 않는다.
 */
export function OfflineBanner() {
  const online = useOnlineStatus();
  const [previousOnline, setPreviousOnline] = useState(online);
  const [recovered, setRecovered] = useState(false);

  // 연결 상태가 바뀐 순간에만 "돌아왔습니다" 안내를 켜거나 끈다(렌더 중 이전 값과 비교).
  if (online !== previousOnline) {
    setPreviousOnline(online);
    setRecovered(online);
  }

  useEffect(() => {
    if (!recovered) return;
    const timer = setTimeout(() => setRecovered(false), RECOVERED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [recovered]);

  if (online && !recovered) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 top-0 z-[60] border-b border-line bg-white px-4 py-3 text-center text-caption text-ink shadow-sm"
    >
      {online ? (
        <p>연결이 돌아왔습니다. 화면의 내용은 필요한 때 자동으로 다시 불러옵니다.</p>
      ) : (
        <p>
          <strong className="font-semibold">인터넷 연결이 끊긴 것으로 보입니다.</strong> 연결을
          확인해 주세요. 입력 중인 내용은 이 창을 새로 고치거나 닫기 전까지 화면에 남아 있으며,
          저장되지 않은 내용은 연결이 돌아온 뒤 다시 저장해 주세요.
        </p>
      )}
    </div>
  );
}
