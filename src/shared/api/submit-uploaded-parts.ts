import { z } from "zod";
import { ApiError, ApiNetworkError, apiFetch } from "@/shared/api/client";
import { retryWhenBusy } from "@/shared/api/retry-when-busy";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";

type Scope = Parameters<typeof readTabPrincipalEpoch>[0];

const StatusSchema = z.object({ status: z.string() });

/**
 * 나눠 올린 파일의 마지막 제출. 응답을 받지 못하면 같은 번호로 한 번 더 제출한다. 서버는 번호마다 한 번만 저장하며, 앞선 제출을
 * 처리하는 중이면 429, 이미 끝냈으면 409를 준다. 409일 때 모든 번호가 완료 상태이면 저장된 것이므로 성공으로 끝낸다.
 * 이때는 제출 응답이 없어 undefined를 돌려주며, 화면은 목록을 다시 읽어 결과를 보인다.
 */
export async function submitUploadedParts<T>(
  scope: Scope,
  uploadPaths: string[],
  submit: () => Promise<T>,
): Promise<T | undefined> {
  const epoch = readTabPrincipalEpoch(scope);
  const checkSession = () => {
    if (readTabPrincipalEpoch(scope) !== epoch) throw new ApiNetworkError("aborted");
  };
  try {
    return await retryWhenBusy(scope, submit);
  } catch (error) {
    const aborted = error instanceof ApiNetworkError && error.kind === "aborted";
    if (aborted || !isWriteOutcomeUnknown(error)) throw error;
  }
  checkSession();
  try {
    return await retryWhenBusy(scope, submit);
  } catch (error) {
    checkSession();
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    for (const path of uploadPaths) {
      const { status } = await apiFetch(path, { schema: StatusSchema, cache: "no-store" });
      checkSession();
      if (status !== "COMPLETED") throw error;
    }
    return undefined;
  }
}
