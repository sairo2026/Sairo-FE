"use client";

import { useCustomerIntake } from "@/shared/components/feedback/launch-availability";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import { ApiContractError, ApiError, ApiNetworkError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { DataTable } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { FileField } from "@/shared/components/ui/file-field";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SelectField } from "@/shared/components/ui/select-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { DataMigrationUploadNotice } from "@/shared/legal/data-rights-notices";
import { canUseImport, isImportStaff } from "@/shared/session/import-access";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { ImportUploadAccessError, uploadImportFile } from "../api/migration.api";
import type { ImportBatchItem, LargeUploadLimits } from "../api/wire";
import { BatchStatusBadge } from "./batch-status-badge";
import { ImportPermissions } from "./import-permissions";
import { ImportSessionsSection } from "./import-sessions-section";
import { ImportGuide } from "./import-guide";
import { migrationKeys, useImportBatches } from "../hooks/migration-queries";
import {
  useImportUploadSession,
  type ImportUploadSession,
} from "../hooks/use-import-upload-session";
import {
  IMPORT_ACCEPTED_EXTENSIONS,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_UPLOAD_RECEIPT_WINDOW_MS,
  CONTRACT_TARGET_TYPE,
  TARGET_TYPES,
  targetTypeLabel,
} from "../model/labels";
import {
  CONTRACT_IMPORT_COPY,
  canHandleTarget,
  supportsContractImport,
} from "../model/contract-import";
import { canSplit, largeUploadHint, sessionFileProblem } from "../model/import-session-copy";
import { IMPORT_COPY, describeMigrationError, remainingRuns } from "../model/messages";

type Item = ImportBatchItem;

function validateFile(
  file: File | null,
  largeUpload: LargeUploadLimits | null,
): string | undefined {
  if (!file) return IMPORT_COPY.fileRequired;
  const lower = file.name.toLowerCase();
  if (!IMPORT_ACCEPTED_EXTENSIONS.some((extension) => lower.endsWith(extension))) {
    return IMPORT_COPY.extension;
  }
  if (file.size === 0) return IMPORT_COPY.emptyFile;
  if (file.size > IMPORT_MAX_FILE_BYTES) {
    return canSplit(file, largeUpload)
      ? IMPORT_COPY.largeInSession
      : sessionFileProblem(file, largeUpload);
  }
  return undefined;
}

class InvalidReceipt extends Error {}

type PendingFile = {
  file: File;
  target: string;
};

type UploadReceipt = { name: string; batchId: number };

