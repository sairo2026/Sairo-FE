"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { SelectField } from "@/shared/components/ui/select-field";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import {
  deleteDemandCondition,
  endDemandCondition,
  reopenDemandCondition,
} from "../api/customer.api";
import type { CustomerDetail } from "../api/wire";
import { customerKeys } from "../hooks/customer-queries";
import { DEMAND_END_REASON_LABEL } from "../model/labels";
import { describeCustomerError, isApiCode } from "../model/messages";

type Condition = CustomerDetail["demandConditions"][number];
type Action = "end" | "reopen" | "delete";

const DONE: Record<Action, string> = {
  end: "희망조건을 끝냈습니다. 추천에서는 빠지고 고객 상세에는 남아 있습니다.",
  reopen: "희망조건을 다시 열었습니다.",
  delete: "희망조건을 삭제했습니다.",
};

const FAILED: Record<Action, string> = {
  end: "희망조건을 끝내지 못했습니다.",
  reopen: "희망조건을 다시 열지 못했습니다.",
  delete: "희망조건을 삭제하지 못했습니다.",
};

/** 희망조건 끝내기·다시 열기·삭제. 끝내기와 삭제는 서버가 할 수 있다고 알려 준 조건에서만 보인다. */
export function DemandConditionActions({
  condition,
  onNotice,
}: {
  condition: Condition;
  onNotice: (message: string) => void;
}) {
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState<"end" | "delete" | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const isEnded = Boolean(condition.endedAt);
  const canClose = condition.endSupported === true;

  const change = useMutation({
    mutationFn: async (action: Action) => {
      const { conditionId, version } = condition;
      if (action === "end") await endDemandCondition(conditionId, reason, version);
      else if (action === "reopen") await reopenDemandCondition(conditionId, version);
      else await deleteDemandCondition(conditionId, version);
    },
    onMutate: () => setError(undefined),
    onSuccess: async (_, action) => {
      // 목록을 새로 받으면 이 카드가 사라지거나 바뀌므로 안내는 먼저 바깥에 남긴다.
      onNotice(DONE[action]);
      setAsking(null);
      setReason("");
      await queryClient.invalidateQueries({ queryKey: customerKeys.all });
    },
    onError: async (caught, action) => {
      setAsking(null);
      const isUnknown = isWriteOutcomeUnknown(caught);
      setError(
        isUnknown
          ? "처리 결과를 확인하지 못했습니다. 최신 희망조건을 확인한 뒤 필요하면 다시 시도해 주세요."
          : describeCustomerError(caught, FAILED[action]),
      );
      if (isUnknown || isApiCode(caught, "VERSION_CONFLICT")) {
        await queryClient.invalidateQueries({ queryKey: customerKeys.all });
      }
    },
  });

  if (!isEnded && !canClose) return null;
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <div className="flex flex-wrap gap-2">
        {isEnded ? (
          <Button
            variant="outlined"
            size="sm"
            isLoading={change.isPending && change.variables === "reopen"}
            disabled={change.isPending}
            onClick={() => change.mutate("reopen")}
          >
            희망조건 다시 열기
          </Button>
        ) : (
          <Button
            variant="outlined"
            size="sm"
            disabled={change.isPending}
            onClick={() => setAsking("end")}
          >
            희망조건 끝내기
          </Button>
        )}
        {canClose ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={change.isPending}
            onClick={() => setAsking("delete")}
          >
            희망조건 삭제
          </Button>
        ) : null}
      </div>
      {error ? <FormAlert>{error}</FormAlert> : null}
      <ConfirmDialog
        isOpen={asking === "end"}
        title="희망조건 끝내기"
        message={
          <div className="flex flex-col gap-4">
            <p>끝낸 조건은 매물 추천에서 빠집니다. 고객 상세에는 남아 있고 다시 열 수 있습니다.</p>
            <SelectField
              label="끝내는 까닭"
              value={reason}
              options={[
                { value: "", label: "선택해 주세요" },
                ...Object.entries(DEMAND_END_REASON_LABEL).map(([value, label]) => ({
                  value,
                  label,
                })),
              ]}
              onValueChange={setReason}
            />
          </div>
        }
        confirmLabel="끝내기"
        isPending={change.isPending}
        confirmDisabled={reason === ""}
        onConfirm={() => change.mutate("end")}
        onCancel={() => setAsking(null)}
      />
      <ConfirmDialog
        isOpen={asking === "delete"}
        title="희망조건 삭제"
        message="삭제한 희망조건은 되살릴 수 없습니다. 기록으로 남기려면 삭제하지 말고 끝내기를 사용해 주세요."
        confirmLabel="삭제"
        isPending={change.isPending}
        onConfirm={() => change.mutate("delete")}
        onCancel={() => setAsking(null)}
      />
    </div>
  );
}
