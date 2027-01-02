import { ApiError, ApiNetworkError } from "@/shared/api/client";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";

type Scope = Parameters<typeof readTabPrincipalEpoch>[0];

/** 이만큼 기다려도 자리가 나지 않으면 멈추고 사용자에게 알린다. 받은 조각은 서버에 남아 다시 올리면 이어진다. */
const MAX_WAIT_SECONDS = 120;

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
      const seconds =
        error instanceof ApiError && error.status === 429 ? error.retryAfterSeconds : undefined;
      if (!seconds || waited + seconds > MAX_WAIT_SECONDS) throw error;
      waited += seconds;
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      // 기다리는 사이 계정이 바뀌었으면 이전 계정의 요청을 새 계정으로 보내지 않는다.
      if (readTabPrincipalEpoch(scope) !== epoch) throw new ApiNetworkError("aborted");
    }
  }
}
