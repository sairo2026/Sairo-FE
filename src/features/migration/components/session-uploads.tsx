"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { isImportStaff } from "@/shared/session/import-access";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import type { LargeUploadLimits } from "../api/wire";
import type { ImportUploadSession } from "../hooks/use-import-upload-session";
import { assertImportUploadAccess, ImportUploadAccessError } from "../api/migration.api";
import { ApiError } from "@/shared/api/client";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { formatCount, formatSeoulDateTime } from "@/shared/lib/format";
import {
  AlreadySplittingError,
  cancelImportUpload,
  completeImportUpload,
  needsSheet,
} from "../api/import-uploads.api";
import type { ImportUpload } from "../api/import-uploads.api";
import { importSessionKeys, useImportUpload } from "../hooks/import-session-queries";
import {
  ALREADY_SPLITTING,
  canSplit,
  checkSplitLimits,
  leftoverText,
  SHEET_REUPLOAD,
  uploadFailureText,
} from "../model/import-session-copy";
import { targetTypeLabel } from "../model/labels";
import { describeMigrationError, isOutcomeUncertain } from "../model/messages";
import { otherKindOfSheet } from "../model/sheet-warning";

const STATUS = {
  UPLOADING: { label: "올리는 중", tone: "blue", group: "progress" },
  SPLITTING: { label: "나누는 중", tone: "amber", group: "progress" },
  COMPLETED: { label: "완료", tone: "green", group: "success" },
  FAILED: { label: "실패", tone: "red", group: "danger" },
  CANCELLED: { label: "취소", tone: "gray", group: "neutral" },
} as const;

const SHEET_STATUS = { label: "시트 선택 필요", tone: "amber", group: "progress" } as const;

/** 시트를 골라 받은 내용으로 이어서 나눌 수 있는 올리기인지. */
function canChooseSheet(upload: ImportUpload): boolean {
  return needsSheet(upload) && upload.retryable === true;
}

function progressText(upload: ImportUpload): string {
  if (upload.status === "UPLOADING") {
    const received = upload.receivedParts
      ? `${upload.partCount}개로 나눈 조각 중 ${upload.receivedParts.length}개를 받았습니다. `
      : "";
    return `${received}다른 창에서 올리는 중이 아니면 같은 파일을 다시 선택해 이어서 올려 주세요.`;
  }
  if (upload.status === "SPLITTING") {
    return upload.totalFiles
      ? `파일 ${upload.totalFiles}개 중 ${upload.createdFiles ?? 0}개를 만들었습니다.`
      : "파일 내용을 읽고 있습니다.";
  }
  if (upload.status === "COMPLETED") {
    const rows = upload.totalRows ? ` 자료 ${formatCount(upload.totalRows)}줄을` : "";
    return `${rows} 파일 ${upload.createdFiles ?? upload.totalFiles ?? 0}개로 나누어 묶음에 넣었습니다.`.trim();
  }
  if (upload.status === "CANCELLED") return "올리기를 취소했습니다.";
  return needsSheet(upload) && !canChooseSheet(upload)
    ? SHEET_REUPLOAD
    : uploadFailureText(upload.failureCode);
}

const toward = (kind: string) => (kind === "매물" ? "매물로" : `${kind}으로`);

