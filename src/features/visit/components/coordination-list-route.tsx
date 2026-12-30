"use client";

import { useSearchParams } from "next/navigation";
import { useListReturnState } from "@/shared/hooks/use-list-return-state";
import { parseIdParam, parseStatusParam } from "../model/visit-routes";
import { COORDINATION_LIST_DEFAULTS, CoordinationListScreen } from "./coordination-list-screen";

/** 방문 조율 목록의 상태와 쪽을 방문 기록에 남겨 뒤로 가기에서 되살린다. 고객 번호는 들어온 주소의 값을 그대로 쓰되, 다른 계정이나 사무소가 남긴 주소면 버린다. */
export function CoordinationListRoute() {
  const linkedCustomerId = parseIdParam(useSearchParams().getAll("customerId"));
  const { key, restored, isDiscarded, save } = useListReturnState({
    path: "/coordinations",
    defaults: COORDINATION_LIST_DEFAULTS,
  });
  return (
    <CoordinationListScreen
      key={key}
      initialStatus={parseStatusParam(restored.status)}
      initialPage={restored.page}
      initialSize={restored.size}
      customerId={isDiscarded ? undefined : linkedCustomerId}
      onStateChange={save}
    />
  );
}
