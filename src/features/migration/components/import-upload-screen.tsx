"use client";

import { useCustomerIntake } from "@/shared/components/feedback/launch-availability";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useLayoutEffect, useRef, useState } from "react";
import type { ImportBatchListResponse } from "@/lib/api/contracts/migration.schema";
import { ApiContractError, ApiError, ApiNetworkError } from "@/shared/api/client";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { StatusBadge } from "@/shared/components/feedback/page-parts";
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
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { ImportUploadAccessError, uploadImportFile } from "../api/migration.api";
import { ImportGuide } from "./import-guide";

// 시연 빌드에서만 '시험 자료 내려받기'를 불러온다. 켜지 않으면 null이 되어 운영 번들에 들어가지 않는다.
const DemoTestDataPanel =
  process.env.NEXT_PUBLIC_API_MOCKING === "enabled" &&
  process.env.NEXT_PUBLIC_DEMO_MODE === "enabled"
    ? dynamic(() => import("@/mocks/demo/test-data-panel"))
    : null;
import { migrationKeys, useImportBatches } from "../hooks/migration-queries";
import {
  useImportUploadSession,
  type ImportUploadSession,
} from "../hooks/use-import-upload-session";
import {
  BATCH_STATUS,
  IMPORT_ACCEPTED_EXTENSIONS,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MONTHLY_LIMIT,
  IMPORT_UPLOAD_RECEIPT_WINDOW_MS,
  TARGET_TYPES,
  targetTypeLabel,
} from "../model/labels";
import { IMPORT_COPY, describeMigrationError } from "../model/messages";

type Item = ImportBatchListResponse["items"][number];

function validateFile(file: File | null): string | undefined {
  if (!file) return IMPORT_COPY.fileRequired;
  const lower = file.name.toLowerCase();
  if (!IMPORT_ACCEPTED_EXTENSIONS.some((extension) => lower.endsWith(extension))) {
    return IMPORT_COPY.extension;
  }
  if (file.size === 0) return IMPORT_COPY.emptyFile;
  if (file.size > IMPORT_MAX_FILE_BYTES) return IMPORT_COPY.tooLarge;
  return undefined;
}

