import { useMemo, useSyncExternalStore } from "react";
import {
  readConfirmedSessionPrincipal,
  subscribeConfirmedSessionPrincipal,
} from "@/shared/session/session-principal";
import {
  hasAnyUnconfirmedHandover,
  parseUnconfirmedHandover,
  readUnconfirmedHandoverRaw,
  subscribeUnconfirmedHandovers,
} from "@/shared/session/unconfirmed-handover";

const subscribeMember = (listener: () => void) =>
  subscribeConfirmedSessionPrincipal("member", listener);

/** 로그인한 계정이 이 구성원에게 보냈고 아직 결과를 모르는 인계. */
export function useUnconfirmedHandover(membershipId: number) {
  const principal = useSyncExternalStore(
    subscribeMember,
    () => readConfirmedSessionPrincipal("member"),
    () => null,
  );
  const raw = useSyncExternalStore(
    subscribeUnconfirmedHandovers,
    () => (principal ? readUnconfirmedHandoverRaw(principal, membershipId) : null),
    () => null,
  );
  const hasAny = useSyncExternalStore(
    subscribeUnconfirmedHandovers,
    () => hasAnyUnconfirmedHandover(membershipId),
    () => false,
  );
  const stored = useMemo(() => parseUnconfirmedHandover(raw), [raw]);
  return {
    stored,
    /** 미확인 인계가 남아 있는데 누구의 것인지 아직 확인하지 못했다. */
    isAccountUnknown: principal === null && hasAny,
  };
}
