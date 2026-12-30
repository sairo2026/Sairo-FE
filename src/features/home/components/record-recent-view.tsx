"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useWorkFeature } from "@/shared/session/work-features";
import { recordRecentView } from "../api/home.api";
import type { RecentTargetType } from "../api/home.api";
import { homeKeys } from "../hooks/home-queries";

/**
 * 상세 화면을 열었다고 서버에 알려 홈의 최근 연 항목에 남긴다. 화면에는 아무것도 그리지 않는다.
 * 실패하면 조용히 넘어간다. 중개보조원은 방문만 남길 수 있고, 읽기 전용 사무소에서는 서버가 받지 않는다.
 */
export function RecordRecentView({
  targetType,
  targetId,
}: {
  targetType: RecentTargetType;
  targetId: number;
}) {
  const client = useQueryClient();
  const { role, isReadOnly } = useOfficeAccess();
  const { status } = useWorkFeature("homeOverview");
  const isAllowed =
    status === "on" &&
    !isReadOnly &&
    (role === "OWNER" || role === "AGENT" || (role === "DEPUTY" && targetType === "VISIT"));
  useEffect(() => {
    if (!isAllowed) return;
    recordRecentView(targetType, targetId).then(
      () => client.invalidateQueries({ queryKey: homeKeys.overviews }),
      () => undefined,
    );
  }, [client, isAllowed, targetType, targetId]);
  return null;
}