function UploadForm({ remaining, session }: { remaining: number; session: ImportUploadSession }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const [file, setFile] = useState<File | null>(null);
  const [targetType, setTargetType] = useState("");
  const [fileError, setFileError] = useState<string>();
  const [targetError, setTargetError] = useState<string>();
  const [error, setError] = useState<string>();

  const [progress, setProgress] = useState<number>();
  const { canStartUpload, beginUpload, endUpload, cancelUpload } = session;
  const formSignal = useRef<AbortSignal | null>(null);
  const attempt = useRef<{ key: string; expiresAt: number } | null>(null);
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
    mutationFn: (request: Parameters<typeof uploadImportFile>[0]) =>
      uploadImportFile(request, (loaded, total) => {
        if (!request.signal?.aborted) {
          setProgress(loaded >= total ? 100 : Math.floor((loaded / total) * 100));
        }
      }),
    onSuccess: async (batch, request) => {
      if (request.signal?.aborted) return;
      queryClient.setQueryData(migrationKeys.sheets(batch.batchId), batch);
      await queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
      if (request.signal?.aborted) return;
      discardAttempt();
      setFile(null);
      router.push(`/import/${batch.batchId}`);
    },
    onError: async (caught, request) => {
      if (request.signal?.aborted) return;
      if (caught instanceof ImportUploadAccessError) {
        setError(describeMigrationError(caught, "자료 이전 권한을 확인하지 못했습니다."));
        return;
      }
      const uncertain =
        (caught instanceof ApiNetworkError && caught.kind !== "aborted") ||
        (caught instanceof ApiError && caught.status >= 500) ||
        caught instanceof ApiContractError ||
        caught instanceof SyntaxError;
      setReceiptUncertain(uncertain);
      if (uncertain) {
        setError(
          "서버 접수 결과를 확인하지 못했습니다. 다시 올리기 전에 아래 자료 이전 이력을 확인해 주세요.",
        );
        await queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
      } else {
        setError(describeMigrationError(caught, "파일을 올리지 못했습니다."));
      }
    },
    onSettled: (_batch, _error, request) => {
      endUpload(request.signal);
      if (formSignal.current === request.signal) formSignal.current = null;
    },
  });

  function submit() {
    if (isReadOnly || !canStartUpload()) return;
    const nextFileError = validateFile(file);
    const nextTargetError = targetType === "" ? IMPORT_COPY.targetRequired : undefined;
    setFileError(nextFileError);
    setTargetError(nextTargetError);
    setError(undefined);
    if (nextFileError || nextTargetError || !file) return;
    if (attempt.current && Date.now() >= attempt.current.expiresAt) {
      setError(
        "같은 접수를 확인할 수 있는 24시간이 지났습니다. 이전 이력을 확인한 뒤 새로 올릴 파일을 선택해 주세요.",
      );
      return;
    }
    if (attempt.current === null) {
      if (typeof crypto.randomUUID !== "function") {
        setError("파일을 올리려면 보안 연결을 지원하는 브라우저로 다시 열어 주세요.");
        return;
      }
      attempt.current = {
        key: crypto.randomUUID(),
        expiresAt: Date.now() + IMPORT_UPLOAD_RECEIPT_WINDOW_MS,
      };
    }
    const signal = beginUpload();
    if (!signal) return;
    formSignal.current = signal;
    setProgress(undefined);
    mutation.mutate({
      file,
      targetType,
      signal,
      idempotencyKey: attempt.current.key,
    });
  }

  return (
    <section aria-labelledby="import-upload-title" className="flex max-w-[1075px] flex-col gap-6">
      <h2 id="import-upload-title" className="text-h3 font-semibold text-ink">
        파일 올리기
      </h2>
      {remaining <= 0 ? <FormNotice>{IMPORT_COPY.quotaExhausted}</FormNotice> : null}
      <SelectField
        label="이전할 자료"
        value={targetType}
        placeholder="자료 종류를 선택해 주세요"
        options={TARGET_TYPES.map((item) => ({ value: item.value, label: item.label }))}
        onValueChange={(value) => {
          setTargetType(value);
          discardAttempt();
          setTargetError(undefined);
        }}
        error={targetError}
        disabled={isReadOnly || mutation.isPending}
      />
      <ImportGuide targetType={targetType} />
      {DemoTestDataPanel ? <DemoTestDataPanel /> : null}
      <FileField
        id="import-file"
        label="파일 (XLS, XLSX, CSV · 최대 4MB)"
        hint={<span role="status">{IMPORT_COPY.quota(remaining, IMPORT_MONTHLY_LIMIT)}</span>}
        accept={IMPORT_ACCEPTED_EXTENSIONS.join(",")}
        file={file}
        onFileChange={(next) => {
          setFile(next);
          discardAttempt();
          setFileError(undefined);
        }}
        disabled={isReadOnly || mutation.isPending}
        error={fileError}
      />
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
          결제가 지연되어 읽기만 가능한 동안에는 파일을 올릴 수 없습니다.
        </p>
      ) : null}
      <div>
        <Button isLoading={mutation.isPending} disabled={isReadOnly} onClick={submit}>
          {receiptUncertain ? "같은 접수 결과 다시 확인" : "올리고 매핑하러 가기"}
        </Button>
      </div>
    </section>
  );
}

function BatchStatusBadge({ status }: { status: string }) {
  const label = BATCH_STATUS[status];
  return <StatusBadge tone={label?.tone ?? "gray"} label={label?.label ?? status} />;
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
          render: (row) => <BatchStatusBadge status={row.status} />,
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
  const { context, isReadOnly, role } = useOfficeAccess();
  if (role !== "OWNER") return <ErrorScreen kind="forbidden" />;
  return <ImportWorkspace key={`${context.officeId}:${isReadOnly}`} />;
}

function ImportWorkspace() {
  const intake = useCustomerIntake();
  const query = useImportBatches();
  const session = useImportUploadSession();
  if (session.checkingSession) {
    return <PageSkeleton label="변경된 세션의 자료 이전 권한을 확인하는 중입니다." />;
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={IMPORT_COPY.uploadTitle} description={IMPORT_COPY.uploadDescription} />
      <DataMigrationUploadNotice />
      <QueryGate query={query} loadingLabel="이전 이력을 불러오는 중입니다.">
        {(data) =>
          // 가능 범위 확인이 끝나기 전에 짧은 안내를 먼저 보였다가 업로드 양식으로 바꾸면 아래 이전 이력이
          // 밀려 내려가 화면이 흔들린다. 확인이 끝날 때까지 이력 조회와 같은 불러오는 중 표시를 유지한다.
          intake.isPending ? (
            <PageSkeleton label={IMPORT_COPY.intakeChecking} />
          ) : (
            <>
              {intake.allowed ? (
                <UploadForm remaining={data.remainingThisMonth} session={session} />
              ) : (
                <FormNotice>{intake.notice}</FormNotice>
              )}
              <section aria-labelledby="import-history-title" className="flex flex-col gap-4">
                <h2 id="import-history-title" className="text-h3 font-semibold text-ink">
                  {IMPORT_COPY.historyTitle}
                </h2>
                <History items={data.items} />
              </section>
            </>
          )
        }
      </QueryGate>
    </div>
  );
}
