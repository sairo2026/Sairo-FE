"use client";

import { useListReturnState } from "@/shared/hooks/use-list-return-state";
import { PROPERTY_LIST_DEFAULTS, PropertyListScreen } from "./property-list-screen";

const PRIVATE_KEYS = ["keyword", "region", "place"] as const;

/** 매물 목록의 조건과 쪽을 방문 기록에 남겨 뒤로 가기에서 되살린다. */
export function PropertyListRoute() {
  const { key, restored, save } = useListReturnState({
    path: "/properties",
    defaults: PROPERTY_LIST_DEFAULTS,
    privateKeys: PRIVATE_KEYS,
  });
  return <PropertyListScreen key={key} restored={restored} onStateChange={save} />;
}
