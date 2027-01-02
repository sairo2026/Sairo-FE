"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { authContextQueryKey } from "@/shared/session/auth-context-key";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import type { SubscriptionCurrent } from "../api/wire";
import { billingKeys } from "../hooks/billing-queries";
import { isOfOffice } from "./use-office-payment";

/**
 * 구독 조회의 키에는 사무소가 없다. 다른 탭에서 사무소를 바꾼 것을 이 탭이 아직 모르면 그 사무소의 구독이 먼저 올 수 있으므로,
 * 금액·카드·결제 단추를 보이지 않고 접근 상태부터 다시 확인한다.
 */
export function useIsOtherOffice(subscription: SubscriptionCurrent | undefined): boolean {
  const client = useQueryClient();
  const { context } = useOfficeAccess();
  const isOtherOffice =
    subscription !== undefined &&
    typeof context.officeId === "number" &&
    !isOfOffice(subscription, context.officeId);
  useEffect(() => {
    if (isOtherOffice) void client.invalidateQueries({ queryKey: authContextQueryKey });
  }, [client, isOtherOffice]);
  return isOtherOffice;
}

export function OtherOfficeNotice() {
  const client = useQueryClient();
  return (
    <>
      <FormAlert variant="notice">
        지금 로그인한 사무소와 다른 사무소의 구독 정보를 받아 표시하지 않았습니다. 다시 불러온 뒤
        확인해 주세요.
      </FormAlert>
      <div>
        <Button
          variant="outlined"
          onClick={() => {
            void client.invalidateQueries({ queryKey: authContextQueryKey });
            void client.invalidateQueries({ queryKey: billingKeys.subscription });
          }}
        >
          구독 정보 다시 불러오기
        </Button>
      </div>
    </>
  );
}