/** 자료가 든 시트 가운데 하나를 고르게 한다. 어느 시트인지 짐작하지 않고 고르기 전에는 이어 가지 않는다. */
function SheetChoice({
  upload,
  disabled,
  isPending,
  onChoose,
}: {
  upload: ImportUpload;
  disabled: boolean;
  isPending: boolean;
  onChoose: (sheetName: string) => void;
}) {
  const [picked, setPicked] = useState("");
  const names = upload.sheetNames ?? [];
  // 그사이 목록이 바뀌어 고른 시트가 없어졌으면 다시 고르게 한다.
  const sheetName = names.includes(picked) ? picked : "";
  const [confirmedSheet, setConfirmedSheet] = useState("");
  const kind = targetTypeLabel(upload.targetType);
  const otherKind = otherKindOfSheet(upload.targetType, sheetName);
  const needsConfirm = otherKind !== null && confirmedSheet !== sheetName;
  if (names.length === 0) {
    return (
      <p className="text-caption text-ink-2">
        시트 목록을 받지 못했습니다. 올리기를 취소하고 가져올 시트만 남긴 파일을 올려 주세요.
      </p>
    );
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-3">
      <SelectField
        label="가져올 시트"
        layout="block"
        className="w-full max-w-md"
        value={sheetName}
        placeholder="시트를 골라 주세요"
        options={names.map((name) => ({ value: name, label: name }))}
        disabled={disabled || isPending}
        onValueChange={setPicked}
      />
      <p className="text-caption text-ink-2">
        고른 시트만 {kind} 자료로 가져옵니다. 다른 시트도 가져오려면 이 파일을 다시 선택해 올려
        주세요.
      </p>
      {otherKind !== null ? (
        <div className="flex flex-col gap-2">
          <FormAlert variant="notice">
            {kind} 자료로 가져오는데 {otherKind} 시트를 골랐습니다. 이대로 진행하면 {otherKind}이{" "}
            {toward(kind)} 저장될 수 있습니다. {otherKind} 자료라면 더할 자료를 {toward(otherKind)}{" "}
            바꿔 이 파일을 다시 올려 주세요.
          </FormAlert>
          <Checkbox
            markerSize="small"
            label={`이 시트에 ${kind} 자료가 들어 있는 것을 확인했습니다.`}
            checked={!needsConfirm}
            disabled={disabled || isPending}
            onCheckedChange={(checked) => setConfirmedSheet(checked ? sheetName : "")}
          />
        </div>
      ) : null}
      <Button
        size="sm"
        variant="outlined"
        disabled={disabled || sheetName === "" || needsConfirm}
        guardDoubleClick
        isLoading={isPending}
        onClick={() => onChoose(sheetName)}
      >
        고른 시트로 이어서 나누기
      </Button>
    </div>
  );
}

