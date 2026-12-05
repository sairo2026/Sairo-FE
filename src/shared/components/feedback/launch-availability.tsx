"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import type { QueryState } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { z } from "zod";
import { apiFetch } from "@/shared/api/client";
import { FormNotice } from "./form-frame";
import { PageSkeleton } from "./skeleton";
import { Button } from "../ui/button";

const schema = z.object({
  memberSignup: z.boolean(),
  officeAdmission: z.boolean(),
  customerIntake: z.boolean(),
  customerEmailVerification: z.boolean(),
});

type LaunchFeature = keyof z.infer<typeof schema>;

export const LAUNCH_AVAILABILITY_QUERY_KEY = ["public", "launch-availability"] as const;

export function isOfficeAdmissionOpen(
  availability?: Pick<
    QueryState<Pick<z.infer<typeof schema>, "officeAdmission">>,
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
  memberSignup: "신규 회원가입을 아직 받지 않습니다. 기존 회원은 로그인할 수 있습니다.",
  officeAdmission:
    "신규 사무소 등록과 소속 신청을 아직 받지 않습니다. 진행 중인 심사와 기존 이용 내역은 확인할 수 있습니다.",
  customerIntake:
    "현재 고객·계약 자료를 등록하거나 수정할 수 없고 데이터 가져오기도 제한됩니다. 기존 자료는 조회할 수 있습니다.",
  customerEmailVerification:
    "고객 이메일 인증번호를 현재 보내지 않습니다. 이메일 인증 없이 이번 방문 가능 시간을 제출할 수 있습니다.",
};

export function useLaunchAvailability({ retryOnMount = true }: { retryOnMount?: boolean } = {}) {
  return useQuery({
    queryKey: LAUNCH_AVAILABILITY_QUERY_KEY,
    queryFn: () =>
      apiFetch("/api/public/launch-availability", {
        schema,
        cache: "no-store",
        skipAuthEvents: true,
        timeoutMs: 5000,
        retry: false,
      }),
    retry: false,
    retryOnMount,
  });
}

export function useCustomerIntake() {
  const availability = useLaunchAvailability();
  const allowed = !availability.isError && availability.data?.customerIntake === true;
  return {
    allowed,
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

  return (
    <Area
      className="mx-auto my-8 flex w-full max-w-xl flex-col gap-4 rounded-card-flat border border-line bg-white p-6"
      aria-labelledby="launch-availability-title"
    >
      <h1 id="launch-availability-title" className="text-h1 font-bold text-ink">
        서비스 이용 안내
      </h1>
      <FormNotice>
        {availability.isError
          ? "이용 가능 범위를 확인하지 못했습니다. 잠시 후 다시 확인해 주세요."
          : LAUNCH_NOTICE[feature]}
      </FormNotice>
      {unavailableDetails}
      <div className="flex flex-wrap items-center gap-4">
        <Link href={back.href} className="font-semibold text-primary clickable-link">
          {back.label}
        </Link>
        {availability.isError ? (
          <Button variant="ghost" size="sm" onClick={() => void availability.refetch()}>
            다시 확인
          </Button>
        ) : null}
      </div>
    </Area>
  );
}
