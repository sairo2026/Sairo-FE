"use client";

import { useQuery } from "@tanstack/react-query";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  fetchExportEvents,
  fetchExportSchedule,
  fetchExportSummary,
} from "../api/export-options.api";
import { exportKeys, useExportScope } from "./support-queries";

/**
 * 첫 답이 왔는지. 실패도 답으로 본다. 다시 물을 때 failureCount는 0으로 돌아가므로,
 * 그것만 보면 실패 안내가 나왔다 사라지기를 되풀이한다. 그래서 지금까지의 실패 횟수도 함께 본다.
 */
function hasAnswer(query: {
  data: unknown;
  failureCount: number;
  errorUpdateCount: number;
}): boolean {
  return query.data !== undefined || query.failureCount > 0 || query.errorUpdateCount > 0;
}

/** summary가 null이면 서버에 기능이 없거나 아직 모르는 상태이며, 화면은 기본 내보내기만 보인다. */
export function useExportOptions() {
  const { role } = useOfficeAccess();
  const scope = useExportScope();
  // 서버는 이 기능의 이름을 따로 알려 주지 않는다. 직접 물어 없다고 답하면(null) 없는 서버로 본다.
  const isOn = role === "OWNER" || role === "AGENT";
  const query = useQuery({
    queryKey: [...exportKeys.summary, ...scope],
    queryFn: ({ signal }) => fetchExportSummary(signal),
    enabled: isOn,
  });
  return {
    /** 없다고 답하지 않았으면 참이다. 읽지 못했을 때도 참이며 아직 묻는 중에는 거짓이다. */
    isOffered: isOn && hasAnswer(query) && query.data !== null,
    summary: isOn ? (query.data ?? null) : null,
    hasFailed: isOn && query.data === undefined && query.isError && !query.isFetching,
    retry: () => void query.refetch(),
  };
}

/** 정기 내보내기는 대표만 본다. isOn이 false면 서버에 기능이 없거나 꺼져 있다. */
export function useExportSchedule() {
  const { role } = useOfficeAccess();
  const scope = useExportScope();
  const isOn = role === "OWNER";
  const queryKey = [...exportKeys.schedule, ...scope];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchExportSchedule(signal),
    enabled: isOn,
  });
  return { isOn: isOn && hasAnswer(query) && query.data !== null, query, queryKey };
}

export function useExportEvents(exportId: number) {
  const scope = useExportScope();
  return useQuery({
    queryKey: [...exportKeys.events(exportId), ...scope],
    queryFn: () => fetchExportEvents(exportId),
  });
}

/** 결제 제한 중에도 자료는 내보낼 수 있다. 그 밖의 읽기 전용 상태에서는 만들 수 없다. */
export function useExportRestricted(): boolean {
  const { context, isReadOnly } = useOfficeAccess();
  return isReadOnly && context.accessCondition !== "PAYMENT_OVERDUE";
}
