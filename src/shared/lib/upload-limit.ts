/**
 * 운영 프록시(Vercel 함수)가 받는 요청 본문 한도는 4.5MB(4,500,000바이트)이고 그 이상은 413 FUNCTION_PAYLOAD_TOO_LARGE로 막는다(실측: 4,400,000바이트 통과·4,500,000바이트 413).
 * 멀티파트 머리글 여유를 두고 화면에서 받는 파일 한 개의 크기를 4,000,000바이트로 제한한다. 서버 한도(10~20MB)와 무관하게 이 값을 넘는 파일은 올라가지 못한다.
 */
export const UPLOAD_MAX_BYTES = 4_000_000;
export const UPLOAD_MAX_LABEL = "4MB";

/**
 * 계약 서류, 사무소 증빙, 문의 첨부를 나눠 보낸다. 서버의 나눠 올리기(서류·증빙과 문의 첨부 두 설정)가 모두 열린 뒤에
 * 켠다. 먼저 켜면 4MB가 넘는 파일을 받는다고 안내하고 실패한다. 켜기 전까지는 지금처럼 4MB까지만 받는다.
 */
export const DOCUMENT_PARTS_ENABLED = process.env.NEXT_PUBLIC_DOCUMENT_PARTS_ENABLED === "true";

/** 회원과 운영자의 문의 첨부 한 개. */
export const INQUIRY_FILE_MAX_BYTES = DOCUMENT_PARTS_ENABLED ? 20 * 1024 * 1024 : UPLOAD_MAX_BYTES;
export const INQUIRY_FILE_MAX_LABEL = DOCUMENT_PARTS_ENABLED ? "20MB" : UPLOAD_MAX_LABEL;
