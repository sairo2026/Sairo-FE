"use client";

import type { ReactNode } from "react";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { useWorkFeature } from "@/shared/session/work-features";
import type { WorkFeature } from "@/shared/session/work-features";
import { ErrorScreen } from "./error-screen";
import { PageSkeleton } from "./skeleton";

/** 서버가 제공하는 기능일 때만 화면을 연다. 제공하지 않는 서버에서는 없는 화면과 같게 보인다. */
export function WorkFeatureGate({
  feature,
  children,
}: {
  feature: WorkFeature;
  children: ReactNode;
}) {
  const { status, error, retry } = useWorkFeature(feature);
  if (status === "on") return <>{children}</>;
  if (status === "checking") return <PageSkeleton label="이용할 수 있는지 확인하는 중입니다." />;
  if (status === "failed") {
    return <ErrorScreen kind={toErrorScreenKind(error)} error={error} onRetry={retry} />;
  }
  return <ErrorScreen kind="not-found" />;
}
