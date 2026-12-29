"use client";

import { useQuery } from "@tanstack/react-query";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { useWorkFeature } from "@/shared/session/work-features";
import {
  fetchExportEvents,
  fetchExportSchedule,
  fetchExportSummary,
} from "../api/export-options.api";
import { exportKeys } from "./support-queries";

/** summary가 null이면 서버에 기능이 없거나 아직 모르는 상태이며, 화면은 기본 내보내기만 보인다. */
export function useExportOptions() {
  const { context, role } = useOfficeAccess();
  const feature = useWorkFeature("exportSummary");
  const canExport = role === "OWNER" || role === "AGENT";
  const isOn = canExport && feature.status === "on";
  const query = useQuery({
    queryKey: [...exportKeys.summary, context.officeId, role, readTabPrincipalEpoch("member")],
    queryFn: ({ signal }) => fetchExportSummary(signal),
    enabled: isOn,
  });
  const hasFeatureFailed = canExport && feature.status === "failed";
  return {
    summary: isOn ? (query.data ?? null) : null,
    hasFailed: hasFeatureFailed || (query.data === undefined && query.isError && !query.isFetching),
    retry: () => (hasFeatureFailed ? feature.retry() : void query.refetch()),
  };
}

/** 정기 내보내기는 대표만 본다. isOn이 false면 서버에 기능이 없거나 꺼져 있다. */
export function useExportSchedule() {
  const { context, role } = useOfficeAccess();
  const feature = useWorkFeature("exportSchedule");
  const isOn = role === "OWNER" && feature.status === "on";
  const queryKey = [...exportKeys.schedule, context.officeId, readTabPrincipalEpoch("member")];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchExportSchedule(signal),
    enabled: isOn,
  });
  return { isOn: isOn && query.data !== null, query, queryKey };
}

export function useExportEvents(exportId: number) {
  return useQuery({
    queryKey: exportKeys.events(exportId),
    queryFn: () => fetchExportEvents(exportId),
  });
}

/** 결제 제한 중에도 자료는 내보낼 수 있다. 그 밖의 읽기 전용 상태에서는 만들 수 없다. */
export function useExportRestricted(): boolean {
  const { context, isReadOnly } = useOfficeAccess();
  return isReadOnly && context.accessCondition !== "PAYMENT_OVERDUE";
}
