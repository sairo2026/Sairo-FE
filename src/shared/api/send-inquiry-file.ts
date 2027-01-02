import { retryWhenBusy } from "@/shared/api/retry-when-busy";
import { uploadDocumentParts } from "@/shared/api/upload-document-parts";
import { UPLOAD_MAX_BYTES } from "@/shared/lib/upload-limit";

/** 서버가 첨부를 모아 검사하고 저장하는 동안 기다릴 시간. 먼저 끊으면 저장된 첨부를 실패로 알고 또 올리게 된다. */
export const INQUIRY_FILE_TIMEOUT_MS = 60_000;

/** 요청 하나에 담기는 첨부는 그대로 보내고, 넘는 첨부는 나눠 올린 번호와 목록에 보일 파일 이름을 보낸다. */
export async function sendInquiryFile<T>(
  inquiryPath: string,
  file: File,
  scope: "member" | "operator",
  submit: (form: FormData) => Promise<T>,
): Promise<T> {
  const form = new FormData();
  if (file.size <= UPLOAD_MAX_BYTES) {
    form.append("file", file);
    return submit(form);
  }
  const [uploadId] = await uploadDocumentParts(`${inquiryPath}/attachment-uploads`, [file], scope);
  form.append("uploadId", String(uploadId));
  form.append("fileName", file.name);
  return retryWhenBusy(scope, () => submit(form));
}
