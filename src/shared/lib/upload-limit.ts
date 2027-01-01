/**
 * 운영 프록시(Vercel 함수)가 받는 요청 본문 한도는 4.5MB(4,500,000바이트)이고 그 이상은 413 FUNCTION_PAYLOAD_TOO_LARGE로 막는다(실측: 4,400,000바이트 통과·4,500,000바이트 413).
 * 멀티파트 머리글 여유를 두고 화면에서 받는 파일 한 개의 크기를 4,000,000바이트로 제한한다. 서버 한도(10~20MB)와 무관하게 이 값을 넘는 파일은 올라가지 못한다.
 */
export const UPLOAD_MAX_BYTES = 4_000_000;
export const UPLOAD_MAX_LABEL = "4MB";

/** 계약 서류와 사무소 증빙을 나눠 보낼 수 있는 배포에서만 켠다. 서버의 나눠 올리기가 먼저 열려 있어야 한다. */
export const DOCUMENT_PARTS_ENABLED = process.env.NEXT_PUBLIC_DOCUMENT_PARTS_ENABLED === "true";
