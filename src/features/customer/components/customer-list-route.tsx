"use client";

import { useListReturnState } from "@/shared/hooks/use-list-return-state";
import { CUSTOMER_LIST_DEFAULTS, CustomerListScreen } from "./customer-list-screen";

const PRIVATE_KEYS = ["keyword", "place", "region", "trail"] as const;

/** 고객 목록의 조건과 쪽을 방문 기록에 남겨 뒤로 가기에서 되살린다. */
export function CustomerListRoute() {
  const { key, restored, save } = useListReturnState({
    path: "/customers",
    defaults: CUSTOMER_LIST_DEFAULTS,
    privateKeys: PRIVATE_KEYS,
  });
  return <CustomerListScreen key={key} restored={restored} onStateChange={save} />;
}
