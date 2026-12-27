"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import type { QueryState } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  fetchLaunchAvailability,
  type LaunchAvailabilityState,
} from "@/shared/api/launch-availability";
import { ApiError } from "@/shared/api/api-error";
import { isTemporaryFailure, isWithinServerWait } from "@/shared/api/error-kind";
import { ErrorReference } from "./error-reference";
import { FormNotice } from "./form-frame";
import { WaitButton } from "./wait-button";
import { PageSkeleton } from "./skeleton";

type LaunchFeature = keyof LaunchAvailabilityState;

export const LAUNCH_AVAILABILITY_QUERY_KEY = ["public", "launch-availability"] as const;

export function isOfficeAdmissionOpen(
  availability?: Pick<
    QueryState<Pick<LaunchAvailabilityState, "officeAdmission">>,
    "data" | "status" | "fetchStatus"
  >,
) {
  return (
    availability?.status === "success" &&
    availability.fetchStatus === "idle" &&
    availability.data?.officeAdmission === true
  );
}

export const LAUNCH_NOTICE: Record<LaunchFeature, string> = {
  workSharingAvailable: "공동 담당자 설정은 현재 사용할 수 없습니다.",
  buildingLookupAvailable: "건물과 면적은 현재 직접 입력해 주세요.",
  memberSignup: "신규 회원가입을 아직 받지 않습니다. 기존 회원은 로그인할 수 있습니다.",
  officeAdmission:
    "신규 사무소 등록과 소속 신청을 아직 받지 않습니다. 진행 중인 심사와 기존 이용 내역은 확인할 수 있습니다.",
  customerIntake:
    "현재 고객·계약 자료를 등록하거나 수정할 수 없고 데이터 가져오기도 제한됩니다. 기존 자료는 조회할 수 있습니다.",
  customerEmailVerification:
    "고객 이메일 인증번호를 현재 보내지 않습니다. 이메일 인증 없이 이번 방문 가능 시간을 제출할 수 있습니다.",
};

export function useLaunchAvailability({
  enabled = true,
  retryOnMount = true,
}: { enabled?: boolean; retryOnMount?: boolean } = {}) {
  return useQuery({
    queryKey: LAUNCH_AVAILABILITY_QUERY_KEY,
    queryFn: ({ signal }) => fetchLaunchAvailability(signal),
    enabled,
    retry: false,
    // 서버가 기다리라고 한 시간 안에는 화면에 다시 들어와도 확인 요청을 보내지 않는다.
    retryOnMount: (query) => retryOnMount && !isWithinServerWait(query.state),
  });
}

export function useCustomerIntake() {
  const availability = useLaunchAvailability();
  const allowed = !availability.isError && availability.data?.customerIntake === true;
  return {
    allowed,
    /** 서버 확인이 끝나기 전. 이 동안의 안내 문구는 확인이 끝나면 사라지거나 바뀌어 아래 내용을 밀어낸다. */
    isPending: availability.isPending,
    notice: availability.isPending
      ? "자료 입력 가능 범위를 확인하고 있습니다."
      : availability.isError
        ? "자료 입력 가능 범위를 확인하지 못했습니다. 잠시 후 다시 확인해 주세요."
        : allowed
          ? undefined
          : LAUNCH_NOTICE.customerIntake,
  };
}

export function LaunchAvailability({
  feature,
  children,
  back,
  unavailableDetails,
  withinMain = false,
}: {
  feature: LaunchFeature;
  children: ReactNode;
  back: { href: string; label: string };
  unavailableDetails?: ReactNode;
  withinMain?: boolean;
}) {
  const availability = useLaunchAvailability();
  const Area = withinMain ? "section" : "main";
  if (availability.isPending) {
    return (
      <Area>
        <PageSkeleton label="서비스 이용 가능 범위를 확인하는 중입니다." />
      </Area>
    );
  }
  if (!availability.isError && availability.data?.[feature]) return <>{children}</>;
  // 이미 이용 가능을 확인한 뒤 다시 확인하다 일시 오류가 났다면 화면(작성 중인 입력 포함)을 유지한다.
  // 저장 가능 여부는 서버가 요청마다 다시 판정한다.
  if (
    availability.isError &&
    availability.data?.[feature] &&
    isTemporaryFailure(availability.error)
  ) {
    return <>{children}</>;
  }

  return (
    <LaunchUnavailable
      feature={feature}
      failed={availability.isError}
      error={availability.error}
      back={back}
      withinMain={withinMain}
      details={unavailableDetails}
      retry={
        availability.isError &&
        !(availability.error instanceof ApiError && availability.error.retryable === false) ? (
          <WaitButton
            variant="ghost"
            waitSeconds={waitSecondsOf(availability.error)}
            error={availability.error}
            busy={availability.isFetching}
            label="다시 확인"
            busyLabel="확인하는 중"
            onClick={() => void availability.refetch()}
          />
        ) : undefined
      }
    />
  );
}

/** 서버가 알려 준 대기 시간(초). 상태와 관계없이 값이 있으면 따른다. 없으면 0. */
function waitSecondsOf(error: unknown): number {
  return error instanceof ApiError ? (error.retryAfterSeconds ?? 0) : 0;
}

export function LaunchUnavailable({
  feature,
  failed,
  error,
  back,
  withinMain,
  details,
  retry,
}: {
  feature: LaunchFeature;
  failed: boolean;
  /** 확인에 실패한 이유. 있으면 문의에 쓸 오류 참조번호를 보인다. */
  error?: unknown;
  back: { href: string; label: string };
  withinMain?: boolean;
  details?: ReactNode;
  retry?: ReactNode;
}) {
  const Area = withinMain ? "section" : "main";
  return (
    <Area
      className="mx-auto my-8 flex w-full max-w-xl flex-col gap-4 rounded-card-flat border border-line bg-white p-6"
      aria-labelledby="launch-availability-title"
    >
      <h1 id="launch-availability-title" className="text-h1 font-bold text-ink">
        서비스 이용 안내
      </h1>
      <FormNotice>
        {failed
          ? error instanceof ApiError && error.retryable === false
            ? "이용 가능 범위를 확인하지 못했습니다. 계속되면 오류 참조번호와 함께 문의해 주세요."
            : "이용 가능 범위를 확인하지 못했습니다. 잠시 후 다시 확인해 주세요."
          : LAUNCH_NOTICE[feature]}
      </FormNotice>
      {failed && error instanceof ApiError ? <ErrorReference traceId={error.traceId} /> : null}
      {details}
      <div className="flex flex-wrap items-center gap-4">
        <Link href={back.href} className="font-semibold text-primary clickable-link">
          {back.label}
        </Link>
        {retry}
      </div>
    </Area>
  );
}
