"use client";

import { useCustomerIntake } from "@/shared/components/feedback/launch-availability";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { submitUploadedParts } from "@/shared/api/submit-uploaded-parts";
import { uploadDocumentParts } from "@/shared/api/upload-document-parts";
import { UPLOAD_MAX_BYTES, uploadLimitOf } from "@/shared/lib/upload-limit";
import { CONTRACT_ENTRY_COPY } from "@/shared/legal/notice-copy";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { FileField } from "@/shared/components/ui/file-field";
import { Modal } from "@/shared/components/ui/modal";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { fieldErrorMap } from "@/shared/lib/api-messages";
import { formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import type { ContractDetail } from "../api/contract.api";
import {
  fetchDocumentDownload,
  uploadDocument,
  uploadDocumentRevision,
} from "../api/contract-extra.api";
import { contractKeys, useRevisions } from "../hooks/contract-queries";
import { toDocumentForm, validateDocumentForm } from "../model/document";
import type { DocumentFormValues } from "../model/document";
import { DOCUMENT_TYPE_LABEL, RETENTION_NOTE, labelOf } from "../model/labels";
import { describeContractError } from "../model/messages";
import { ContractSubScreen } from "./contract-sub-screen";

type Document = ContractDetail["documents"][number];

const EMPTY: DocumentFormValues = {
  documentType: "",
  writtenDate: "",
  deliveredDate: "",
  datePendingReason: "",
  piiReviewed: false,
  piiMaskingConfirmed: false,
};

/** 누른 단추가 사라지며 바뀐 창에서 다음 할 일로 초점을 옮긴다. */
const focusOnMount = (button: HTMLButtonElement | null) => button?.focus();

function UploadDialog({
  detail,
  target,
  onClose,
}: {
  detail: ContractDetail;
  target: Document | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const missing = ["SALES_CONTRACT", "DISCLOSURE_STATEMENT"].filter(
    (type) => !detail.documents.some((item) => item.documentType === type),
  );
  const [values, setValues] = useState<DocumentFormValues>({
    ...EMPTY,
    documentType: target?.documentType ?? "",
  });
  const [file, setFile] = useState<File | null>(null);
  // 실패한 뒤 목록을 다시 읽어도 창을 연 때의 계약 판에만 올린다. 그사이 계약이 정정됐으면 서버가 거절한다.
  const [revisionId] = useState(detail.currentRevisionId);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string>();
  const [needsCheck, setNeedsCheck] = useState(false);
  const limit = uploadLimitOf(detail.documentUpload);
  const set = <K extends keyof DocumentFormValues>(key: K, value: DocumentFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const mutation = useMutation({
    mutationFn: async () => {
      if (!file || revisionId === null || revisionId === undefined) {
        throw new Error("업로드할 수 없는 상태입니다.");
      }
      const base = `/api/contracts/${detail.contractId}/document-uploads`;
      const source =
        file.size > UPLOAD_MAX_BYTES ? (await uploadDocumentParts(base, [file]))[0] : file;
      if (source === undefined) throw new Error("업로드 번호가 없습니다.");
      const form = toDocumentForm(values, source, revisionId, target === null);
      const submitForm = () =>
        target
          ? uploadDocumentRevision(detail.contractId, target.documentId, form)
          : uploadDocument(detail.contractId, form);
      return source === file
        ? submitForm()
        : submitUploadedParts("member", [`${base}/${source}`], submitForm);
    },
    // 나눠 올린 파일의 제출 응답을 끝내 받지 못했으면 저장됐다는 것만 안다. 다른 창이 먼저 낸 내용일 수도 있다.
    onSuccess: (saved) => (saved === undefined ? setNeedsCheck(true) : onClose()),
    onError: (error) => {
      setErrors((current) => ({ ...current, ...fieldErrorMap(error) }));
      setFormError(describeContractError(error, "서류를 올리지 못했습니다."));
    },
    // 응답을 받지 못했어도 저장됐을 수 있어 실패한 뒤에도 목록을 다시 읽는다.
    onSettled: () => queryClient.invalidateQueries({ queryKey: contractKeys.all }),
  });

  function submit() {
    const next = validateDocumentForm(values, file, { needsType: target === null, limit });
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setFormError(undefined);
    mutation.mutate();
  }

  return (
    <Modal
      isOpen
      size="wide"
      title={
        target
          ? `${labelOf(DOCUMENT_TYPE_LABEL, target.documentType)} 정정본 올리기`
          : "서류 올리기"
      }
      onClose={onClose}
      footer={
        needsCheck ? (
          <Button ref={focusOnMount} onClick={onClose}>
            목록에서 확인하기
          </Button>
        ) : (
          <>
            <Button variant="cancel" onClick={onClose} disabled={mutation.isPending}>
              취소
            </Button>
            <Button onClick={submit} isLoading={mutation.isPending}>
              올리기
            </Button>
          </>
        )
      }
    >
      <div role="status" className="empty:absolute">
        {needsCheck ? (
          <FormNotice announce={false}>
            이 파일은 저장되어 있습니다. 저장된 내용을 이 창에서 확인하지 못했으니 목록에서 서류
            종류와 날짜를 확인해 주세요.
          </FormNotice>
        ) : mutation.isPending && file && file.size > UPLOAD_MAX_BYTES ? (
          <FormNotice announce={false}>
            큰 파일을 나눠 올리고 있습니다. 몇 분 걸릴 수 있으니 끝날 때까지 이 창을 닫지 마세요.
          </FormNotice>
        ) : null}
      </div>
      {needsCheck ? null : (
        <div className="flex flex-col gap-4">
          {formError ? <FormAlert>{formError}</FormAlert> : null}
          {target ? (
            <FormNotice>
              정정본은 새 버전으로 올라가며 이전 버전은 그대로 남습니다. 이전 버전의 보존 종료일을
              덮어쓰지 않습니다.
            </FormNotice>
          ) : (
            <SelectField
              label="서류 종류"
              required
              value={values.documentType}
              options={missing.map((type) => ({
                value: type,
                label: `${labelOf(DOCUMENT_TYPE_LABEL, type)} (${labelOf(RETENTION_NOTE, type)})`,
              }))}
              placeholder="종류 선택"
              onValueChange={(value) => set("documentType", value)}
              error={errors.documentType}
            />
          )}
          <FileField
            id="document-file"
            label={`파일 (PDF, JPG, PNG, ${limit.label} 이하)`}
            accept="application/pdf,image/jpeg,image/png"
            file={file}
            error={errors.file}
            onFileChange={(selected) => {
              setFile(selected);
              setErrors((current) => ({ ...current, file: "" }));
            }}
          />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <DateTimeField
              label="작성일"
              kind="date"
              value={values.writtenDate}
              onValueChange={(value) => set("writtenDate", value)}
            />
            <DateTimeField
              label="교부일"
              kind="date"
              value={values.deliveredDate}
              onValueChange={(value) => set("deliveredDate", value)}
            />
          </div>
          <TextField
            label="날짜를 확인하지 못한 사유"
            value={values.datePendingReason}
            onValueChange={(value) => set("datePendingReason", value)}
            error={errors.datePendingReason}
            hint="날짜가 하나라도 불명확하면 사유를 입력합니다. 업로드일을 임의로 대입하지 않으며 보존 종료일은 비워 보완 대상으로 둡니다."
          />
          <Checkbox
            label="주민등록번호 등 개인정보 포함 여부를 확인했습니다"
            requirement="required"
            checked={values.piiReviewed}
            onCheckedChange={(value) => set("piiReviewed", value)}
          />
          {errors.piiReviewed ? (
            <p role="alert" className="text-caption text-danger">
              {errors.piiReviewed}
            </p>
          ) : null}
          <Checkbox
            label="주민등록번호를 가린 사본입니다"
            requirement="optional"
            checked={values.piiMaskingConfirmed}
            onCheckedChange={(value) => set("piiMaskingConfirmed", value)}
          />
          {values.piiMaskingConfirmed ? (
            <FormNotice>{CONTRACT_ENTRY_COPY.maskedCopy}</FormNotice>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

function DownloadButton({ contractId, document }: { contractId: number; document: Document }) {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string>();
  const mutation = useMutation({
    mutationFn: () => fetchDocumentDownload(contractId, document.documentId),
    onSuccess: (result) => {
      setError(undefined);
      setLink({ url: result.downloadUrl, expiresAt: result.expiresAt });
    },
    onError: (failure) =>
      setError(describeContractError(failure, "다운로드 링크를 만들지 못했습니다.")),
  });
  return (
    <span className="flex flex-col items-start gap-1">
      <Button
        variant="ghost"
        size="sm"
        isLoading={mutation.isPending}
        aria-label={`${labelOf(DOCUMENT_TYPE_LABEL, document.documentType)} 버전 ${document.versionNo} 다운로드 링크 받기`}
        onClick={() => mutation.mutate()}
      >
        다운로드 링크 받기
      </Button>
      {link ? (
        <span className="text-caption text-ink-2">
          <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-primary underline clickable-link"
          >
            파일 받기
          </a>{" "}
          · 만료 {formatSeoulDateTime(link.expiresAt)}
        </span>
      ) : null}
      {error ? (
        <span role="alert" className="text-caption text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}

function DocumentBody({ detail }: { detail: ContractDetail }) {
  const { isReadOnly } = useOfficeAccess();
  const intake = useCustomerIntake();
  const revisions = useRevisions(detail.contractId, detail.contractStatus !== "DRAFT");
  const numbers = new Map(
    (revisions.data?.items ?? []).map((item) => [item.revisionId, item.revisionNo]),
  );
  const [dialog, setDialog] = useState<{ target: Document | null } | null>(null);
  const isDraft = detail.contractStatus === "DRAFT";
  const missing = ["SALES_CONTRACT", "DISCLOSURE_STATEMENT"].filter(
    (type) => !detail.documents.some((item) => item.documentType === type),
  );
  const latestByType = new Map<string, number>();
  for (const item of detail.documents) {
    latestByType.set(
      item.documentType,
      Math.max(latestByType.get(item.documentType) ?? 0, item.versionNo),
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <FormNotice>
        거래계약서와 중개대상물 확인·설명서를 따로 올립니다. 보존기간은 거래계약서 5년, 확인·설명서
        3년이며 작성일과 교부일 중 늦은 날을 기준으로 계산합니다.
      </FormNotice>
      <FormNotice>{CONTRACT_ENTRY_COPY.documents}</FormNotice>
      {intake.notice ? <FormNotice>{intake.notice}</FormNotice> : null}
      {isDraft ? (
        <FormNotice>초안 계약에는 서류를 올릴 수 없습니다. 체결 뒤 올려 주세요.</FormNotice>
      ) : missing.length > 0 ? (
        <FormAlert>
          아직 첨부되지 않은 서류:{" "}
          {missing.map((type) => labelOf(DOCUMENT_TYPE_LABEL, type)).join(", ")}
        </FormAlert>
      ) : null}
      <div>
        <Button
          disabled={isDraft || isReadOnly || !intake.allowed || missing.length === 0}
          onClick={() => setDialog({ target: null })}
        >
          + 서류 올리기
        </Button>
      </div>
      {detail.documents.length === 0 ? (
        <p className="text-caption text-muted">첨부된 서류가 없습니다.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {detail.documents.map((document) => (
            <li
              key={document.documentId}
              className="flex flex-col gap-2 rounded-card-flat border border-line px-5 py-4"
            >
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-body font-bold text-ink">
                  {labelOf(DOCUMENT_TYPE_LABEL, document.documentType)}
                </span>
                <span className="text-caption text-ink-2">문서 버전 {document.versionNo}</span>
                <span className="text-caption text-ink-2">
                  계약 버전{" "}
                  {document.contractRevisionId
                    ? (numbers.get(document.contractRevisionId) ?? "-")
                    : "-"}
                </span>
                {latestByType.get(document.documentType) === document.versionNo ? (
                  <Badge tone="green" className="h-7 min-w-0 px-3 text-caption">
                    최신
                  </Badge>
                ) : null}
                {document.piiMaskingConfirmed ? (
                  <Badge tone="amber" className="h-7 min-w-0 px-3 text-caption">
                    가린 사본
                  </Badge>
                ) : null}
              </div>
              <p className="text-caption text-ink-2">
                작성 {document.writtenDate ? formatSeoulDate(document.writtenDate) : "미확인"} ·
                교부 {document.deliveredDate ? formatSeoulDate(document.deliveredDate) : "미확인"} ·{" "}
                {labelOf(RETENTION_NOTE, document.documentType)}
                {document.retentionEndDate
                  ? ` · 보존 종료일 ${formatSeoulDate(document.retentionEndDate)}`
                  : " · 보존 종료일 미정(날짜 보완 필요)"}
              </p>
              {document.datePendingReason ? (
                <p className="text-caption text-ink-2">
                  날짜 미확인 사유: {document.datePendingReason}
                </p>
              ) : null}
              {document.piiMaskingConfirmed ? (
                <p className="text-caption text-muted">{CONTRACT_ENTRY_COPY.maskedCopy}</p>
              ) : null}
              <div className="flex flex-wrap items-start gap-2">
                <DownloadButton contractId={detail.contractId} document={document} />
                {latestByType.get(document.documentType) === document.versionNo ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={isReadOnly || !intake.allowed}
                    aria-label={`${labelOf(DOCUMENT_TYPE_LABEL, document.documentType)} 정정본 올리기`}
                    onClick={() => setDialog({ target: document })}
                  >
                    정정본 올리기
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {dialog && intake.allowed ? (
        <UploadDialog detail={detail} target={dialog.target} onClose={() => setDialog(null)} />
      ) : null}
    </div>
  );
}

export function DocumentScreen({ contractId }: { contractId: number }) {
  return (
    <ContractSubScreen
      contractId={contractId}
      active="documents"
      title="서류 첨부"
      description="거래계약서와 중개대상물 확인·설명서를 올리고 보존 기한을 확인합니다."
    >
      {(detail) => <DocumentBody detail={detail} />}
    </ContractSubScreen>
  );
}
