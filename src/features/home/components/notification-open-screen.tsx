"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FlowFrame } from "@/shared/components/feedback/page-parts";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { ButtonLink } from "@/shared/components/ui/button";
import { openNotification } from "../api/home.api";
import { homeKeys } from "../hooks/home-queries";
import { notificationLink } from "../model/labels";
import { rememberNotification, takePendingNotification } from "../model/pending-notification";

const LIST_PATH = "/notifications";

const CLOSED_COPY = {
  OTHER_OFFICE: "다른 사무소에서 받은 알림이라 지금 사무소에서는 열 수 없습니다.",
  UNAVAILABLE:
    "이 알림이 가리키는 내용을 지금은 볼 수 없습니다. 지워졌거나 볼 수 있는 권한이 바뀌었을 수 있습니다.",
  MISSING: "알림을 찾을 수 없습니다. 다른 계정으로 받은 알림인지 확인해 주세요.",
};

/** 알림을 읽음으로 바꾸고 이동할 화면을 받는다. 이동할 수 없으면 까닭과 알림함으로 가는 길을 보인다. */
export function NotificationOpenScreen({ notificationId }: { notificationId: number | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["notification-open", notificationId],
    enabled: notificationId !== null,
    queryFn: async () => {
      const id = notificationId ?? 0;
      takePendingNotification();
      try {
        return await openNotification(id);
      } catch (error) {
        // 로그인 화면으로 보내는 일은 공통 처리기가 한다. 여기서는 이어 열 번호만 남긴다.
        if (error instanceof ApiError && error.status === 401) rememberNotification(id);
        throw error;
      }
    },
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const { data } = query;
  const target =
    notificationId === null
      ? LIST_PATH
      : data?.available
        ? (notificationLink(data.type ?? "", data.targetType, data.targetId) ?? LIST_PATH)
        : null;

  useEffect(() => {
    if (data) void queryClient.invalidateQueries({ queryKey: homeKeys.all });
  }, [data, queryClient]);
  useEffect(() => {
    if (target !== null) router.replace(target);
  }, [target, router]);

  const status = query.error instanceof ApiError ? query.error.status : null;
  if (query.isError && status !== 401 && status !== 404) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (status !== 404 && data?.available !== false) {
    return <PageSkeleton label="알림을 여는 중입니다." />;
  }
  const reason = data?.reason === "OTHER_OFFICE" ? "OTHER_OFFICE" : "UNAVAILABLE";
  return (
    <FlowFrame as="main" title="알림을 열 수 없습니다">
      <p role="status" className="text-body text-ink-2">
        {CLOSED_COPY[status === 404 ? "MISSING" : reason]}
      </p>
      <ButtonLink href={LIST_PATH}>알림함 보기</ButtonLink>
    </FlowFrame>
  );
}
