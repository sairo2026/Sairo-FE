import type { ZodType } from "zod";
import { apiFetch } from "@/shared/api/client";
import { submitUploadedParts } from "@/shared/api/submit-uploaded-parts";
import { uploadDocumentParts } from "@/shared/api/upload-document-parts";
import { UPLOAD_MAX_BYTES } from "@/shared/lib/upload-limit";

/** 서버가 첨부를 모아 검사하고 저장하는 동안 기다릴 시간. 먼저 끊으면 저장된 첨부를 실패로 알고 또 올리게 된다. */
const TIMEOUT_MS = 60_000;

/**
 * 요청 하나에 담기는 첨부는 그대로 보내고, 넘는 첨부는 나눠 올린 번호와 목록에 보일 파일 이름을 보낸다. 저장은 확인했지만 제출
 * 응답을 받지 못했으면 undefined다.
 */
export async function sendInquiryFile<T>(
  inquiryPath: string,
  file: File,
  scope: "member" | "operator",
  schema: ZodType<T>,
): Promise<T | undefined> {
  const form = new FormData();
  const submit = () =>
    apiFetch(`${inquiryPath}/attachments`, {
      method: "POST",
      body: form,
      timeoutMs: TIMEOUT_MS,
      schema,
    });
  if (file.size <= UPLOAD_MAX_BYTES) {
    form.append("file", file);
    return submit();
  }
  const base = `${inquiryPath}/attachment-uploads`;
  const [uploadId] = await uploadDocumentParts(base, [file], scope);
  form.append("uploadId", String(uploadId));
  form.append("fileName", file.name);
  return submitUploadedParts(scope, [`${base}/${uploadId}`], submit);
}
