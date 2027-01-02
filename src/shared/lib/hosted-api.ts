// 배포용 미리보기는 합성 응답만 사용한다. 로컬과 별도의 격리 CI는 Vercel 배포 환경이 아니다.
export function isolateHostedApi(env: NodeJS.ProcessEnv): boolean {
  const hosted =
    env.VERCEL !== undefined || env.VERCEL_ENV !== undefined || env.VERCEL_TARGET_ENV !== undefined;
  if (!hosted) return env.NEXT_PUBLIC_VERCEL_ENV !== undefined;
  return (
    env.VERCEL_ENV !== "production" ||
    (env.NEXT_PUBLIC_VERCEL_ENV !== undefined && env.NEXT_PUBLIC_VERCEL_ENV !== "production") ||
    (env.VERCEL_TARGET_ENV !== undefined && env.VERCEL_TARGET_ENV !== "production")
  );
}
