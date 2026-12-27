import { PropertyPhotoResponseSchema } from "@/lib/api/contracts/property.schema";
import { ApiContractError, ApiError, ApiNetworkError, apiFetch } from "@/shared/api/client";
import { UPLOAD_MAX_BYTES } from "@/shared/lib/upload-limit";
import { PHOTO_MAX_BYTES } from "../model/photo-limit";

const PART_BYTES = 3 * 1024 * 1024;

async function checksum(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function canRecheck(error: unknown) {
  if (error instanceof ApiNetworkError) return error.kind !== "aborted";
  if (error instanceof ApiContractError) return true;
  return (
    error instanceof ApiError &&
    error.retryable !== false &&
    !error.retryAfterSeconds &&
    (error.status === 408 || error.status >= 500)
  );
}

/** 원본 하나에 키 하나를 부여한다. 결과가 불명확하면 같은 키로 완료 여부만 대조한다. */
export async function uploadPhotoParts(
  propertyId: number,
  file: File,
  description: string | undefined,
  signal: AbortSignal,
  sessionSignal: AbortSignal,
  isCurrent: () => boolean,
) {
  if (file.size <= UPLOAD_MAX_BYTES || file.size > PHOTO_MAX_BYTES) {
    throw new RangeError("분할 전송 범위를 벗어난 사진입니다.");
  }
  const checkSession = () => {
    signal.throwIfAborted();
    sessionSignal.throwIfAborted();
    if (!isCurrent()) throw new DOMException("세션이 변경되었습니다.", "AbortError");
  };
  checkSession();
  const idempotencyKey = crypto.randomUUID();
  const body = {
    size: file.size,
    sha256: await checksum(file),
    description: description?.trim() || undefined,
  };
  const path = `/api/properties/${propertyId}/photos/uploads`;
  const options = { method: "POST", signal, idempotencyKey, timeoutMs: 90_000 };
  const complete = () => {
    checkSession();
    return apiFetch(`${path}/complete`, { ...options, body, schema: PropertyPhotoResponseSchema });
  };
  checkSession();
  try {
    for (let offset = 0; offset < file.size; offset += PART_BYTES) {
      checkSession();
      const part = file.slice(offset, offset + PART_BYTES, "application/octet-stream");
      await apiFetch(`${path}/parts/${offset / PART_BYTES}?size=${file.size}`, {
        ...options,
        headers: { "Content-Type": "application/octet-stream" },
        body: part,
      });
    }
    try {
      return await complete();
    } catch (error) {
      if (!canRecheck(error)) throw error;
      return await complete();
    }
  } catch (error) {
    // 사용자가 중지해도 미완료 데이터는 정리한다. 다른 세션으로 넘어간 뒤에는 요청하지 않는다.
    if (isCurrent() && !sessionSignal.aborted) {
      await apiFetch(`${path}/cancel`, {
        method: "POST",
        idempotencyKey,
        signal: sessionSignal,
        timeoutMs: 3000,
      }).catch(() => undefined);
    }
    throw error;
  }
}