type ResumeOptions = { limits: LargeUploadLimits | null; uploadSession: ImportUploadSession };
function UploadRow({
  initial,
  disabled,
  limits,
  uploadSession,
}: { initial: ImportUpload; disabled: boolean } & ResumeOptions) {
  const { role } = useOfficeAccess();
  const queryClient = useQueryClient();
  const query = useImportUpload(initial);
  const upload = query.data ?? initial;
  const [error, setError] = useState<string>();
  const source = { name: upload.fileName, size: upload.size };
  const resumable =
    !query.isError && limits?.partBytes === upload.partBytes && canSplit(source, limits);
  const sheetRequired = needsSheet(upload);
  const choosesSheet = resumable && canChooseSheet(upload);
  const status = choosesSheet ? SHEET_STATUS : STATUS[upload.status as keyof typeof STATUS];

  // 나눈 파일이 늘거나 상태가 바뀌면 묶음의 파일 목록도 새로 읽는다.
  const progress = `${upload.status}:${upload.createdFiles ?? 0}`;
  const lastProgress = useRef(progress);
  useEffect(() => {
    if (lastProgress.current === progress) return;
    lastProgress.current = progress;
    void queryClient.invalidateQueries({ queryKey: importSessionKeys.all });
  }, [progress, queryClient]);

  const mutation = useMutation({
    mutationFn: async ({
      kind,
      sheetName,
    }: {
      kind: "cancel" | "complete";
      sheetName?: string;
    }) => {
      if (kind === "cancel") return cancelImportUpload(initial.uploadId);
      if (!resumable || disabled) throw new ImportUploadAccessError("unavailable");
      const signal = uploadSession.beginUpload();
      if (!signal) throw new ImportUploadAccessError("unavailable");
      try {
        await assertImportUploadAccess({ signal, asStaff: isImportStaff(role) });
        await checkSplitLimits(source, upload.partBytes, signal);
        signal.throwIfAborted();
        return await completeImportUpload(upload, { sheetName, signal });
      } finally {
        uploadSession.endUpload(signal);
      }
    },
    onSuccess: () => setError(undefined),
    onError: (caught, { kind }) =>
      setError(
        caught instanceof AlreadySplittingError
          ? ALREADY_SPLITTING
          : isOutcomeUncertain(caught)
            ? "요청이 처리됐는지 확인하지 못했습니다. 최신 상태를 확인한 뒤 다시 눌러 주세요."
            : caught instanceof ApiError && caught.status === 409
              ? "그사이 상태가 바뀌었습니다. 최신 상태를 확인해 주세요."
              : caught instanceof ApiError && (caught.status === 403 || caught.status === 404)
                ? "이 파일을 올린 사람만 이어서 하거나 취소할 수 있습니다."
                : describeMigrationError(
                    caught,
                    kind === "cancel"
                      ? "올리기를 취소하지 못했습니다."
                      : "파일 나누기를 다시 시작하지 못했습니다.",
                  ),
      ),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: importSessionKeys.uploads });
      await queryClient.invalidateQueries({ queryKey: importSessionKeys.all });
    },
  });

  const pendingKind = mutation.isPending ? mutation.variables.kind : undefined;
  const leftover = leftoverText(upload);
  const splitKind = otherKindOfSheet(upload.targetType, upload.selectedSheetName);
  const open = upload.status === "UPLOADING" || upload.status === "FAILED";
  return (
    <li className="flex flex-col gap-2 rounded-control border border-line px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 basis-48 break-all text-caption font-semibold text-ink">
          {upload.fileName}
          <span className="font-normal text-ink-2">
            {" "}
            · {targetTypeLabel(upload.targetType)}
            {upload.selectedSheetName && !sheetRequired
              ? ` · ${upload.selectedSheetName} 시트`
              : null}
          </span>
        </p>
        <Badge tone={status?.tone ?? "gray"} statusGroup={status?.group ?? "neutral"}>
          {status?.label ?? "상태 확인 필요"}
        </Badge>
      </div>
      <p role="status" className="text-caption text-ink-2">
        {query.isError
          ? "최신 상태를 확인하지 못했습니다."
          : open && !resumable
            ? "현재 이 파일의 자동 분할을 사용할 수 없습니다. 기존 접수는 취소할 수 있습니다."
            : progressText(upload)}
        {open && resumable && upload.expiresAt
          ? ` ${formatSeoulDateTime(upload.expiresAt)}까지 이어서 할 수 있습니다.`
          : null}
      </p>
      {leftover ? <p className="text-caption text-ink">{leftover}</p> : null}
      {/* 자료가 든 시트가 하나뿐이면 서버가 묻지 않고 나눈다. 종류가 어긋났으면 실행하기 전에 알 수 있게 한다. */}
      {upload.status === "COMPLETED" && splitKind !== null ? (
        <FormAlert variant="notice">
          {targetTypeLabel(upload.targetType)} 자료로 올렸는데 {splitKind} 시트를 나눴습니다.
          실행하기 전에 아래 파일의 열 연결을 확인해 주세요. 종류를 잘못 골랐으면 나눈 파일을
          묶음에서 빼고 더할 자료를 {toward(splitKind)} 바꿔 다시 올려 주세요.
        </FormAlert>
      ) : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      {choosesSheet ? (
        <SheetChoice
          upload={upload}
          disabled={disabled || pendingKind === "cancel"}
          isPending={pendingKind === "complete"}
          onChoose={(sheetName) => mutation.mutate({ kind: "complete", sheetName })}
        />
      ) : null}
      <div className="flex flex-wrap gap-3 empty:hidden">
        {resumable && upload.status === "FAILED" && upload.retryable === true && !sheetRequired ? (
          <Button
            size="sm"
            variant="outlined"
            disabled={disabled}
            guardDoubleClick
            isLoading={pendingKind === "complete"}
            onClick={() => mutation.mutate({ kind: "complete" })}
          >
            이어서 나누기
          </Button>
        ) : null}
        {open ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled}
            guardDoubleClick
            aria-label={`${upload.fileName} 올리기 취소`}
            isLoading={pendingKind === "cancel"}
            onClick={() => mutation.mutate({ kind: "cancel" })}
          >
            올리기 취소
          </Button>
        ) : null}
        {query.isError ? (
          <Button
            size="sm"
            variant="outlined"
            isLoading={query.isFetching}
            onClick={() => void query.refetch()}
          >
            최신 상태 확인
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/** 큰 파일의 올리기와 나누기. 끝난 것은 이 화면에서 올린 것만 남기되, 취소해도 일부만 묶음에 들어간 원본은 계속 알린다. */
export function SessionUploads({
  uploads,
  tracked,
  disabled,
  limits,
  uploadSession,
}: ResumeOptions & {
  uploads: ImportUpload[];
  tracked: ImportUpload[];
  disabled: boolean;
}) {
  const trackedIds = new Set(tracked.map(({ uploadId }) => uploadId));
  const rows = [
    ...tracked,
    ...uploads.filter(
      (upload) =>
        !trackedIds.has(upload.uploadId) &&
        upload.status !== "COMPLETED" &&
        (upload.status !== "CANCELLED" || leftoverText(upload) !== undefined),
    ),
  ];
  if (rows.length === 0) return null;
  return (
    <Card title="큰 파일 올리기">
      <ul aria-label="큰 파일 올리기 상태" className="flex flex-col gap-3">
        {rows.map((upload) => (
          <UploadRow
            key={upload.uploadId}
            initial={upload}
            disabled={disabled}
            limits={limits}
            uploadSession={uploadSession}
          />
        ))}
      </ul>
    </Card>
  );
}
