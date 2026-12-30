"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/shared/api/client";
import { useIdempotencyKeyHolder } from "@/shared/api/idempotency-key";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { useCustomerIntake } from "@/shared/components/feedback/launch-availability";
import { DetailList, TextLink } from "@/shared/components/feedback/page-parts";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { PageHeader } from "@/shared/components/ui/page-header";
import { formatCount } from "@/shared/lib/format";
import { DataMigrationUploadNotice } from "@/shared/legal/data-rights-notices";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  SessionRunningError,
  applyImportSessionMapping,
  assertSessionAcceptsMapping,
  fetchImportSession,
  removeImportSessionFile,
  runImportSessionAction,
} from "../api/import-sessions.api";
import type {
  ImportSession,
  ImportSessionFile,
  MappingApplyResult,
  SessionAction,
} from "../api/import-sessions.api";
import type { ImportUpload } from "../api/import-uploads.api";
import { stopImport } from "../api/migration.api";
import {
  importSessionKeys,
  isSessionBusy,
  ownImportSession,
  useImportSession,
  useStoreImportSession,
} from "../hooks/import-session-queries";
import { migrationKeys, useImportBatches } from "../hooks/migration-queries";
import { useImportUploadSession } from "../hooks/use-import-upload-session";
import type { ImportUploadSession } from "../hooks/use-import-upload-session";
import { EDITABLE_BATCH_STATUSES, targetTypeLabel } from "../model/labels";
import {
  CONTRACT_IMPORT_COPY,
  canHandleTarget,
  supportsContractImport,
} from "../model/contract-import";
import {
  addClosedReason,
  describeSessionActionError,
  mappingSkipReason,
  sessionNotSent,
  sessionOutcomeUnknown,
  sessionTargetsChanged,
  sessionTitle,
  stoppedReasonText,
} from "../model/import-session-copy";
import {
  IMPORT_COPY,
  describeMigrationError,
  isOutcomeUncertain,
  remainingRuns,
} from "../model/messages";
import { BatchStatusBadge } from "./batch-status-badge";
import { ManagerPicker } from "./import-execution-options";
import { SessionFileUploader } from "./session-file-uploader";
import { SessionUploads } from "./session-uploads";

const ACTION_LABEL: Record<SessionAction, string> = {
  execute: "차례대로 실행",
  "retry-failed": "실패한 줄 다시 시도",
  stop: "멈추기",
};

type FileRequest =
  | { kind: "mapping"; file: ImportSessionFile }
  | { kind: "remove"; file: ImportSessionFile }
  | { kind: "stop"; file: ImportSessionFile };

const FILE_ACTION_LABEL: Record<FileRequest["kind"], string> = {
  mapping: "열 연결 적용",
  remove: "묶음에서 빼기",
  stop: "파일 멈추기",
};

function isEditable({ batch }: ImportSessionFile): boolean {
  return EDITABLE_BATCH_STATUSES.includes(batch.status);
}

function openLabel({ batch, sourceSystem }: ImportSessionFile): string {
  if (batch.status === "EXECUTING") return "진행 보기";
  if (!EDITABLE_BATCH_STATUSES.includes(batch.status)) return "결과 확인";
  return sourceSystem ? "미리보기 확인" : "시트와 열 연결 확인";
}

/** 끝났지만 남은 줄을 다시 처리할 수 없는 파일인지. */
function isRetryClosed({ batch }: ImportSessionFile): boolean {
  return (
    batch.retryable === false &&
    (batch.status === "COMPLETED" || batch.status === "FAILED") &&
    (batch.failedCount ?? 0) + (batch.unprocessedCount ?? 0) > 0
  );
}

/** 서버가 차례대로 실행할 파일. 열 연결을 마쳤고 아직 실행하지 않은 파일이다. */
function isReady({ batch, sourceSystem }: ImportSessionFile): boolean {
  return (batch.status === "MAPPING" || batch.status === "PREVIEW") && Boolean(sourceSystem);
}

function isRetryable({ batch }: ImportSessionFile): boolean {
  return batch.retryable === true;
}

/** 두 목록의 파일과 그 내용(버전)이 같은지. */
function sameFiles(left: ImportSessionFile[], right: ImportSessionFile[]): boolean {
  const marks = (files: ImportSessionFile[]) =>
    files
      .map(({ batch }) => `${batch.batchId}:${batch.version}`)
      .sort()
      .join();
  return marks(left) === marks(right);
}

