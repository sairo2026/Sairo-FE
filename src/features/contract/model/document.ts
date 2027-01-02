import {
  DOCUMENT_PARTS_ENABLED,
  UPLOAD_MAX_BYTES,
  UPLOAD_MAX_LABEL,
} from "@/shared/lib/upload-limit";

export const DOCUMENT_MAX_BYTES = DOCUMENT_PARTS_ENABLED ? 20 * 1024 * 1024 : UPLOAD_MAX_BYTES;
export const DOCUMENT_MAX_LABEL = DOCUMENT_PARTS_ENABLED ? "20MB" : UPLOAD_MAX_LABEL;

const DOCUMENT_MIME = ["application/pdf", "image/jpeg", "image/png"];
const DOCUMENT_EXTENSION = /\.(pdf|jpe?g|png)$/i;

export function validateDocumentFile(file: File | null): string | undefined {
  if (file === null) return "올릴 파일을 선택해 주세요.";
  const typeOk = DOCUMENT_MIME.includes(file.type) || DOCUMENT_EXTENSION.test(file.name);
  if (!typeOk) return "PDF, JPG, PNG 파일만 올릴 수 있습니다.";
  if (file.size > DOCUMENT_MAX_BYTES)
    return `파일은 한 개에 ${DOCUMENT_MAX_LABEL} 이하여야 합니다.`;
  return undefined;
}

export type DocumentFormValues = {
  documentType: string;
  writtenDate: string;
  deliveredDate: string;
  datePendingReason: string;
  piiReviewed: boolean;
  piiMaskingConfirmed: boolean;
};

export function validateDocumentForm(
  values: DocumentFormValues,
  file: File | null,
  options: { needsType: boolean },
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (options.needsType && values.documentType === "") {
    errors.documentType = "서류 종류를 선택해 주세요.";
  }
  const fileProblem = validateDocumentFile(file);
  if (fileProblem) errors.file = fileProblem;
  const datesKnown = values.writtenDate !== "" && values.deliveredDate !== "";
  if (!datesKnown && values.datePendingReason.trim() === "") {
    errors.datePendingReason =
      "작성일과 교부일을 모두 입력하거나 날짜를 확인하지 못한 사유를 입력해 주세요.";
  }
  if (!values.piiReviewed) {
    errors.piiReviewed = "주민등록번호 등 포함 여부를 확인했는지 체크해 주세요.";
  }
  return errors;
}

/** 나눠 보낸 파일은 본문 대신 서버가 준 번호로 제출한다. */
export function toDocumentForm(
  values: DocumentFormValues,
  file: File | number,
  contractRevisionId: number,
  includeType: boolean,
): FormData {
  const form = new FormData();
  form.set("contractRevisionId", String(contractRevisionId));
  if (includeType) form.set("documentType", values.documentType);
  if (values.writtenDate !== "") form.set("writtenDate", values.writtenDate);
  if (values.deliveredDate !== "") form.set("deliveredDate", values.deliveredDate);
  // 작성일과 교부일이 모두 있으면 백엔드가 미기재 사유를 받지 않는다(400 NOT_ALLOWED).
  const hasBothDates = values.writtenDate !== "" && values.deliveredDate !== "";
  if (!hasBothDates && values.datePendingReason.trim() !== "") {
    form.set("datePendingReason", values.datePendingReason.trim());
  }
  form.set("piiReviewed", String(values.piiReviewed));
  form.set("piiMaskingConfirmed", String(values.piiMaskingConfirmed));
  if (typeof file === "number") form.set("uploadId", String(file));
  else form.set("file", file);
  return form;
}
