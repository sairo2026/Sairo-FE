/**
 * Vercel 운영 빌드가 시작될 때 허용 시간을 다시 확인한다. 거절하면 빌드가 실패해 지금 운영 중인 배포가 그대로 남는다.
 * main 병합, 콘솔의 Redeploy, CLI의 --prod처럼 새로 빌드하는 모든 경로에 걸린다. 이미 만든 배포를 빌드 없이
 * 승격하거나 되돌리는 경로는 여기를 지나지 않는다.
 */
import { pathToFileURL } from "node:url";
import { agreeOnTime, decide, formatKst } from "./production-window.mjs";

export const CLOCKS = ["https://api.github.com/", "https://vercel.com/"];
const TIMEOUT_MS = 10_000;

async function readClock(url, fetchImpl) {
  try {
    const response = await fetchImpl(url, {
      method: "HEAD",
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return Date.parse(response.headers.get("date") ?? "");
  } catch {
    return Number.NaN;
  }
}

export async function checkProductionBuild({
  env = process.env,
  fetchImpl = fetch,
  now = Date.now,
} = {}) {
  if (env.VERCEL_ENV !== "production") {
    return { allowed: true, reason: "운영 빌드가 아니라 시간을 확인하지 않습니다." };
  }
  if (
    env.VERCEL_GIT_COMMIT_REF !== "main" ||
    !/^[0-9a-f]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA ?? "")
  ) {
    return { allowed: false, reason: "운영 빌드는 main의 커밋으로만 만듭니다." };
  }
  const remote = await Promise.all(CLOCKS.map((url) => readClock(url, fetchImpl)));
  // 바깥 시계를 읽는 동안 시간이 흐르므로 실행 환경의 시계는 마지막에 읽는다.
  const time = agreeOnTime(now(), remote);
  const decision = decide(time);
  return time.ok ? { ...decision, checkedAt: formatKst(time.latestMs) } : decision;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await checkProductionBuild();
  const line = [result.checkedAt, result.reason].filter(Boolean).join(" · ");
  if (result.allowed) {
    console.log(`[production-window] ${line}`);
  } else {
    console.error(`[production-window] 운영 빌드를 거절했습니다. ${line}`);
    process.exitCode = 1;
  }
}
