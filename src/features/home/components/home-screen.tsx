"use client";

import { useEffect, useState } from "react";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { useWorkFeature } from "@/shared/session/work-features";
import { HomeDashboard } from "./home-dashboard";
import { HomeOverview } from "./home-overview";

/** 기능 확인이 이보다 늦으면 기다리지 않고 기존 홈을 연다. */
const FEATURE_WAIT_MS = 1_500;

/**
 * 서버에 홈 한눈에 보기가 있으면 새 홈을, 없거나 확인하지 못하면 기존 홈을 보인다.
 * 두 홈이 각자 다른 조회를 쓰므로 먼저 정한 뒤 하나만 부르고, 보는 중에는 바꾸지 않는다.
 */
export function HomeScreen() {
  const { status } = useWorkFeature("homeOverview");
  const [isLate, setIsLate] = useState(false);
  const [mode, setMode] = useState<"overview" | "classic" | null>(null);
  const decided =
    status === "on" ? "overview" : status === "checking" && !isLate ? null : "classic";
  if (mode === null && decided !== null) setMode(decided);
  useEffect(() => {
    if (mode !== null) return;
    const timer = setTimeout(() => setIsLate(true), FEATURE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [mode]);

  if (mode === null) return <PageSkeleton label="홈 정보를 불러오는 중입니다." />;
  if (mode === "overview") return <HomeOverview onUnavailable={() => setMode("classic")} />;
  return <HomeDashboard />;
}
