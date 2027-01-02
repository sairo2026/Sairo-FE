"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Toggle } from "@/shared/components/ui/select-field";
import {
  PUSH_CATEGORIES,
  fetchPushPreferences,
  pushPreferencesKey,
  updatePushPreferences,
} from "../api/push-preferences.api";
import type { PushCategory } from "../api/push-preferences.api";
import { SETTINGS_COPY as COPY, describeSettingsError } from "../model/copy";

const LABEL: Record<PushCategory, { name: string; description: string }> = {
  VISIT: { name: "방문", description: "방문 신청, 확정, 일정 변경" },
  ASSIGNMENT: { name: "업무 배정", description: "담당자가 나로 바뀌었을 때" },
  CONTRACT: {
    name: "계약 일정",
    description: "만기, 중도금, 잔금, 입주일. 오전 9시부터 보냅니다.",
  },
  DATA: { name: "자료 작업", description: "가져오기와 내보내기 결과" },
  SUPPORT: { name: "문의 답변", description: "고객지원 답변이 도착했을 때" },
};

/** 사이로 앱에 오는 알림을 종류별로 끄고 켠다. 아직 휴대폰 알림을 보내지 않는 서버에서는 보이지 않는다. */
export function PushPreferencesCard() {
  const queryClient = useQueryClient();
  const preferences = useQuery({
    queryKey: pushPreferencesKey,
    queryFn: fetchPushPreferences,
    retry: false,
  });
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const save = useMutation({
    mutationFn: updatePushPreferences,
    onMutate: () => {
      setMessage(undefined);
      setError(undefined);
    },
    onSuccess: (categories) => {
      queryClient.setQueryData(pushPreferencesKey, categories);
      setMessage(COPY.saved);
    },
    onError: (caught) => {
      setError(describeSettingsError(caught, "휴대폰 알림 설정을 저장하지 못했습니다."));
      void queryClient.invalidateQueries({ queryKey: pushPreferencesKey });
    },
  });

  if (preferences.isPending || preferences.data === null) return null;
  if (preferences.data === undefined) {
    return (
      <Card title="휴대폰 알림">
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-body text-ink">
            휴대폰 알림 설정을 불러오지 못했습니다.
          </p>
          <Button size="sm" variant="outlined" onClick={() => void preferences.refetch()}>
            다시 불러오기
          </Button>
        </div>
      </Card>
    );
  }
  const categories = preferences.data;
  const shown = PUSH_CATEGORIES.filter((category) => categories[category] !== undefined);
  const on = shown.filter((category) => categories[category]);

  return (
    <Card title="휴대폰 알림">
      <div className="flex flex-col gap-5">
        <p className="text-caption text-ink-2">
          사이로 앱을 설치한 휴대폰에 보내는 알림입니다. 꺼도 사이로의 알림함에는 그대로 남습니다.
        </p>
        {shown.map((category) => {
          const { name, description } = LABEL[category];
          return (
            <div key={category} className="flex items-center justify-between gap-4">
              <div className="flex min-w-0 flex-col">
                <span className="text-body text-ink">{name}</span>
                <span className="text-caption text-ink-2">{description}</span>
              </div>
              <Toggle
                label={`${name} 휴대폰 알림`}
                checked={categories[category] === true}
                disabled={save.isPending}
                onCheckedChange={(value) => save.mutate({ [category]: value })}
              />
            </div>
          );
        })}
        <div>
          <Button
            size="sm"
            variant="outlined"
            disabled={save.isPending || on.length === 0}
            // 다른 기기에서 그사이 켠 종류도 꺼지게 모두 보낸다.
            onClick={() =>
              save.mutate(Object.fromEntries(shown.map((category) => [category, false])))
            }
          >
            선택 알림 모두 끄기
          </Button>
        </div>
        <p className="text-caption text-ink-2">
          사무소 심사와 참여, 보안, 결제, 서비스 안내는 꼭 필요한 알림이라 여기서 끌 수 없습니다.
          모든 휴대폰 알림을 끄려면 휴대폰의 앱 알림 설정에서 꺼 주세요.
        </p>
        {error ? <FormAlert>{error}</FormAlert> : null}
        {message ? (
          <p role="status" className="text-caption font-semibold text-primary">
            {message}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
