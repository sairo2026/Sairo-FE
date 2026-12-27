import { UPLOAD_MAX_BYTES, UPLOAD_MAX_LABEL } from "@/shared/lib/upload-limit";

// 분할 업로드가 지원되는 배포에서만 매물 사진 한도를 늘린다.
const partsEnabled = process.env.NEXT_PUBLIC_PROPERTY_PHOTO_PARTS_ENABLED === "true";
export const PHOTO_MAX_BYTES = partsEnabled ? 10 * 1024 * 1024 : UPLOAD_MAX_BYTES;
export const PHOTO_MAX_LABEL = partsEnabled ? "10MiB" : UPLOAD_MAX_LABEL;
