"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { notificationTypeLabel } from "@/features/home/model/labels";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { fetchAccountNotifications, readAccountNotification } from "../api/office-extra.api";
import { officeKeys } from "../hooks/office-queries";
import { describeOfficeError } from "../model/messages";

const accountNotificationsKey = [...officeKeys.all, "account-notifications"] as const;
const VISIBLE_COUNT = 5;

/** 본인 알림. 알림을 주지 않는 서버에서는 값이 null이다. */
export function useAccountNotifications() {
  return useQuery({
    queryKey: accountNotificationsKey,
    queryFn: ({ signal }) => fetchAccountNotifications(signal),
  });
}

/**
 * 사무소 심사와 참여 결과 알림. 아직 사무소가 없는 사람은 알림함을 열 수 없어 상태 화면에서 함께 보여 준다.
 * 현재 상태는 이 화면의 본문이 기준이다. 알림이 없거나 불러오지 못해도 본문은 그대로 쓸 수 있다.
 */
export function AccountNotifications() {
  const queryClient = useQueryClient();
  const query = useAccountNotifications();
  const read = useMutation({
    retry: false,
    mutationFn: readAccountNotification,
    onSettled: () => queryClient.invalidateQueries({ queryKey: accountNotificationsKey }),
  });
  if (query.isError) {
    return (
      <div className="mt-8 flex flex-col items-start gap-2">
        <FormAlert>
          {describeOfficeError(query.error, "받은 알림을 불러오지 못했습니다.")}
        </FormAlert>
        <Button variant="neutral" size="sm" onClick={() => void query.refetch()}>
          알림 다시 불러오기
        </Button>
      </div>
    );
  }
  // 서버는 25건 단위로만 준다. 상태 화면에는 최근 것만 짧게 보인다.
  const items = (query.data?.items ?? []).slice(0, VISIBLE_COUNT);
  if (items.length === 0) return null;
  return (
    <section
      aria-labelledby="account-notifications-title"
      className="mt-8 flex flex-col gap-3 border-t border-line pt-6 text-left"
    >
      <h2 id="account-notifications-title" className="text-h4 font-semibold text-ink">
        받은 알림
      </h2>
      {read.isError ? (
        <FormAlert>{describeOfficeError(read.error, "읽음으로 바꾸지 못했습니다.")}</FormAlert>
      ) : null}
      <ul aria-label="받은 알림 목록" className="flex flex-col">
        {items.map((item) => (
          <li
            key={item.notificationId}
            className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-2 text-caption text-ink-2">
                <Badge tone={item.read ? "gray" : "blue"} statusGroup={null}>
                  {notificationTypeLabel(item.type)}
                </Badge>
                {formatSeoulDateTime(item.createdAt)}
              </span>
              <span className="break-words text-body text-ink">{item.message}</span>
            </div>
            {item.read ? null : (
              <Button
                variant="ghost"
                size="sm"
                isLoading={read.isPending && read.variables === item.notificationId}
                aria-label={`${notificationTypeLabel(item.type)} 알림 확인`}
                onClick={() => read.mutate(item.notificationId)}
              >
                확인
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