function UploadForm({
  remaining,
  session,
  contracts,
  largeUpload,
}: {
  /** 서버가 이 사용자의 계약 가져오기를 받는지. */
  contracts: boolean;
  /** 이번 달 남은 실행 횟수. 월 제한이 없는 서버면 null, 아직 모르면 undefined다. */
  remaining: number | null | undefined;
  session: ImportUploadSession;
  /** 서버가 큰 파일을 나누어 받을 때만 있다. */
  largeUpload: LargeUploadLimits | null;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { context, role, isReadOnly } = useOfficeAccess();
  const [queue, setQueue] = useState<PendingFile[]>([]);
  const [receipts, setReceipts] = useState<UploadReceipt[]>([]);
  const [targetType, setTargetType] = useState("");
  const [fileError, setFileError] = useState<string>();
  const [targetError, setTargetError] = useState<string>();
  const [error, setError] = useState<string>();
  const [progress, setProgress] = useState<number>();
  const { canStartUpload, beginUpload, endUpload, cancelUpload } = session;
  const formSignal = useRef<AbortSignal | null>(null);
  // 한 번에 한 파일만 전송한다. 앞서 접수한 파일은 대기열에서 빼고 접수 번호만 유지한다.
  const attempt = useRef<{ file: File; target: string; key: string; expiresAt: number } | null>(
    null,
  );
  const [receiptUncertain, setReceiptUncertain] = useState(false);

  useLayoutEffect(() => {
    return () => {
      const signal = formSignal.current;
      if (signal) cancelUpload(signal);
    };
  }, [cancelUpload]);

  function discardAttempt() {
    attempt.current = null;
    setReceiptUncertain(false);
    setError(undefined);
  }

  const mutation = useMutation({
    gcTime: 0,
    retry: false,
    mutationFn: async ({
      files,
      signal,
      previousReceipts,
    }: {
      files: PendingFile[];
      signal: AbortSignal;
      previousReceipts: UploadReceipt[];
    }) => {
      const accepted: UploadReceipt[] = [];
      for (const { file, target } of files) {
        signal.throwIfAborted();
        setProgress(undefined);
        const previous = attempt.current;
        const receipt =
          previous && previous.file === file && previous.target === target
            ? previous
            : {
                file,
                target,
                key: crypto.randomUUID(),
                expiresAt: Date.now() + IMPORT_UPLOAD_RECEIPT_WINDOW_MS,
              };
        attempt.current = receipt;
        const batch = await uploadImportFile(
          {
            file,
            targetType: target,
            signal,
            idempotencyKey: receipt.key,
            asStaff: isImportStaff(role),
          },
          (loaded, total) => {
            if (!signal.aborted && attempt.current?.file === file && total > 0) {
              setProgress(loaded >= total ? 100 : Math.floor((loaded / total) * 100));
            }
          },
        );
        signal.throwIfAborted();
        if (
          batch.officeId !== context.officeId ||
          !Number.isSafeInteger(batch.batchId) ||
          batch.batchId <= 0 ||
          [...previousReceipts, ...accepted].some((item) => item.batchId === batch.batchId)
        ) {
          throw new InvalidReceipt();
        }
        queryClient.setQueryData(migrationKeys.sheets(batch.batchId), batch);
        accepted.push({ name: file.name, batchId: batch.batchId });
        setReceipts([...previousReceipts, ...accepted]);
        setQueue((current) => current.filter((item) => item.file !== file));
        const last = files[accepted.length];
        if (files.length - accepted.length === 1 && last) setTargetType(last.target);
        discardAttempt();
      }
      return accepted;
    },
    onSuccess: async (accepted, request) => {
      if (request.signal.aborted) return;
      await queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
      if (request.signal.aborted) return;
      if (request.previousReceipts.length === 0 && accepted.length === 1 && accepted[0]) {
        router.push(`/import/${accepted[0].batchId}`);
      }
    },
    onError: async (caught, request) => {
      if (request.signal.aborted) return;
      if (caught instanceof ImportUploadAccessError) {
        setError(describeMigrationError(caught, "자료 가져오기 권한을 확인하지 못했습니다."));
      } else {
        const uncertain =
          caught instanceof InvalidReceipt ||
          (caught instanceof ApiNetworkError && caught.kind !== "aborted") ||
          (caught instanceof ApiError && (caught.status === 408 || caught.status >= 500)) ||
          caught instanceof ApiContractError ||
          caught instanceof SyntaxError;
        if (uncertain) setReceiptUncertain(true);
        setError(
          uncertain
            ? "서버 접수 결과를 확인하지 못했습니다. 다시 올리기 전에 아래 가져오기 이력을 확인해 주세요."
            : describeMigrationError(caught, "파일을 올리지 못했습니다."),
        );
      }
      await queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
    },
    onSettled: (_batch, _error, request) => {
      endUpload(request.signal);
      if (formSignal.current === request.signal) formSignal.current = null;
    },
  });

  function submit() {
    if (isReadOnly || !canStartUpload() || mutation.isPending) return;
    const invalid = queue.find(({ file }) => validateFile(file, largeUpload));
    const nextFileError =
      queue.length === 0
        ? IMPORT_COPY.fileRequired
        : invalid
          ? queue.length === 1
            ? validateFile(invalid.file, largeUpload)
            : `${invalid.file.name} · ${validateFile(invalid.file, largeUpload)}`
          : undefined;
    const nextTargetError = (queue.length ? queue.some(({ target }) => !target) : !targetType)
      ? IMPORT_COPY.targetRequired
      : undefined;
    setFileError(nextFileError);
    setTargetError(nextTargetError);
    setError(undefined);
    if (nextFileError || nextTargetError) return;
    if (attempt.current && Date.now() >= attempt.current.expiresAt) {
      setError(
        "같은 접수를 확인할 수 있는 24시간이 지났습니다. 가져오기 이력을 확인한 뒤 새로 올릴 파일을 선택해 주세요.",
      );
      return;
    }
    if (typeof crypto.randomUUID !== "function") {
      setError("파일을 올리려면 보안 연결을 지원하는 브라우저로 다시 열어 주세요.");
      return;
    }
    const signal = beginUpload();
    if (!signal) return;
    formSignal.current = signal;
    setProgress(undefined);
    mutation.mutate({ files: queue, signal, previousReceipts: receipts });
  }

  const disabled = isReadOnly || mutation.isPending;
  const largeHint = largeUploadHint(largeUpload);
  const options = [...TARGET_TYPES, ...(contracts ? [CONTRACT_TARGET_TYPE] : [])].map((item) => ({
    value: item.value,
    label: item.label,
  }));
  const multiple = queue.length > 1;
  const noTarget = queue.length ? queue.some(({ target }) => !target) : !targetType;
  const missing =
    queue.length === 0 && noTarget
      ? "자료 종류와 파일을 선택하면 올릴 수 있습니다."
      : queue.length === 0
        ? "파일을 선택하면 올릴 수 있습니다."
        : noTarget
          ? "파일의 자료 종류를 선택하면 올릴 수 있습니다."
          : undefined;
  // 접수를 마쳐 대기 파일이 없는 때는 빠진 것이 아니라 끝난 것이므로 안내하지 않는다.
  const needsInput =
    missing !== undefined && !disabled && !(receipts.length > 0 && queue.length === 0);
  function addFiles(files: File[]) {
    if (disabled || receiptUncertain || !files.length) return;
    if (queue.length === 0) setReceipts([]);
    const next = [...queue];
    let duplicate = false;
    for (const file of files) {
      if (
        next.some(
          ({ file: current }) =>
            current.name === file.name &&
            current.size === file.size &&
            current.lastModified === file.lastModified,
        )
      ) {
        duplicate = true;
        continue;
      }
      next.push({ file, target: targetType });
    }
    setQueue(next);
    setFileError(duplicate ? "이미 선택한 파일은 한 번만 추가했습니다." : undefined);
    setError(undefined);
  }

  return (
    <section aria-labelledby="import-upload-title" className="flex max-w-[1075px] flex-col gap-5">
      <h2 id="import-upload-title" className="text-h3 font-semibold text-ink">
        파일 올리기
      </h2>
      {typeof remaining === "number" && remaining <= 0 ? (
        <FormNotice>{IMPORT_COPY.quotaExhausted}</FormNotice>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]">
        <SelectField
          label="가져올 자료"
          value={targetType}
          placeholder="자료 종류를 선택해 주세요"
          options={options}
          onValueChange={(value) => {
            setTargetType(value);
            setQueue((current) =>
              current.map((item) =>
                !item.target || current.length === 1 ? { ...item, target: value } : item,
              ),
            );
            discardAttempt();
            setTargetError(undefined);
          }}
          error={targetError}
          disabled={disabled || receiptUncertain}
        />
        <FileField
          id="import-file"
          label="파일 (XLS, XLSX, CSV · 최대 4MB)"
          hint={
            // 안내가 나중에 나타나도 보조 기기가 읽도록 상태 영역은 항상 그려 둔다.
            <span role="status">
              {typeof remaining === "number" ? IMPORT_COPY.quota(remaining) : null}
            </span>
          }
          accept={IMPORT_ACCEPTED_EXTENSIONS.join(",")}
          multiple
          clearAfterSelect
          file={queue[0]?.file ?? null}
          onFileChange={(_, files) => addFiles(files)}
          disabled={disabled || receiptUncertain}
          error={fileError}
        />
      </div>
      {largeHint && !isReadOnly ? (
        <p className="text-caption text-ink-2">
          {largeHint}{" "}
          <a className="underline" href="#import-sessions-title">
            여러 파일 묶음으로 이동
          </a>
        </p>
      ) : null}
      <p className="text-caption text-ink-2">
        파일을 올려도 {contracts ? "고객·매물·계약이" : "고객·매물이"} 바로 만들어지지 않습니다.
        미리보기에서 확인한 뒤 직접 실행
        {typeof remaining === "number" ? "할 때마다 1회씩 사용합니다." : "해 주세요."}
      </p>
      {contracts &&
      (targetType === "CONTRACT" || queue.some(({ target }) => target === "CONTRACT")) ? (
        <FormNotice>{CONTRACT_IMPORT_COPY.order}</FormNotice>
      ) : null}
      {typeof remaining === "number" && queue.length > remaining && remaining > 0 ? (
        <FormNotice>
          선택한 파일 수가 이번 달 남은 실행 횟수보다 많습니다. 실행할 파일을 먼저 정해 주세요.
        </FormNotice>
      ) : null}
      {receipts.length > 0 && (
        <div className="flex flex-col gap-2 rounded-control border border-line p-4">
          <p role="status" className="text-caption font-semibold text-ink">
            {receipts.length}개 파일 접수 · 이력에서 파일별 처리 결과를 확인하세요.
          </p>
          {receipts.map((item) =>
            mutation.isPending ? (
              <span key={item.batchId} className="break-all text-caption text-ink-2">
                {item.name}
              </span>
            ) : (
              <Link
                key={item.batchId}
                href={`/import/${item.batchId}`}
                className="break-all text-caption text-primary hover:underline"
              >
                {item.name} · 시트와 열 연결 확인
              </Link>
            ),
          )}
        </div>
      )}
      {queue.length > 0 && (
        <ol aria-label="접수 대기 파일" className="flex flex-col gap-3">
          {queue.map(({ file, target }, index) => (
            <li
              key={`${file.name}:${file.size}:${file.lastModified}`}
              className="flex flex-wrap items-center gap-3 rounded-control border border-line px-4 py-3"
            >
              <div className="min-w-0 flex-1 basis-36 break-all text-caption text-ink">
                <p className="font-semibold">{file.name}</p>
                <span className="text-ink-2">
                  {index === 0 && mutation.isPending
                    ? "전송 중"
                    : index === 0 && receiptUncertain
                      ? "접수 미확정"
                      : "접수 대기"}
                </span>
              </div>
              {multiple && (
                <SelectField
                  label={`${index + 1}번째 파일 종류`}
                  value={target}
                  placeholder="자료 종류 선택"
                  options={options}
                  disabled={disabled || receiptUncertain}
                  onValueChange={(value) => {
                    setQueue((current) =>
                      current.map((item) =>
                        item.file === file ? { ...item, target: value } : item,
                      ),
                    );
                    if (index === 0) discardAttempt();
                    setTargetError(undefined);
                  }}
                />
              )}
              <Button
                variant="outlined"
                size="sm"
                disabled={disabled}
                aria-label={`${file.name} 선택 해제`}
                onClick={() => {
                  const next = queue.filter((item) => item.file !== file);
                  setQueue(next);
                  if (index === 0) discardAttempt();
                  if (next.length === 1 && next[0]) setTargetType(next[0].target);
                  setFileError(undefined);
                  setTargetError(undefined);
                }}
              >
                {receiptUncertain && index === 0 ? "이력 확인 후 대기열에서 제외" : "제거"}
              </Button>
            </li>
          ))}
        </ol>
      )}
      {mutation.isPending && (
        <div className="flex flex-col gap-2">
          <progress
            aria-label="파일 전송 진행률"
            className="h-2 w-full accent-primary"
            max={100}
            value={progress}
          />
          <p className="text-caption text-ink-2" role="status">
            {progress === 100
              ? "파일 전송 완료. 서버에서 접수 결과를 확인하고 있습니다."
              : "파일을 전송하고 있습니다."}
          </p>
        </div>
      )}
      {error ? <FormAlert>{error}</FormAlert> : null}
      {isReadOnly ? (
        <p className="text-caption text-ink-2">
          읽기만 가능한 동안에는 파일을 올릴 수 없습니다. 사무소의 구독·결제 상태를 확인해 주세요.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          // 빠진 항목이 있으면 실행할 수 있는 버튼처럼 보이지 않게 한다. 누르면 빠진 칸을 알려 준다.
          variant={needsInput ? "cancel" : "submit"}
          aria-describedby={needsInput ? "import-missing" : undefined}
          isLoading={mutation.isPending}
          disabled={isReadOnly || (receipts.length > 0 && queue.length === 0)}
          onClick={submit}
        >
          {receiptUncertain
            ? "같은 접수 결과 다시 확인"
            : multiple
              ? "파일 순서대로 올리기"
              : "올리고 매핑하러 가기"}
        </Button>
        {needsInput ? (
          <p id="import-missing" className="text-caption text-ink-2">
            {missing}
          </p>
        ) : null}
      </div>
      <ImportGuide targetType={targetType} contracts={contracts} />
    </section>
  );
}

function History({ items }: { items: Item[] }) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize>(25);
  const rows = items.slice((page - 1) * size, page * size);
  return (
    <DataTable
      caption={IMPORT_COPY.historyTitle}
      rows={rows}
      getRowId={(row) => String(row.batchId)}
      getRowHref={(row) => `/import/${row.batchId}`}
      totalCount={items.length}
      page={page}
      pageSize={size}
      onPageChange={setPage}
      onPageSizeChange={(next) => {
        setSize(next);
        setPage(1);
      }}
      emptyMessage={IMPORT_COPY.historyEmpty}
      columns={[
        {
          key: "file",
          header: "파일",
          truncate: true,
          render: (row) => (
            <Link
              href={`/import/${row.batchId}`}
              className="font-semibold text-ink hover:text-primary hover:underline"
            >
              {row.fileName}
            </Link>
          ),
        },
        { key: "type", header: "종류", render: (row) => targetTypeLabel(row.targetType) },
        {
          key: "status",
          header: "상태",
          render: (row) => <BatchStatusBadge item={row} />,
        },
        {
          key: "createdAt",
          header: "올린 시각",
          render: (row) => formatSeoulDateTime(row.createdAt),
        },
      ]}
    />
  );
}

export function ImportUploadScreen() {
  const { context, role, canImport } = useOfficeAccess();
  if (!canUseImport(role, canImport)) return <ErrorScreen kind="forbidden" />;
  return <ImportWorkspace key={`${context.officeId}:${role}:${context.accessCondition}`} />;
}

function ImportWorkspace() {
  const { role } = useOfficeAccess();
  const intake = useCustomerIntake();
  const query = useImportBatches();
  const remaining = remainingRuns(query);
  const contracts = supportsContractImport(query.data, role);
  const session = useImportUploadSession();
  if (session.checkingSession) {
    return <PageSkeleton label="변경된 세션의 자료 가져오기 권한을 확인하는 중입니다." />;
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={IMPORT_COPY.uploadTitle}
        description={
          role === "OWNER"
            ? contracts
              ? CONTRACT_IMPORT_COPY.ownerDescription
              : IMPORT_COPY.uploadDescription
            : contracts
              ? CONTRACT_IMPORT_COPY.staffDescription
              : "고객과 매물 자료를 가져옵니다. 직원은 본인이 올린 파일만 확인할 수 있습니다."
        }
      />
      <DataMigrationUploadNotice hasMonthlyLimit={typeof remaining === "number"} />
      <QueryGate query={query} loadingLabel="가져오기 이력을 불러오는 중입니다.">
        {(data) =>
          // 가능 범위 확인이 끝나기 전에 짧은 안내를 먼저 보였다가 업로드 양식으로 바꾸면 아래 가져오기 이력이
          // 밀려 내려가 화면이 흔들린다. 확인이 끝날 때까지 이력 조회와 같은 불러오는 중 표시를 유지한다.
          intake.isPending ? (
            <PageSkeleton label={IMPORT_COPY.intakeChecking} />
          ) : (
            <>
              {intake.allowed ? (
                <UploadForm
                  remaining={remaining}
                  session={session}
                  contracts={contracts}
                  largeUpload={data.sessions === true ? (data.largeUpload ?? null) : null}
                />
              ) : (
                <FormNotice>{intake.notice}</FormNotice>
              )}
              {data.sessions === true ? (
                <ImportSessionsSection
                  canCreate={intake.allowed}
                  contracts={contracts}
                  largeUpload={data.largeUpload ?? null}
                />
              ) : null}
              <section aria-labelledby="import-history-title" className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 id="import-history-title" className="text-h3 font-semibold text-ink">
                    {IMPORT_COPY.historyTitle}
                  </h2>
                  <Button
                    size="sm"
                    variant="outlined"
                    isLoading={query.isFetching}
                    onClick={() => void query.refetch({ cancelRefetch: false })}
                  >
                    이력 새로고침
                  </Button>
                </div>
                {!intake.allowed && typeof remaining === "number" && (
                  <p>{IMPORT_COPY.quota(remaining)}</p>
                )}
                {data.items.some((item) => item.status === "EXECUTING") && (
                  <p role="status" className="text-caption text-ink-2">
                    실행 중인 파일이 있습니다. 처리가 끝나면 다음 파일을 실행할 수 있습니다.
                  </p>
                )}
                <History
                  items={data.items.filter((item) => canHandleTarget(role, item.targetType))}
                />
              </section>
              {role === "OWNER" && <ImportPermissions />}
            </>
          )
        }
      </QueryGate>
    </div>
  );
}
