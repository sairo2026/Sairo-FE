import { z } from "zod";
import { ApiError, ApiNetworkError, apiFetch } from "@/shared/api/client";
import { retryWhenBusy } from "@/shared/api/retry-when-busy";
import { isDecidedRejection, isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";

type Scope = Parameters<typeof readTabPrincipalEpoch>[0];

const StatusSchema = z.object({ status: z.string() });
/** 서버는 증빙을 저장한 뒤 번호를 하나씩 완료로 바꾼다. 그 사이에 읽으면 아직 올리는 중으로 보여 잠시 뒤 다시 읽는다. */
const STATUS_READS = 4;
const STATUS_WAIT_MS = 2_000;

/**
 * 나눠 올린 파일의 마지막 제출. 응답을 받지 못하면 같은 번호로 한 번 더 제출한다. 서버는 번호마다 한 번만 저장하며, 앞선 제출을
 * 처리하는 중이면 429, 이미 끝냈으면 409를 준다. 409일 때 모든 번호가 완료 상태이면 저장된 것이므로 성공으로 끝낸다.
 * 이때는 제출 응답이 없어 undefined를 돌려주며, 화면은 목록을 다시 읽어 결과를 보인다. 첫 제출이 저장됐는지 끝내 알 수 없으면
 * 거절이 아니라 처음의 '결과를 모르는' 오류를 돌려준다.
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
  let unknown: unknown;
  try {
    return await retryWhenBusy(scope, submit);
  } catch (error) {
    const aborted = error instanceof ApiNetworkError && error.kind === "aborted";
    if (aborted || !isWriteOutcomeUnknown(error)) throw error;
    unknown = error;
  }
  checkSession();
  try {
    return await retryWhenBusy(scope, submit);
  } catch (error) {
    checkSession();
    if (!isDecidedRejection(error)) throw unknown;
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    for (let read = 1; ; read += 1) {
      const states = await readStates(uploadPaths).catch(() => {
        throw unknown;
      });
      checkSession();
      if (states.every((status) => status === "COMPLETED")) return undefined;
      if (read === STATUS_READS || !states.includes("UPLOADING")) throw error;
      await new Promise((resolve) => setTimeout(resolve, STATUS_WAIT_MS));
      checkSession();
    }
  }
}

async function readStates(paths: string[]): Promise<string[]> {
  const states: string[] = [];
  for (const path of paths) {
    states.push((await apiFetch(path, { schema: StatusSchema, cache: "no-store" })).status);
  }
  return states;
}
