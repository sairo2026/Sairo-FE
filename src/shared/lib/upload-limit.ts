import { z } from "zod";

/**
 * 운영 프록시(Vercel 함수)가 받는 요청 본문 한도는 4.5MB(4,500,000바이트)이고 그 이상은 413 FUNCTION_PAYLOAD_TOO_LARGE로 막는다(실측: 4,400,000바이트 통과·4,500,000바이트 413).
 * 멀티파트 머리글 여유를 두고 요청 하나에 담는 파일의 크기를 4,000,000바이트로 제한한다. 이 값을 넘는 파일은 나눠 보내야만 올라간다.
 */
export const UPLOAD_MAX_BYTES = 4_000_000;
export const UPLOAD_MAX_LABEL = "4MB";

/** 서버가 알려 주는 나눠 올리기 여부와 파일 한 개의 한도. 이전 서버에는 없고, 읽을 수 없는 값이면 닫힌 것으로 본다. */
export const UploadLimitWireSchema = z
  .object({ enabled: z.boolean(), maxBytes: z.number().int().positive() })
  .nullish()
  .catch(null);

export type UploadLimit = {
  /** 한 요청에 담을 수 없는 파일을 나눠 보낼 수 있는지. */
  parts: boolean;
  maxBytes: number;
  label: string;
};

/** 나눠 올리기가 닫혀 있을 때의 한도. */
export const SINGLE_REQUEST_LIMIT: UploadLimit = {
  parts: false,
  maxBytes: UPLOAD_MAX_BYTES,
  label: UPLOAD_MAX_LABEL,
};

export function uploadLimitOf(wire: z.infer<typeof UploadLimitWireSchema>): UploadLimit {
  if (!wire?.enabled || wire.maxBytes <= UPLOAD_MAX_BYTES) return SINGLE_REQUEST_LIMIT;
  // 안내한 크기의 파일이 거절되지 않게 내림한다.
  const megabytes = Math.floor((wire.maxBytes / (1024 * 1024)) * 10) / 10;
  return { parts: true, maxBytes: wire.maxBytes, label: `${megabytes}MB` };
}
