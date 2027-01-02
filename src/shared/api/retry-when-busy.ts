import { ApiError, ApiNetworkError } from "@/shared/api/client";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";

type Scope = Parameters<typeof readTabPrincipalEpoch>[0];

/** 쉬는 시간만 센 값이다. 서버가 자리를 기다리며 응답을 붙잡는 시간은 들어 있지 않다. 이만큼 기다려도 자리가 나지 않으면 멈추고 사용자에게 알린다. 받은 조각은 서버에 남아 다시 올리면 이어진다. */
const MAX_WAIT_SECONDS = 120;

/** 조회를 다시 보낼 때의 기준. failureCount는 이번 오류 앞에 이미 기다린 횟수다. */
export function canWaitWhenBusy(failureCount: number, error: unknown): boolean {
  const seconds = busySeconds(error);
  return seconds !== undefined && (failureCount + 1) * seconds <= MAX_WAIT_SECONDS;
}

/** 자리가 없다는 429가 알려 준 기다릴 시간(초). 시간이 없거나 다른 오류면 undefined다. */
export function busySeconds(error: unknown): number | undefined {
  return (
    (error instanceof ApiError && error.status === 429 && error.retryAfterSeconds) || undefined
  );
}

/**
 * 나눠 올린 파일의 조각과 마지막 제출, 묶음 실행 전의 미리보기 확인에만 쓴다. 동시에 처리하는 수가 찼을 때의 429는 아무것도 저장하지 않으므로 서버가 알려 준
 * 시간만큼 기다려 같은 요청을 다시 보낸다. 기다릴 시간이 없는 429와 그 밖의 오류는 그대로 돌려준다.
 */
export async function retryWhenBusy<T>(scope: Scope, send: () => Promise<T>): Promise<T> {
  const epoch = readTabPrincipalEpoch(scope);
  let waited = 0;
  for (;;) {
    try {
      return await send();
    } catch (error) {
      const seconds = busySeconds(error);
      if (!seconds || waited + seconds > MAX_WAIT_SECONDS) throw error;
      waited += seconds;
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      // 기다리는 사이 계정이 바뀌었으면 이전 계정의 요청을 새 계정으로 보내지 않는다.
      if (readTabPrincipalEpoch(scope) !== epoch) throw new ApiNetworkError("aborted");
    }
  }
}
