"use client";

import { useListReturnState } from "@/shared/hooks/use-list-return-state";
import { SHARED_CUSTOMERS_DEFAULTS } from "../model/work-scope";
import { SharedCustomersScreen } from "./shared-customers-screen";

const PRIVATE_KEYS = ["keyword"] as const;

/** 공유받은 고객 목록의 조건과 쪽을 방문 기록에 남겨 뒤로 가기에서 되살린다. */
export function SharedCustomersRoute() {
  const { key, restored, save } = useListReturnState({
    path: "/shared-customers",
    defaults: SHARED_CUSTOMERS_DEFAULTS,
    privateKeys: PRIVATE_KEYS,
  });
  return <SharedCustomersScreen key={key} restored={restored} onStateChange={save} />;
}
