import { z } from "zod";
import { ApiContractError, ApiError, ApiNetworkError, apiFetch } from "@/shared/api/client";
import { UPLOAD_MAX_BYTES } from "@/shared/lib/upload-limit";
import { retryWhenBusy } from "@/shared/api/retry-when-busy";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";

type Scope = Parameters<typeof readTabPrincipalEpoch>[0];

const UploadSchema = z.object({
  uploadId: z.number().int().positive(),
  partBytes: z.number().int().positive().max(UPLOAD_MAX_BYTES),
  partCount: z.number().int().positive(),
  receivedParts: z.array(z.number().int().nonnegative()),
});

const EXTENSION_BY_TYPE: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

/** 서버는 형식 확인에 확장자만 쓴다. 파일 이름에는 고객 이름이나 연락처가 들어갈 수 있어 허용 확장자만 보낸다. */
function uploadName(file: File): string {
  const extension = /\.(pdf|jpe?g|png)$/i.exec(file.name)?.[1] ?? EXTENSION_BY_TYPE[file.type];
  return `file.${(extension ?? "").toLowerCase()}`;
}

async function checksum(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isTransient(error: unknown): boolean {
  if (error instanceof ApiNetworkError) return error.kind !== "aborted";
  return error instanceof ApiError && !error.retryAfterSeconds && error.status >= 500;
}

/**
 * 요청 하나에 담을 수 없는 서류들을 조각으로 보내고 제출에 쓸 번호를 같은 순서로 돌려준다. 같은 사람이 같은 파일을 다시 보내면 서버가
 * 받은 조각을 알려 주므로 빠진 조각만 보낸다. 제출하지 않은 조각은 서버가 기한 뒤에 지운다.
 */
export async function uploadDocumentParts(
  path: string,
  files: File[],
  scope: Scope = "member",
): Promise<number[]> {
  const epoch = readTabPrincipalEpoch(scope);
  const checkSession = () => {
    if (readTabPrincipalEpoch(scope) !== epoch) throw new ApiNetworkError("aborted");
  };
  const ids: number[] = [];
  for (const file of files) ids.push(await uploadOne(path, file, scope, checkSession));
  return ids;
}

async function uploadOne(
  path: string,
  file: File,
  scope: Scope,
  checkSession: () => void,
): Promise<number> {
  const sha256 = await checksum(file);
  checkSession();
  const upload = await apiFetch(path, {
    method: "POST",
    body: { fileName: uploadName(file), size: file.size, sha256 },
    schema: UploadSchema,
  }).catch((error: unknown) => {
    // 서버가 나눠 올리기를 열지 않은 경우와 대상이 사라진 경우를 구분할 수 없어 둘 다에 맞는 안내를 한다.
    if (error instanceof ApiError && error.status === 404)
      throw new ApiError(404, { code: "LARGE_UPLOAD_UNAVAILABLE", message: error.message });
    throw error;
  });
  if (Math.ceil(file.size / upload.partBytes) !== upload.partCount) {
    throw new ApiContractError(path, ["partCount: 조각 수가 파일 크기와 맞지 않습니다."]);
  }
  const received = new Set(upload.receivedParts);
  for (let index = 0; index < upload.partCount; index += 1) {
    if (received.has(index)) continue;
    const offset = index * upload.partBytes;
    const send = () => {
      checkSession();
      return apiFetch(`${path}/${upload.uploadId}/parts/${index}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: file.slice(offset, offset + upload.partBytes, "application/octet-stream"),
        timeoutMs: 90_000,
      });
    };
    try {
      await retryWhenBusy(scope, send);
    } catch (error) {
      // 같은 조각을 다시 보내도 서버는 한 번만 저장한다.
      if (!isTransient(error)) throw error;
      await retryWhenBusy(scope, send);
    }
  }
  checkSession();
  return upload.uploadId;
}
