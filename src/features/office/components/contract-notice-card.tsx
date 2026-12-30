"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { MutedNote } from "@/shared/components/feedback/page-parts";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { updateContractNoticeTiming } from "../api/contract-notice.api";
import type { ContractNoticeTiming } from "../api/contract-notice.api";
import { officeKeys, useContractNoticeTimings } from "../hooks/office-queries";
import { CONTRACT_NOTICE_PRESETS, formatLeadDays } from "../model/expiry-notice";
import type { LeadDayRule } from "../model/expiry-notice";
import { describeOfficeError, fieldErrorMap } from "../model/messages";
import { LeadDaysEditor } from "./lead-days-editor";

/** 만기 시점은 위의 임대 만기 알림 카드에서만 바꾼다. 같은 값을 두 곳에서 고치지 않게 하기 위해서다. */
const KIND_LABEL: Record<string, string> = {
  INTERIM: "중도금",
  BALANCE: "잔금",
  MOVE_IN: "입주",
};

function ruleOf(item: ContractNoticeTiming, noun: string): LeadDayRule {
  return {
    noun,
    min: 1,
    max: item.maxLeadDays,
    minCount: item.minItems,
    maxCount: item.maxItems,
    presets: CONTRACT_NOTICE_PRESETS,
  };
}

function TimingRow({ item, noun }: { item: ContractNoticeTiming; noun: string }) {
  const queryClient = useQueryClient();
  const { role, isReadOnly } = useOfficeAccess();
  const [isEditing, setIsEditing] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [serverError, setServerError] = useState<string>();
  const save = useMutation({
    mutationFn: (leadDays: number[] | null) => updateContractNoticeTiming(item.kind, leadDays),
    onSuccess: async (saved, leadDays) => {
      queryClient.setQueryData(officeKeys.contractNoticeTimings, saved);
      setIsEditing(false);
      setServerError(undefined);
      setNotice(
        leadDays?.length === 0
          ? `${noun} 알림을 받지 않도록 저장했습니다.`
          : `${noun} 알림 시점을 저장했습니다.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: officeKeys.contractNoticeTimings }),
        queryClient.invalidateQueries({ queryKey: officeKeys.expiryNoticePolicy }),
      ]);
    },
    onError: (caught) =>
      setServerError(
        fieldErrorMap(caught).leadDays ??
          describeOfficeError(caught, "알림 시점을 저장하지 못했습니다. 다시 시도해 주세요."),
      ),
  });
  const canEdit = role === "OWNER" && !isReadOnly;

  function start() {
    setNotice(undefined);
    setServerError(undefined);
  }

  return (
    <li className="flex flex-col gap-3 border-b border-line py-4 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-body font-semibold text-ink">{noun}</h3>
        <Badge tone={item.custom ? "blue" : "gray"} statusGroup={null}>
          {item.custom ? "사용자 지정" : "기본값"}
        </Badge>
        {item.active || item.leadDays.length === 0 ? null : (
          <Badge tone="gray" statusGroup={null}>
            지금은 보내지 않음
          </Badge>
        )}
      </div>
      {isEditing ? (
        <LeadDaysEditor
          rule={ruleOf(item, noun)}
          initial={item.leadDays}
          isPending={save.isPending}
          serverError={serverError}
          onSave={(days) => {
            setServerError(undefined);
            save.mutate(days);
          }}
          onCancel={() => {
            setServerError(undefined);
            setIsEditing(false);
          }}
        />
      ) : (
        <>
          <p className="text-body text-ink">
            {item.leadDays.length > 0 ? formatLeadDays(item.leadDays, noun) : "알림을 받지 않음"}
          </p>
          {notice ? <FormNotice>{notice}</FormNotice> : null}
          {serverError ? <FormAlert>{serverError}</FormAlert> : null}
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outlined"
                size="sm"
                aria-label={`${noun} 알림 시점 변경`}
                onClick={() => {
                  start();
                  setIsEditing(true);
                }}
              >
                변경
              </Button>
              {item.custom ? (
                <Button
                  variant="neutral"
                  size="sm"
                  aria-label={`${noun} 알림 기본값으로 되돌리기`}
                  isLoading={save.isPending}
                  onClick={() => {
                    start();
                    save.mutate(null);
                  }}
                >
                  기본값으로 되돌리기
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </li>
  );
}

/** 중도금·잔금·입주 알림 시점. 서버가 이 기능을 켠 때만 보이고 대표만 바꾼다. */
export function ContractNoticeCard() {
  const { role } = useOfficeAccess();
  const query = useContractNoticeTimings(role === "OWNER" || role === "AGENT");
  if (query.isError) {
    return (
      <Card title="계약 일정 알림">
        <div className="flex flex-col items-start gap-3">
          <FormAlert>
            {describeOfficeError(query.error, "계약 일정 알림 설정을 불러오지 못했습니다.")}
          </FormAlert>
          <Button variant="outlined" size="sm" onClick={() => void query.refetch()}>
            다시 시도
          </Button>
        </div>
      </Card>
    );
  }
  const timings = query.data;
  if (!timings) return null;
  const hasStatutoryNotice = (timings.statutoryDeadlines ?? []).some((item) => item.basisDefined);
  return (
    <Card title="계약 일정 알림" description="중도금·잔금·입주 날짜를 며칠 앞두고 알릴지 정합니다.">
      <div className="flex flex-col gap-4">
        <ul className="flex flex-col">
          {timings.items.map((item) => {
            const noun = KIND_LABEL[item.kind];
            return noun ? <TimingRow key={item.kind} item={item} noun={noun} /> : null;
          })}
        </ul>
        <MutedNote>
          바꾼 날보다 먼저 지나간 시점의 알림은 보내지 않습니다. 임대 만기 알림은 위의 임대 만기
          알림에서 바꿉니다.
        </MutedNote>
        {role === "OWNER" ? null : <MutedNote>알림 시점은 대표만 바꿀 수 있습니다.</MutedNote>}
        <FormNotice announce={false}>
          {hasStatutoryNotice ? "" : "법정 기한 알림은 제공하지 않습니다. "}이 화면의 알림은 일정을
          잊지 않도록 돕는 편의 기능이며 법에 따른 통지를 대신하지 않습니다. 계약 갱신 통지처럼
          법에서 정한 기한은 직접 확인해 주세요.
        </FormNotice>
      </div>
    </Card>
  );
}
