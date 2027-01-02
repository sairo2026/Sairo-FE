/**
 * Vercel 운영 빌드를 시작할 때와 마친 직후에 허용 시간을 확인한다. 어느 쪽이든 거절하면 빌드가 실패해 지금 운영 중인
 * 배포가 그대로 남는다. 마친 뒤에도 보는 것은 빌드가 길어져 창이 닫힌 다음 운영 주소가 바뀌는 일을 막기 위해서다.
 * main 병합, 콘솔의 Redeploy, CLI의 --prod처럼 새로 빌드하는 모든 경로에 걸린다. 이미 만든 배포를 빌드 없이
 * 승격하거나 되돌리는 경로는 여기를 지나지 않으므로 공용 배포 게이트의 verify를 직전에 통과해야 한다.
 */
import { pathToFileURL } from "node:url";
import {
  START_REQUIRED_MS,
  SWITCH_REQUIRED_MS,
  agreeOnTime,
  decide,
  formatKst,
} from "./production-window.mjs";

export const CLOCKS = ["https://api.github.com/", "https://vercel.com/"];
const TIMEOUT_MS = 10_000;
// 이번 작업 기간의 목표 마지막 날이다. 판마다 승인은 따로 받는다. 날짜가 바뀌거나 예전 실행을 다시 눌러도 연장하지 않는다.
const RELEASE_END_MS = Date.parse("2027-01-10T08:00:00+09:00");

async function readClock(url, fetchImpl) {
  try {
    const response = await fetchImpl(url, {
      method: "HEAD",
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return Number.NaN;
    return Date.parse(response.headers.get("date") ?? "");
  } catch {
    return Number.NaN;
  }
}

/** 미리보기와 개발 환경이라고 분명히 적힌 빌드만 시간을 보지 않는다. 이 검사는 Vercel 빌드 명령에서만 부르므로 환경이 비어 있어도 거절한다. */
function deployTarget(env) {
  const production = env.VERCEL_ENV === "production";
  // 운영 표시가 서로 다르면 서버의 API 격리와 빌드 판단이 어긋날 수 있다.
  for (const hint of [env.VERCEL_TARGET_ENV, env.NEXT_PUBLIC_VERCEL_ENV]) {
    if (hint !== undefined && (hint === "production") !== production) return "unknown";
  }
  if (production) return "production";
  return ["preview", "development"].includes(env.VERCEL_ENV) ? "other" : "unknown";
}

export async function checkProductionBuild({
  afterBuild = false,
  env = process.env,
  fetchImpl = fetch,
  now = Date.now,
} = {}) {
  const target = deployTarget(env);
  if (target === "other") {
    return { allowed: true, reason: "운영 빌드가 아니라 시간을 확인하지 않습니다." };
  }
  if (target === "unknown") {
    return { allowed: false, reason: "어느 환경에 배포하는 빌드인지 알 수 없습니다." };
  }
  if (
    env.VERCEL_GIT_COMMIT_REF !== "main" ||
    !/^[0-9a-f]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA ?? "")
  ) {
    return { allowed: false, reason: "운영 빌드는 main의 커밋으로만 만듭니다." };
  }
  const remote = await Promise.all(CLOCKS.map((url) => readClock(url, fetchImpl)));
  // 바깥 시계를 읽는 동안 시간이 흐르므로 실행 환경의 시계는 마지막에 읽는다.
  let local;
  try {
    local = now();
  } catch {
    return { allowed: false, reason: "실행 환경의 시각을 확인하지 못했습니다." };
  }
  const time = agreeOnTime(local, remote);
  if (time.ok && time.latestMs >= RELEASE_END_MS) {
    return {
      allowed: false,
      checkedAt: formatKst(time.latestMs),
      reason: "이번 운영 변경 기한이 지났습니다.",
    };
  }
  const decision = decide(time, afterBuild ? SWITCH_REQUIRED_MS : START_REQUIRED_MS);
  return time.ok ? { ...decision, checkedAt: formatKst(time.latestMs) } : decision;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await checkProductionBuild({ afterBuild: process.argv.includes("--after-build") });
  const line = [result.checkedAt, result.reason].filter(Boolean).join(" · ");
  if (result.allowed) {
    console.log(`[production-window] ${line}`);
  } else {
    console.error(`[production-window] 운영 빌드를 거절했습니다. ${line}`);
    process.exitCode = 1;
  }
}
