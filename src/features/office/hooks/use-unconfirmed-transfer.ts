import { useMemo, useSyncExternalStore } from "react";
import {
  readConfirmedSessionPrincipal,
  subscribeConfirmedSessionPrincipal,
} from "@/shared/session/session-principal";
import {
  parseUnconfirmedTransfer,
  readUnconfirmedTransferRaw,
  subscribeUnconfirmedHandovers,
} from "@/shared/session/unconfirmed-handover";
import type { TransferJob } from "@/shared/session/unconfirmed-handover";

/** 로그인한 계정이 이 구성원의 업무를 골라 넘기다 결과를 확인하지 못한 요청. */
export function useUnconfirmedTransfer(fromMembershipId: number): TransferJob | null {
  const principal = useSyncExternalStore(
    (listener) => subscribeConfirmedSessionPrincipal("member", listener),
    () => readConfirmedSessionPrincipal("member"),
    () => null,
  );
  const raw = useSyncExternalStore(
    subscribeUnconfirmedHandovers,
    () => (principal ? readUnconfirmedTransferRaw(principal, fromMembershipId) : null),
    () => null,
  );
  return useMemo(() => parseUnconfirmedTransfer(raw), [raw]);
}