/** 보내기 직전에 확인하니 사용자가 본 대상과 달라 요청을 보내지 않았다. */
class TargetsChangedError extends Error {}
/** 보내기 직전의 상태를 읽지 못해 요청을 보내지 않았다. */
class NotSentError extends Error {}

type ActionRequest = {
  action: SessionAction;
  /** 사용자가 확인한 순간의 대상 파일. 멈추기에는 없다. */
  targets?: ImportSessionFile[];
  managingMembershipId?: number;
};

/** 묶음의 상태를 나타내는 값. 이 값이 그대로면 응답을 못 받은 요청이 아직 처리되지 않은 것으로 본다. */
function stateOf({ status, updatedAt, files }: ImportSession) {
  return [
    status,
    updatedAt,
    files.map(({ batch }) => [batch.batchId, batch.status, batch.version]),
  ];
}

/** 요청이 끝난 뒤 보일 안내. */
type Feedback = { text: string; tone: "alert" | "notice" };

function SessionBody({
  session,
  uploadSession,
  refetch,
}: {
  session: ImportSession;
  uploadSession: ImportUploadSession;
  /** 묶음을 다시 읽는다. 읽지 못했으면 false다. */
  refetch: () => Promise<boolean>;
}) {
  const queryClient = useQueryClient();
  const { context, isReadOnly, role } = useOfficeAccess();
  const intake = useCustomerIntake();
  const list = useImportBatches();
  const remaining = remainingRuns(list);
  const limits = list.data?.largeUpload ?? null;
  const [tracked, setTracked] = useState<ImportUpload[]>([]);
  // 이 화면의 양식이 올리고 있는 큰 파일. 양식이 진행률을 보이므로 아래 서버 목록에서는 뺀다.
  const [localUploads, setLocalUploads] = useState<number[]>([]);
  // 실행 확인 창을 연 순간의 대상. 창을 열어 둔 사이 목록이 바뀌어도 확인받는 범위는 바뀌지 않는다.
  const [confirming, setConfirming] = useState<{
    ready: ImportSessionFile[];
    /** 열 연결이 남은 파일 수와, 그중 계약보다 먼저 가져와야 할 고객·매물 파일 수. */
    waiting: number;
    waitingBeforeContract: number;
  } | null>(null);
  const [managerId, setManagerId] = useState<number>();
  const [fileRequest, setFileRequest] = useState<FileRequest | null>(null);
  const [feedback, setFeedback] = useState<Feedback>();
  const [applied, setApplied] = useState<MappingApplyResult>();
  // 요청 뒤 최신 상태를 아직 다시 읽지 못했는지. 확인되기 전에는 실행 버튼을 막는다.
  const [unconfirmed, setUnconfirmed] = useState(false);
  const keys = useIdempotencyKeyHolder();
  const store = useStoreImportSession(session.sessionId);
  const { files, summary } = session;
  const running = session.status === "RUNNING";
  const busy = isSessionBusy(session);
  const inputLocked = isReadOnly || !intake.allowed;

  // 실행이 끝나면 이력도 한 번 더 읽어 두 화면의 건수를 맞춘다.
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy) {
      void queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
    }
    wasBusy.current = busy;
  }, [busy, queryClient]);

  /** 요청이 끝난 뒤 최신 상태를 읽는다. 읽을 때까지 같은 요청을 다시 보내지 못하게 한다. */
  async function confirmLatest() {
    setUnconfirmed(true);
    void queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
    if (await refetch()) setUnconfirmed(false);
  }

  /**
   * 서버는 실행할 파일을 골라 받지 않고 그 순간 준비된 파일을 모두 실행한다.
   * 그래서 보내기 직전에 다시 읽어, 사용자가 확인한 파일과 그대로 같을 때만 보낸다.
   */
  async function confirmTargets(action: SessionAction, targets: ImportSessionFile[]) {
    let current: ImportSession;
    try {
      current = ownImportSession(
        await fetchImportSession(session.sessionId),
        session.sessionId,
        context.officeId,
      );
    } catch {
      throw new NotSentError();
    }
    const actual = current.files.filter(action === "execute" ? isReady : isRetryable);
    if (isSessionBusy(current) || !sameFiles(actual, targets)) throw new TargetsChangedError();
    return current;
  }

  const actionMutation = useMutation({
    mutationFn: async ({ targets, ...request }: ActionRequest) => {
      const current = targets ? await confirmTargets(request.action, targets) : session;
      return ownImportSession(
        await runImportSessionAction({
          ...request,
          sessionId: session.sessionId,
          // 응답을 못 받은 뒤 묶음이 그대로면 같은 키로 다시 보내고, 상태가 바뀌었으면 새 요청으로 본다.
          idempotencyKey: keys.keyFor({ ...request, state: stateOf(current) }),
        }),
        session.sessionId,
        context.officeId,
      );
    },
    onMutate: () => {
      setFeedback(undefined);
      setApplied(undefined);
    },
    onSuccess: async (latest) => {
      keys.discard();
      setConfirming(null);
      await store(latest);
      void queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
    },
    onError: async (caught, { action }) => {
      setConfirming(null);
      const label = ACTION_LABEL[action];
      if (caught instanceof TargetsChangedError || caught instanceof NotSentError) {
        // 보낸 요청이 없으므로 앞서 결과를 모르는 요청의 키는 그대로 둔다.
        setFeedback({
          tone: "alert",
          text:
            caught instanceof TargetsChangedError
              ? sessionTargetsChanged(action === "execute" ? "실행" : "다시 시도")
              : sessionNotSent(label),
        });
        await confirmLatest();
        return;
      }
      const uncertain = isOutcomeUncertain(caught);
      if (!uncertain) keys.discard();
      setFeedback({
        tone: "alert",
        text: uncertain ? sessionOutcomeUnknown(label) : describeSessionActionError(caught, label),
      });
      await confirmLatest();
    },
  });

  const fileMutation = useMutation({
    mutationFn: async ({ kind, file }: FileRequest) => {
      const request = { sessionId: session.sessionId, batchId: file.batch.batchId };
      if (kind === "mapping") {
        await assertSessionAcceptsMapping(request.sessionId);
        return applyImportSessionMapping(request);
      }
      if (kind === "remove") await removeImportSessionFile(request);
      else await stopImport(request.batchId);
      return undefined;
    },
    onMutate: () => {
      setFeedback(undefined);
      setApplied(undefined);
    },
    onSuccess: async (result, { kind, file }) => {
      setFileRequest(null);
      setApplied(result);
      if (kind === "remove") {
        setFeedback({
          tone: "notice",
          text: `${file.batch.fileName} 파일을 묶음에서 뺐습니다. 올린 파일은 가져오기 이력에 남아 있습니다.`,
        });
      }
      if (kind === "mapping") {
        // 적용받은 파일의 화면이 이전 연결을 보이지 않게 한다.
        await queryClient.invalidateQueries({ queryKey: ["migration", "batch"] });
        await queryClient.invalidateQueries({ queryKey: ["migration", "suggestion"] });
      }
      await confirmLatest();
    },
    onError: async (caught, { kind }) => {
      setFileRequest(null);
      const label = FILE_ACTION_LABEL[kind];
      setFeedback({
        tone: "alert",
        text: isOutcomeUncertain(caught)
          ? sessionOutcomeUnknown(label)
          : caught instanceof SessionRunningError
            ? IMPORT_COPY.mappingLockedByRun
            : caught instanceof ApiError && caught.status === 409
              ? "그사이 파일의 상태가 바뀌었습니다. 최신 상태로 바꿨으니 다시 확인해 주세요."
              : describeMigrationError(caught, `${label} 요청을 처리하지 못했습니다.`),
      });
      await confirmLatest();
    },
  });

  const pending = actionMutation.isPending || fileMutation.isPending;
  const blocked = inputLocked || pending || unconfirmed;
  const retryable = files.filter(isRetryable);
  const confirmingType = (type: string) =>
    (confirming?.ready ?? []).some(({ batch }) => batch.targetType === type);
  const hasContract = confirmingType("CONTRACT");
  const hasProperty = confirmingType("PROPERTY");
  const needsManager = role === "OWNER" && (hasProperty || hasContract);
  const stoppedFile = files.find(({ batch }) => batch.batchId === session.stoppedBatchId)?.batch;
  const mappingTargets = (file: ImportSessionFile) =>
    files.filter(
      (other) =>
        other !== file && isEditable(other) && other.batch.targetType === file.batch.targetType,
    ).length;
  const serverUploads = session.uploads.filter(
    ({ uploadId, status }) => status !== "UPLOADING" || !localUploads.includes(uploadId),
  );
  const closedReason = session.canAddFiles === false ? addClosedReason(files.length) : undefined;
  const nameOf = (batchId: number) =>
    files.find(({ batch }) => batch.batchId === batchId)?.batch.fileName ?? "파일";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={sessionTitle(session.name)}
        description="여러 파일을 한 묶음으로 가져옵니다."
        actions={
          <>
            <span role="status">
              {running ? (
                <Badge tone="amber" statusGroup="progress">
                  {session.runMode === "RETRY" ? "다시 처리 중" : "실행 중"}
                </Badge>
              ) : null}
            </span>
            <TextLink href="/import">가져오기 이력</TextLink>
          </>
        }
      />
      <DataMigrationUploadNotice hasMonthlyLimit={typeof remaining === "number"} />
      {intake.notice && !intake.isPending ? <FormNotice>{intake.notice}</FormNotice> : null}
      {isReadOnly ? (
        <FormNotice>
          지금은 읽기만 가능합니다. 대표가 구독·결제 상태를 확인해 이용을 시작하면 다시 진행할 수
          있습니다.
        </FormNotice>
      ) : null}

      <Card title="남은 작업">
        <div className="flex flex-col gap-5">
          <DetailList
            items={[
              { label: "열 연결 필요", value: `${summary.waitingMapping}개` },
              { label: "실행 대기", value: `${summary.ready}개` },
              { label: "실행 중", value: `${summary.executing}개` },
              { label: "실행 완료", value: `${summary.completed}개` },
              { label: "실패", value: `${summary.failed}개` },
              ...(summary.cancelled > 0
                ? [{ label: "취소", value: `${summary.cancelled}개` }]
                : []),
              {
                label: "끝난 파일의 줄",
                value: `성공 ${formatCount(summary.succeededRows)}건 · 실패 ${formatCount(summary.failedRows)}건 · 중복 제외 ${formatCount(summary.skippedRows)}건`,
              },
            ]}
          />
          {!running && session.stoppedReason ? (
            <FormNotice>
              {stoppedReasonText(session.stoppedReason, stoppedFile?.fileName)}
            </FormNotice>
          ) : null}
          {feedback ? (
            feedback.tone === "alert" ? (
              <FormAlert>{feedback.text}</FormAlert>
            ) : (
              <FormNotice>{feedback.text}</FormNotice>
            )
          ) : null}
          {applied ? (
            <div role="status" className="flex flex-col gap-1 text-caption text-ink-2">
              <p className="font-semibold text-ink">
                열 연결을 파일 {applied.applied.length}개에 적용했습니다. 실행하기 전에 파일마다
                미리보기를 확인해 주세요.
              </p>
              {applied.skipped.map(({ batchId, reason }) => (
                <p key={batchId} className="break-all">
                  {nameOf(batchId)} · {mappingSkipReason(reason)}
                </p>
              ))}
            </div>
          ) : null}
          {unconfirmed && !pending ? (
            <div className="flex flex-wrap items-center gap-3">
              <p role="status" className="text-caption text-ink-2">
                최신 상태를 확인하지 못했습니다. 확인되면 이어서 진행할 수 있습니다.
              </p>
              <Button size="sm" variant="outlined" onClick={() => void confirmLatest()}>
                상태 다시 확인
              </Button>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {running ? (
              <Button
                variant="outlined"
                disabled={pending || unconfirmed}
                guardDoubleClick
                isLoading={actionMutation.isPending}
                onClick={() => actionMutation.mutate({ action: "stop" })}
              >
                다음 파일부터 멈추기
              </Button>
            ) : (
              <Button
                disabled={blocked || busy || summary.ready === 0}
                onClick={() =>
                  setConfirming({
                    ready: files.filter(isReady),
                    waiting: summary.waitingMapping,
                    waitingBeforeContract: files.filter(
                      (file) =>
                        isEditable(file) && !isReady(file) && file.batch.targetType !== "CONTRACT",
                    ).length,
                  })
                }
              >
                차례대로 실행
              </Button>
            )}
            {!running && retryable.length > 0 ? (
              <Button
                variant="outlined"
                disabled={blocked || busy}
                guardDoubleClick
                isLoading={
                  actionMutation.isPending && actionMutation.variables?.action === "retry-failed"
                }
                onClick={() =>
                  actionMutation.mutate({ action: "retry-failed", targets: retryable })
                }
              >
                실패한 줄 다시 시도
              </Button>
            ) : null}
          </div>
          <p className="text-caption text-ink-2">
            {running
              ? `지금 처리 중인 파일은 끝까지 진행합니다. 화면을 닫아도 실행은 이어집니다.${
                  session.runMode === "EXECUTE"
                    ? " 실행하는 동안에는 다른 파일의 열 연결을 바꿀 수 없습니다. 남은 파일은 실행이 끝난 뒤 확인하고 따로 실행해 주세요."
                    : ""
                }`
              : summary.ready === 0
                ? "열 연결을 마친 파일이 있으면 실행할 수 있습니다."
                : "열 연결을 마친 파일을 고객, 매물, 계약 순서로 하나씩 실행합니다."}
          </p>
          {!running && retryable.some(({ batch }) => batch.targetType !== "CUSTOMER") ? (
            <p className="text-caption text-ink-2">
              다시 시도한 줄은 처음 실행할 때의 담당자를 그대로 씁니다. 그 사람이 더는 담당할 수
              없으면 다시 시도한 사람이 담당합니다.
              {role === "OWNER" ? " 담당자를 바꾸려면 파일을 열어 다시 처리해 주세요." : null}
            </p>
          ) : null}
        </div>
      </Card>

      <Card title={`파일 ${files.length}개`}>
        {files.length === 0 ? (
          <p className="text-caption text-ink-2">
            아직 파일이 없습니다. 아래에서 파일을 더해 주세요.
          </p>
        ) : (
          <ul aria-label="묶음의 파일" className="flex flex-col gap-3">
            {files.map((file) => {
              const { batch } = file;
              const targets = file.sourceSystem && isEditable(file) ? mappingTargets(file) : 0;
              return (
                <li
                  key={batch.batchId}
                  className="flex flex-col gap-3 rounded-control border border-line px-4 py-3"
                >
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="break-all text-caption font-semibold text-ink">
                        {batch.fileName}
                      </p>
                      <p className="break-all text-caption text-ink-2">
                        {[
                          targetTypeLabel(batch.targetType),
                          file.selectedSheetName,
                          batch.rowCount !== null && batch.rowCount !== undefined
                            ? `${formatCount(batch.rowCount)}줄`
                            : null,
                          isEditable(file) && !file.sourceSystem ? "열 연결 필요" : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <BatchStatusBadge item={batch} />
                  </div>
                  {!busy && isRetryClosed(file) ? (
                    <p className="text-caption text-ink-2">
                      남은 줄이 있지만 지금은 다시 처리할 수 없습니다. 결과 확인에서 줄마다 원인을
                      확인해 주세요.
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-3">
                    <TextLink href={`/import/${batch.batchId}?session=${session.sessionId}`}>
                      {openLabel(file)}
                    </TextLink>
                    {targets > 0 ? (
                      <Button
                        size="sm"
                        variant="outlined"
                        disabled={blocked || busy}
                        aria-label={`${batch.fileName}의 열 연결을 다른 파일에도 적용`}
                        onClick={() => setFileRequest({ kind: "mapping", file })}
                      >
                        다른 파일에도 열 연결 적용
                      </Button>
                    ) : null}
                    {isEditable(file) ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={blocked || busy}
                        aria-label={`${batch.fileName} 묶음에서 빼기`}
                        onClick={() => setFileRequest({ kind: "remove", file })}
                      >
                        묶음에서 빼기
                      </Button>
                    ) : null}
                    {batch.status === "EXECUTING" ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={pending || unconfirmed}
                        aria-label={`${batch.fileName} 멈추기`}
                        onClick={() => setFileRequest({ kind: "stop", file })}
                      >
                        이 파일 멈추기
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <SessionUploads uploads={serverUploads} tracked={tracked} disabled={blocked} />
      <SessionFileUploader
        sessionId={session.sessionId}
        fileCount={files.length}
        uploads={serverUploads}
        limits={limits}
        contracts={supportsContractImport(list.data, role)}
        uploadSession={uploadSession}
        // 큰 파일을 받는 서버인지 알기 전에는 4MB 한도로 잘못 막지 않도록 기다린다.
        disabled={inputLocked || list.isPending}
        closedReason={closedReason}
        onUploadStarted={(uploadId) =>
          setLocalUploads((current) => [...current.filter((id) => id !== uploadId), uploadId])
        }
        onSplitStarted={(upload) =>
          setTracked((current) => [
            ...current.filter(({ uploadId }) => uploadId !== upload.uploadId),
            upload,
          ])
        }
      />

      <ConfirmDialog
        isOpen={confirming !== null}
        title="차례대로 실행하시겠습니까?"
        message={
          <div className="flex flex-col gap-3">
            <p>
              열 연결을 마친 파일 {confirming?.ready.length ?? 0}개를 고객, 매물, 계약 순서로 하나씩
              실행합니다. 미리보기에서 오류로 표시된 줄은 가져오지 않고 실패로 남습니다.
            </p>
            {confirming && confirming.waiting > 0 ? (
              <p>
                열 연결이 남은 파일 {confirming.waiting}개는 실행하지 않습니다. 실행이 끝난 뒤 열
                연결을 마치고 따로 실행해 주세요.
              </p>
            ) : null}
            {confirming && hasContract && confirming.waitingBeforeContract > 0 ? (
              <p>{CONTRACT_IMPORT_COPY.sessionMissingBefore(confirming.waitingBeforeContract)}</p>
            ) : null}
            {typeof remaining === "number" ? <p>{IMPORT_COPY.quota(remaining)}</p> : null}
            {needsManager ? (
              <ManagerPicker
                serverDefault
                contract={hasContract}
                property={hasProperty}
                value={managerId}
                disabled={blocked}
                onChange={setManagerId}
              />
            ) : null}
          </div>
        }
        confirmLabel="실행"
        isPending={actionMutation.isPending}
        guardConfirm
        onConfirm={() => {
          if (!confirming) return;
          actionMutation.mutate({
            action: "execute",
            targets: confirming.ready,
            managingMembershipId: needsManager ? managerId : undefined,
          });
        }}
        onCancel={() => {
          if (!actionMutation.isPending) setConfirming(null);
        }}
      />
      <ConfirmDialog
        isOpen={fileRequest !== null}
        title={
          fileRequest?.kind === "mapping"
            ? "다른 파일에도 열 연결을 적용하시겠습니까?"
            : fileRequest?.kind === "remove"
              ? "파일을 묶음에서 빼시겠습니까?"
              : "이 파일의 실행을 멈추시겠습니까?"
        }
        message={
          fileRequest?.kind === "mapping"
            ? `${fileRequest.file.batch.fileName}의 열 연결을 종류와 열 이름이 같고 아직 실행하지 않은 파일에 적용합니다. 그 파일에 이미 저장한 열 연결이 있으면 바뀝니다.`
            : fileRequest?.kind === "remove"
              ? `${fileRequest.file.batch.fileName} 파일을 이 묶음에서만 뺍니다. 올린 파일은 가져오기 이력에 남습니다.`
              : "이미 저장한 줄은 그대로 남습니다. 남은 줄은 나중에 이어서 처리할 수 있습니다."
        }
        confirmLabel={
          fileRequest?.kind === "mapping"
            ? "적용"
            : fileRequest?.kind === "remove"
              ? "빼기"
              : "멈추기"
        }
        isPending={fileMutation.isPending}
        guardConfirm
        onConfirm={() => {
          if (fileRequest) fileMutation.mutate(fileRequest);
        }}
        onCancel={() => {
          if (!fileMutation.isPending) setFileRequest(null);
        }}
      />
    </div>
  );
}

function AuthorizedSession({ sessionId }: { sessionId: number }) {
  const { role } = useOfficeAccess();
  const queryClient = useQueryClient();
  const query = useImportSession(sessionId);
  const uploadSession = useImportUploadSession();
  if (uploadSession.checkingSession) {
    return <PageSkeleton label="변경된 세션의 자료 가져오기 권한을 확인하는 중입니다." />;
  }
  return (
    <QueryGate query={query} loadingLabel="묶음을 불러오는 중입니다.">
      {(session) =>
        session.files.every((file) => canHandleTarget(role, file.batch.targetType)) ? (
          <SessionBody
            session={session}
            uploadSession={uploadSession}
            refetch={async () => {
              await queryClient.invalidateQueries({ queryKey: importSessionKeys.uploads });
              return (await query.refetch()).isSuccess;
            }}
          />
        ) : (
          <ErrorScreen kind="forbidden" />
        )
      }
    </QueryGate>
  );
}

export function ImportSessionScreen({ sessionId }: { sessionId: number }) {
  const { role, canImport, context } = useOfficeAccess();
  if (role !== "OWNER" && !(role === "AGENT" && canImport)) return <ErrorScreen kind="forbidden" />;
  return (
    <AuthorizedSession key={`${context.officeId}:${role}:${sessionId}`} sessionId={sessionId} />
  );
}
