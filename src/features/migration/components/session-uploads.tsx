"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/shared/api/client";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { formatCount, formatSeoulDateTime } from "@/shared/lib/format";
import { cancelImportUpload, completeImportUpload } from "../api/import-uploads.api";
import type { ImportUpload } from "../api/import-uploads.api";
import { importSessionKeys, useImportUpload } from "../hooks/import-session-queries";
import { uploadFailureText } from "../model/import-session-copy";
import { targetTypeLabel } from "../model/labels";
import { describeMigrationError, isOutcomeUncertain } from "../model/messages";

const STATUS = {
  UPLOADING: { label: "올리는 중", tone: "blue", group: "progress" },
  SPLITTING: { label: "나누는 중", tone: "amber", group: "progress" },
  COMPLETED: { label: "완료", tone: "green", group: "success" },
  FAILED: { label: "실패", tone: "red", group: "danger" },
  CANCELLED: { label: "취소", tone: "gray", group: "neutral" },
} as const;

function progressText(upload: ImportUpload): string {
  if (upload.status === "UPLOADING") {
    const received = upload.receivedParts
      ? `${upload.partCount}개로 나눈 조각 중 ${upload.receivedParts.length}개를 받았습니다. `
      : "";
    return `${received}같은 파일을 다시 선택하면 이어서 올립니다.`;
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
  if (upload.status === "CANCELLED") {
    return "올리기를 취소했습니다. 이미 만든 파일은 묶음에 남아 있습니다.";
  }
  return uploadFailureText(upload.failureCode);
}

function UploadRow({ initial, disabled }: { initial: ImportUpload; disabled: boolean }) {
  const queryClient = useQueryClient();
  const query = useImportUpload(initial.uploadId, initial);
  const upload = query.data ?? initial;
  const [error, setError] = useState<string>();
  const status = STATUS[upload.status as keyof typeof STATUS];

  // 나눈 파일이 늘거나 상태가 바뀌면 묶음의 파일 목록도 새로 읽는다.
  const progress = `${upload.status}:${upload.createdFiles ?? 0}`;
  const lastProgress = useRef(progress);
  useEffect(() => {
    if (lastProgress.current === progress) return;
    lastProgress.current = progress;
    void queryClient.invalidateQueries({ queryKey: importSessionKeys.all });
  }, [progress, queryClient]);

  const mutation = useMutation({
    mutationFn: (action: "cancel" | "complete") =>
      action === "cancel"
        ? cancelImportUpload(upload.uploadId)
        : completeImportUpload(upload.uploadId),
    onSuccess: () => setError(undefined),
    onError: (caught, action) =>
      setError(
        isOutcomeUncertain(caught)
          ? "요청이 처리됐는지 확인하지 못했습니다. 최신 상태를 확인한 뒤 다시 눌러 주세요."
          : caught instanceof ApiError && caught.status === 409
            ? "그사이 상태가 바뀌었습니다. 최신 상태를 확인해 주세요."
            : caught instanceof ApiError && (caught.status === 403 || caught.status === 404)
              ? "이 파일을 올린 사람만 이어서 하거나 취소할 수 있습니다."
              : describeMigrationError(
                  caught,
                  action === "cancel"
                    ? "올리기를 취소하지 못했습니다."
                    : "파일 나누기를 다시 시작하지 못했습니다.",
                ),
      ),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: importSessionKeys.uploads });
      await queryClient.invalidateQueries({ queryKey: importSessionKeys.all });
    },
  });

  const open = upload.status === "UPLOADING" || upload.status === "FAILED";
  return (
    <li className="flex flex-col gap-2 rounded-control border border-line px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 basis-48 break-all text-caption font-semibold text-ink">
          {upload.fileName}
          <span className="font-normal text-ink-2"> · {targetTypeLabel(upload.targetType)}</span>
        </p>
        <Badge tone={status?.tone ?? "gray"} statusGroup={status?.group ?? "neutral"}>
          {status?.label ?? "상태 확인 필요"}
        </Badge>
      </div>
      <p role="status" className="text-caption text-ink-2">
        {progressText(upload)}
        {open && upload.expiresAt
          ? ` ${formatSeoulDateTime(upload.expiresAt)}까지 이어서 할 수 있습니다.`
          : null}
      </p>
      {error ? <FormAlert>{error}</FormAlert> : null}
      <div className="flex flex-wrap gap-3 empty:hidden">
        {upload.status === "FAILED" && upload.retryable === true ? (
          <Button
            size="sm"
            variant="outlined"
            disabled={disabled}
            guardDoubleClick
            isLoading={mutation.isPending && mutation.variables === "complete"}
            onClick={() => mutation.mutate("complete")}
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
            isLoading={mutation.isPending && mutation.variables === "cancel"}
            onClick={() => mutation.mutate("cancel")}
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

/** 큰 파일의 올리기와 나누기. 끝난 것은 이 화면에서 올린 것만 남겨 결과를 알린다. */
export function SessionUploads({
  uploads,
  tracked,
  disabled,
}: {
  uploads: ImportUpload[];
  tracked: ImportUpload[];
  disabled: boolean;
}) {
  const trackedIds = new Set(tracked.map(({ uploadId }) => uploadId));
  const rows = [
    ...tracked,
    ...uploads.filter(
      ({ uploadId, status }) =>
        !trackedIds.has(uploadId) && status !== "COMPLETED" && status !== "CANCELLED",
    ),
  ];
  if (rows.length === 0) return null;
  return (
    <Card title="큰 파일 올리기">
      <ul aria-label="큰 파일 올리기 상태" className="flex flex-col gap-3">
        {rows.map((upload) => (
          <UploadRow key={upload.uploadId} initial={upload} disabled={disabled} />
        ))}
      </ul>
    </Card>
  );
}
