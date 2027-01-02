"use client";

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError, apiFetch } from "@/shared/api/client";
import { useOptionalOfficeAccess } from "./office-access-context";
import { readTabPrincipalEpoch } from "./session-principal";

/** 서버가 제공 여부를 알려 주는 업무 기능. 서버가 새 기능을 더하면 여기에 이름만 더한다. */
export const WORK_FEATURES = [
  "quickRecords",
  "unclassifiedProperty",
  "calendarRange",
  "customerTimeline",
  "homeOverview",
  "viewPreferences",
  "listFilters",
  "handoverPreview",
  "openTasks",
  "inquiryStatus",
  "recordScope",
  "assignedEditOnly",
  "recommendationReasons",
  "propertyFieldSearch",
  "contactDetails",
  "contactDates",
  "homeRecontact",
  "taskImportance",
  "matchExclusion",
  "taskDetail",
  "deletionEffects",
  "coverPhoto",
  "propertyBuildingName",
] as const;

export type WorkFeature = (typeof WORK_FEATURES)[number];
export type WorkFeatures = Partial<Record<WorkFeature, boolean>> & {
  myRecordScope?: "ALL" | "ASSIGNED_AND_SHARED" | "UNKNOWN";
};

const WorkFeaturesSchema = z.record(z.string(), z.unknown());

export const workFeaturesKey = ["office", "work-features"] as const;

const FRESH_MS = 5 * 60_000;

/**
 * 이 서버가 제공하는 업무 기능. 404는 기능이 없는 이전 서버이므로 오류가 아니라 '모두 없음'으로 본다.
 * 어느 화면에서나 부르는 보조 조회라 실패해도 로그인 만료 같은 전역 처리를 일으키지 않는다.
 */
export async function fetchWorkFeatures(signal?: AbortSignal): Promise<WorkFeatures> {
  try {
    const body = await apiFetch("/api/work/features", {
      schema: WorkFeaturesSchema,
      signal,
      // 직원의 수정 단추가 이 답에 달려 있어 잠깐의 실패로 사라지지 않게 다른 조회처럼 다시 묻는다.
      retry: { onTimeout: false },
      skipAuthEvents: true,
      skipStepUp: true,
    });
    const features: WorkFeatures = Object.fromEntries(
      WORK_FEATURES.map((name) => [name, body[name] === true]),
    );
    if ("myRecordScope" in body) {
      const scope = body.myRecordScope;
      features.myRecordScope =
        scope === "ALL" || scope === "ASSIGNED_AND_SHARED" ? scope : "UNKNOWN";
    }
    return features;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return {};
    throw error;
  }
}

/** on이 아니면 기능을 보이지 않는다. failed는 확인하지 못한 것이며 기능이 없다는 뜻이 아니다. */
export type WorkFeatureStatus = "on" | "off" | "checking" | "failed";

/**
 * 업무 기능 제공 여부. 업무를 볼 수 있는 승인 구성원일 때만 묻는다.
 * 메뉴와 버튼은 status가 on일 때만 보이고, 조회가 끝나지 않았거나 실패해도 다른 화면을 막지 않는다.
 */
export function useWorkFeature(feature: WorkFeature) {
  const access = useOptionalOfficeAccess();
  const context = access?.context;
  const role = access?.role ?? null;
  const officeId = context?.officeId ?? null;
  const enabled =
    role !== null &&
    officeId !== null &&
    context?.reconsentRequired !== true &&
    (context?.accessCondition === "ACTIVE" || context?.accessCondition === "PAYMENT_OVERDUE");
  const query = useQuery({
    queryKey: [...workFeaturesKey, officeId, role, readTabPrincipalEpoch("member")],
    queryFn: ({ signal }) => fetchWorkFeatures(signal),
    enabled,
    staleTime: FRESH_MS,
  });
  const status: WorkFeatureStatus = !enabled
    ? "off"
    : query.data !== undefined
      ? query.data[feature] === true
        ? "on"
        : "off"
      : query.isError && !query.isFetching
        ? "failed"
        : "checking";
  return {
    status,
    error: query.error,
    retry: () => void query.refetch(),
    myRecordScope: enabled ? query.data?.myRecordScope : undefined,
    refreshing: enabled && query.isFetching,
  };
}
