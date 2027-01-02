"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ApiError, createRequestId } from "@/shared/api/client";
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
import { ScrollArea } from "@/shared/components/ui/scroll-more-hint";
import { TextField } from "@/shared/components/ui/text-field";
import { formatCount } from "@/shared/lib/format";
import { DataMigrationUploadNotice } from "@/shared/legal/data-rights-notices";
import {
  isSessionPrincipalPending,
  readTabPrincipalEpoch,
} from "@/shared/session/session-principal";
import { checkSessionFiles, FileCheckError } from "../api/check-session-files";
import { linkStandardFiles } from "../api/link-standard-files";
import type { LeftFile } from "../api/link-standard-files";
import { canUseImport } from "@/shared/session/import-access";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import {
  SessionRunningError,
  applyImportSessionMapping,
  assertSessionAcceptsMapping,
  changedFilesOf,
  fetchImportSession,
  removeImportSessionFile,
  runImportSession,
  stopImportSession,
} from "../api/import-sessions.api";
import type {
  ChangedFile,
  ConfirmedFile,
  ImportSession,
  ImportSessionFile,
  MappingApplyResult,
  RunAction,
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
import { EDITABLE_BATCH_STATUSES, isActiveSupportLink, targetTypeLabel } from "../model/labels";
import {
  CONTRACT_IMPORT_COPY,
  canHandleTarget,
  supportsContractImport,
} from "../model/contract-import";
import {
  SESSION_ALREADY_RUNNING,
  SESSION_NOT_RUNNING,
  addClosedReason,
  changedFileReason,
  describeSessionStopError,
  describeSessionRunError,
  mappingSkipReason,
  refreshedText,
  refusesFiles,
  sessionNotSent,
  sessionOutcomeUnknown,
  sessionTargetsChanged,
  sessionTitle,
  stoppedReasonText,
  tooManyFiles,
  unfinishedText,
} from "../model/import-session-copy";
import {
  IMPORT_COPY,
  describeMigrationError,
  isOutcomeUncertain,
  remainingRuns,
  retryRowsLabel,
  retryRowsNotice,
} from "../model/messages";
import { BatchStatusBadge } from "./batch-status-badge";
import { ManagerPicker } from "./import-execution-options";
import { PropertyActivationJob } from "./property-activation-job";
import { SessionFileUploader } from "./session-file-uploader";
import { SessionUploads } from "./session-uploads";

const LINK_OUTCOME_UNKNOWN =
  "열 연결을 모두 저장했는지 확인하지 못했습니다. 자료는 아직 가져오지 않았습니다.";

const ACTION_LABEL: Record<SessionAction, string> = {
  execute: "차례대로 실행",
  "retry-failed": "다시 시도",
  stop: "멈추기",
};

/** 문장 안에서 '~할 파일'처럼 쓰는 말. */
const RUN_WORD: Record<RunAction, string> = { execute: "실행", "retry-failed": "다시 시도" };

const RUN_MODE_ACTION: Record<string, RunAction | undefined> = {
  EXECUTE: "execute",
  RETRY: "retry-failed",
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

/** 이전 지원에 맡겨 이 묶음에서 실행할 수 없는 파일. 목록에 하나라도 있으면 서버가 모두 거절하므로 보내지 않는다. */
function isManaged({ batch }: ImportSessionFile): boolean {
  return isActiveSupportLink(batch.supportRequestStatus);
}

/** 차례대로 실행할 수 있는 파일. 열 연결을 마쳤고 아직 실행하지 않은 파일이다. */
function isReady(file: ImportSessionFile): boolean {
  const { batch, sourceSystem } = file;
  return (
    (batch.status === "MAPPING" || batch.status === "PREVIEW") &&
    Boolean(sourceSystem) &&
    !isManaged(file)
  );
}

function isRetryable(file: ImportSessionFile): boolean {
  return file.batch.retryable === true && !isManaged(file);
}

type NamedChange = ChangedFile & { fileName: string };

/** 사용자가 확인한 파일과 지금 파일을 견주어 달라진 것을 모은다. */
function changesSince(
  targets: ImportSessionFile[],
  current: ImportSession,
  isTarget: (file: ImportSessionFile) => boolean,
): NamedChange[] {
  const changes = targets.flatMap(({ batch }): NamedChange[] => {
    const latest = current.files.find((file) => file.batch.batchId === batch.batchId);
    const reason = !latest
      ? "REMOVED"
      : latest.batch.version !== batch.version
        ? "VERSION_CHANGED"
        : isTarget(latest)
          ? null
          : "NOT_RUNNABLE";
    return reason ? [{ batchId: batch.batchId, fileName: batch.fileName, reason }] : [];
  });
  const added = current.files
    .filter(
      (file) =>
        isTarget(file) && !targets.some(({ batch }) => batch.batchId === file.batch.batchId),
    )
    .map(({ batch }) => ({ batchId: batch.batchId, fileName: batch.fileName, reason: "ADDED" }));
  return [...changes, ...added];
}

/** 보내기 직전에 확인하니 사용자가 본 대상과 달라 요청을 보내지 않았다. */
class TargetsChangedError extends Error {
  constructor(readonly changes: NamedChange[]) {
    super();
  }
}
/** 보내기 직전에 확인하니 묶음이 이미 실행 중이라 요청을 보내지 않았다. */
class AlreadyRunningError extends Error {}
/** 보내기 직전의 상태를 읽지 못해 요청을 보내지 않았다. */
class NotSentError extends Error {}

type ActionRequest =
  | { action: "stop"; runGeneration: number | null | undefined }
  | {
      action: RunAction;
      /** 사용자가 확인한 순간의 대상 파일. 이 파일과 버전 그대로 보낸다. */
      targets: ImportSessionFile[];
      managingMembershipId?: number;
    };

function isConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409;
}

/** 권한이나 요청 횟수 때문에 거절된 것은 앞서 보낸 요청이 처리됐는지 알려 주지 않는다. */
function settlesEarlierRun(error: unknown): boolean {
  return (
    !isOutcomeUncertain(error) &&
    !(error instanceof ApiError && [401, 403, 429].includes(error.status))
  );
}

/** 요청이 끝난 뒤 보일 안내. */
type Feedback = {
  text: string;
  tone: "alert" | "notice";
  /** 확인한 것과 달라진 파일. */
  changes?: string[];
  /** 거절된 뒤라 묶음을 다시 읽었는지도 함께 알려야 하는지. */
  tellsRefresh?: boolean;
};

/** 이 화면이 보내 서버가 받은 실행. 새로고침하면 사라진다. */
type SentRun = {
  action: RunAction;
  targets: ImportSessionFile[];
  /** 서버가 받았을 때의 묶음 변경 시각. 이보다 앞선 상태는 이 실행의 결과가 아니다. */
  acceptedAt: string;
  /** 끝난 것을 처음 본 때의 묶음 변경 시각. 그 뒤 바뀌었으면 다른 실행의 결과일 수 있다. */
  endedAt: string | null;
};

function isSeenIn(run: SentRun, session: ImportSession): boolean {
  return new Date(session.updatedAt).getTime() >= new Date(run.acceptedAt).getTime();
}

const RUN_ORDER = ["CUSTOMER", "PROPERTY"];

/** 서버가 실행하는 순서. 고객, 매물, 계약 순서이고 종류가 같으면 번호 순서다. */
function byRunOrder({ batch: left }: ImportSessionFile, { batch: right }: ImportSessionFile) {
  const rank = (type: string) => {
    const index = RUN_ORDER.indexOf(type);
    return index < 0 ? RUN_ORDER.length : index;
  };
  return rank(left.targetType) - rank(right.targetType) || left.batchId - right.batchId;
}

/** 확인한 파일이 바뀌어 멈춘 실행의 파일을 나눠 보인다. 이번에 보낸 목록을 모르면 지금 상태로만 나눈다. */
function ChangedStopSummary({ session, run }: { session: ImportSession; run: SentRun | null }) {
  const isRetry = session.runMode === "RETRY";
  const { stoppedBatchId } = session;
  const latestOf = (batchId: number | null | undefined) =>
    session.files.find(({ batch }) => batch.batchId === batchId)?.batch;
  const names = (files: ImportSessionFile[]) =>
    files
      .map(({ batch }) => {
        const failed = (latestOf(batch.batchId) ?? batch).status === "FAILED";
        return `${batch.fileName}${failed ? " (실패)" : ""}`;
      })
      .join(", ") || "없음";

  const sent = [...(run?.targets ?? [])].sort(byRunOrder);
  const position = sent.findIndex(({ batch }) => batch.batchId === stoppedBatchId);
  const stopped = sent[position];
  const others = session.files.filter(({ batch }) => batch.batchId !== stoppedBatchId);
  const available = others.filter(isRetry ? isRetryable : isReady);
  const ended = others.filter(
    (file) => ["COMPLETED", "FAILED"].includes(file.batch.status) && !available.includes(file),
  );
  return (
    <section aria-label="멈춘 실행의 파일" className="flex flex-col gap-2 break-all">
      {stopped ? (
        <DetailList
          items={[
            { label: "이번에 끝난 파일", value: names(sent.slice(0, position)) },
            { label: "멈춘 파일", value: stopped.batch.fileName },
            { label: "시작하지 않은 파일", value: names(sent.slice(position + 1)) },
          ]}
        />
      ) : (
        <>
          <p className="text-caption text-ink-2">
            이번에 실행한 파일 목록을 알 수 없어 파일들의 지금 상태만 보여 줍니다.
          </p>
          <DetailList
            items={[
              { label: "지금 끝난 상태인 파일", value: names(ended) },
              {
                label: "멈춘 파일",
                value: latestOf(stoppedBatchId)?.fileName ?? "묶음에서 빠진 파일",
              },
              {
                label: isRetry ? "지금 다시 처리할 수 있는 파일" : "지금 실행할 수 있는 파일",
                value: names(available),
              },
            ]}
          />
        </>
      )}
    </section>
  );
}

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
  const limits =
    list.data?.sessions === true && !list.isError ? (list.data.largeUpload ?? null) : null;
  const [tracked, setTracked] = useState<ImportUpload[]>([]);
  // 이 화면의 양식이 올리고 있는 큰 파일. 양식이 진행률을 보이므로 아래 서버 목록에서는 뺀다.
  const [localUploads, setLocalUploads] = useState<number[]>([]);
  // 실행 확인 창을 연 순간의 대상. 창을 열어 둔 사이 목록이 바뀌어도 확인받는 범위는 바뀌지 않는다.
  const [confirming, setConfirming] = useState<{
    ready: ImportSessionFile[];
    deferred: ImportSessionFile[];
    duplicates: ImportSessionFile[];
    reports: Record<number, string>;
    recovery: boolean;
    epoch: number;
    /** 창을 열 때 묶음에 있던 파일. 그 뒤에 생긴 파일은 이번 실행에 들어가지 않는다고 알린다. */
    known: number[];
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
  // 처리 결과를 모르는 요청의 키. 내용(파일 목록과 버전, 담당자)이 같을 때만 같은 키로 이어 간다.
  const runKeys = useRef(new Map<string, string>());
  const store = useStoreImportSession(session.sessionId);
  const { files, summary } = session;
  const running = session.status === "RUNNING";
  const busy = isSessionBusy(session);
  const [sentRun, setSentRun] = useState<SentRun | null>(null);
  if (sentRun && sentRun.endedAt === null && !running && isSeenIn(sentRun, session)) {
    setSentRun({ ...sentRun, endedAt: session.updatedAt });
  }
  const stoppedRun =
    sentRun?.endedAt === session.updatedAt &&
    sentRun.action === RUN_MODE_ACTION[session.runMode ?? ""]
      ? sentRun
      : null;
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
   * 보내기 직전에 다시 읽어, 사용자가 확인한 파일과 그대로 같을 때만 보낸다.
   * 다시 읽은 버전은 견주는 데만 쓴다. 보내는 것은 언제나 사용자가 확인한 파일과 버전이다.
   */
  async function confirmTargets(action: RunAction, targets: ImportSessionFile[]) {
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
    if (isSessionBusy(current)) throw new AlreadyRunningError();
    const checked =
      action === "execute" && confirming
        ? [...targets, ...confirming.deferred, ...confirming.duplicates]
        : targets;
    const changes = changesSince(checked, current, action === "execute" ? isReady : isRetryable);
    if (changes.length > 0) throw new TargetsChangedError(changes);
  }

  async function run(request: Exclude<ActionRequest, { action: "stop" }>) {
    const { action, targets, managingMembershipId } = request;
    const epoch = readTabPrincipalEpoch("member");
    if (
      isSessionPrincipalPending("member") ||
      (action === "execute" && confirming?.epoch !== epoch)
    )
      throw new NotSentError();
    await confirmTargets(action, targets);
    if (
      !active.current ||
      isSessionPrincipalPending("member") ||
      epoch !== readTabPrincipalEpoch("member")
    )
      throw new NotSentError();
    const files: ConfirmedFile[] = targets
      .map(({ batch }) => ({ batchId: batch.batchId, version: batch.version }))
      .sort((left, right) => left.batchId - right.batchId);
    const content = JSON.stringify([action, managingMembershipId ?? null, files]);
    const known = runKeys.current.get(content);
    const idempotencyKey = known ?? createRequestId();
    runKeys.current.set(content, idempotencyKey);
    try {
      const latest = await runImportSession({
        sessionId: session.sessionId,
        action,
        files,
        managingMembershipId,
        idempotencyKey,
      });
      runKeys.current.delete(content);
      // 파일이 많으면 앞부분만 온다. 그때는 묶음 전체의 건수로 판단한다.
      const hasReady =
        typeof latest.nextFileAfter === "number"
          ? latest.summary.ready > 0
          : latest.files.some(isReady);
      // 앞서 보낸 요청의 답을 이제 받았다. 그사이 멈췄으면 이번에 새로 시작한 것이 아니다.
      const replayedIdle =
        known !== undefined && action === "execute" && !isSessionBusy(latest) && hasReady;
      return { latest, replayedIdle };
    } catch (error) {
      if (settlesEarlierRun(error)) runKeys.current.delete(content);
      throw error;
    }
  }

  /** 서버가 알려 준 파일의 이름. 확인한 파일에도 지금 목록에도 없으면 번호를 보이지 않고 없다고 알린다. */
  function describeChanges(changes: ChangedFile[], action: RunAction, known: ImportSessionFile[]) {
    return changes.map(({ batchId, reason }) => {
      const file = [...known, ...files].find(({ batch }) => batch.batchId === batchId);
      const name = file?.batch.fileName ?? "이 화면에 없는 파일";
      return `${name} · ${changedFileReason(reason, RUN_WORD[action])}`;
    });
  }

  const actionMutation = useMutation({
    mutationFn: async (request: ActionRequest) => {
      const { latest, replayedIdle } =
        request.action === "stop"
          ? {
              latest: await stopImportSession({
                sessionId: session.sessionId,
                runGeneration: request.runGeneration,
              }),
              replayedIdle: false,
            }
          : await run(request);
      return {
        latest: ownImportSession(latest, session.sessionId, context.officeId),
        replayedIdle,
      };
    },
    onMutate: () => {
      setFeedback(undefined);
      setApplied(undefined);
    },
    onSuccess: async ({ latest, replayedIdle }, request) => {
      setConfirming(null);
      if (request.action !== "stop") {
        const { action, targets } = request;
        setSentRun({ action, targets, acceptedAt: latest.updatedAt, endedAt: null });
      }
      if (replayedIdle) setFeedback({ tone: "notice", text: SESSION_NOT_RUNNING });
      await store(latest);
      void queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
    },
    onError: async (caught, request) => {
      setConfirming(null);
      const label = ACTION_LABEL[request.action];
      if (caught instanceof NotSentError || caught instanceof AlreadyRunningError) {
        setFeedback({
          tone: "alert",
          text: caught instanceof NotSentError ? sessionNotSent(label) : SESSION_ALREADY_RUNNING,
        });
      } else if (isOutcomeUncertain(caught)) {
        setFeedback({ tone: "alert", text: sessionOutcomeUnknown(label) });
      } else if (request.action === "stop") {
        setFeedback({
          tone: "alert",
          text: describeSessionStopError(caught, label),
          tellsRefresh: isConflict(caught),
        });
      } else {
        const { action, targets } = request;
        const word = RUN_WORD[action];
        const isLocal = caught instanceof TargetsChangedError;
        setFeedback({
          tone: "alert",
          text: isLocal
            ? sessionTargetsChanged(word)
            : describeSessionRunError(caught, word, label),
          changes: isLocal
            ? caught.changes.map(
                ({ fileName, reason }) => `${fileName} · ${changedFileReason(reason, word)}`,
              )
            : describeChanges(changedFilesOf(caught), action, targets),
          tellsRefresh: isLocal || isConflict(caught) || refusesFiles(caught),
        });
      }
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
      else await stopImport(request.batchId, file.batch.version);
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
              ? "그사이 파일의 상태가 바뀌었습니다."
              : describeMigrationError(caught, `${label} 요청을 처리하지 못했습니다.`),
        tellsRefresh: isConflict(caught),
      });
      await confirmLatest();
    },
  });

  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const checkingFiles = useRef(false);
  const [checkingNumber, setCheckingNumber] = useState(1);
  const preflight = useMutation({
    onSettled: () => {
      checkingFiles.current = false;
    },
    mutationFn: ({ targets }: { targets: ImportSessionFile[]; deferred: ImportSessionFile[] }) =>
      checkSessionFiles(
        targets,
        context.officeId,
        session.sessionId,
        () => active.current,
        setCheckingNumber,
      ),
    onMutate: () => setFeedback(undefined),
    onSuccess: ({ reports, epoch, recovery, duplicates }, { targets, deferred }) => {
      if (
        !active.current ||
        isSessionPrincipalPending("member") ||
        epoch !== readTabPrincipalEpoch("member")
      )
        return;
      setManagerId(undefined);
      setConfirming({
        recovery,
        ready: targets.filter(({ batch }) => !duplicates.has(batch.batchId)),
        duplicates: targets.filter(({ batch }) => duplicates.has(batch.batchId)),
        deferred,
        reports,
        epoch,
        known: files.map(({ batch }) => batch.batchId),
        waiting: summary.waitingMapping,
        waitingBeforeContract: files.filter(
          (file) =>
            isEditable(file) &&
            !isReady(file) &&
            !isManaged(file) &&
            file.batch.targetType !== "CONTRACT",
        ).length,
      });
    },
    onError: async (error) => {
      if (!active.current) return;
      setFeedback({
        tone: "alert",
        text: error instanceof FileCheckError ? error.notice : sessionNotSent("실행"),
        changes:
          error instanceof FileCheckError && error.changedFile
            ? [error.changedFile + " · " + changedFileReason("VERSION_CHANGED", "실행")]
            : undefined,
      });
      await confirmLatest();
    },
  });
  const [sourceName, setSourceName] = useState<string>();
  const [sourceError, setSourceError] = useState<string>();
  const [leftFiles, setLeftFiles] = useState<LeftFile[]>([]);
  /** 방금 바꾼 열 연결을 파일 화면이 옛 값으로 보이지 않게 한다. */
  const forgetMappings = () => {
    for (const queryKey of [
      migrationKeys.batches,
      ["migration", "batch"],
      ["migration", "suggestion"],
    ])
      void queryClient.invalidateQueries({ queryKey });
  };
  // 양식 그대로인 파일의 열 연결을 저장하고, 준비된 파일을 모두 모아 실행 확인으로 이어 간다.
  const importAll = useMutation({
    mutationFn: async (request: { targets: ImportSessionFile[]; sourceSystem: string }) => {
      const left = await linkStandardFiles(request.targets, {
        sourceSystem: request.sourceSystem,
        officeId: context.officeId,
        sessionId: session.sessionId,
        current: () => active.current,
        onProgress: setCheckingNumber,
      });
      const latest = ownImportSession(
        await fetchImportSession(session.sessionId),
        session.sessionId,
        context.officeId,
      );
      return { left, latest };
    },
    onMutate: () => {
      setFeedback(undefined);
      setLeftFiles([]);
    },
    onSuccess: async ({ left, latest }) => {
      checkingFiles.current = false;
      if (!active.current) return;
      await store(latest);
      forgetMappings();
      // 그사이 다른 탭에서 연결을 마쳐 준비된 파일은 실행 확인에 들어가므로 남긴 파일로 알리지 않는다.
      const targets = latest.files.filter(isReady);
      const readyIds = new Set(targets.map(({ batch }) => batch.batchId));
      setLeftFiles(left.filter(({ batchId }) => !readyIds.has(batchId)));
      if (!active.current) return;
      if (isSessionBusy(latest)) {
        setFeedback({
          tone: "alert",
          text: "열 연결은 저장했지만 이 묶음이 이미 실행 중이라 새로 시작하지 않았습니다. 실행이 끝나면 남은 파일을 실행해 주세요.",
        });
        return;
      }
      if (targets.length === 0) {
        setFeedback({
          tone: "alert",
          text: "자동으로 연결할 수 있는 파일이 없어 가져오지 않았습니다. 아래 파일의 열 연결을 직접 확인해 주세요.",
        });
        return;
      }
      checkingFiles.current = true;
      preflight.mutate({ targets, deferred: [] });
    },
    onError: async (error) => {
      checkingFiles.current = false;
      if (!active.current) return;
      setFeedback({
        tone: "alert",
        text:
          error instanceof FileCheckError
            ? error.notice
            : isOutcomeUncertain(error)
              ? LINK_OUTCOME_UNKNOWN
              : describeMigrationError(error, LINK_OUTCOME_UNKNOWN),
      });
      forgetMappings();
      await confirmLatest();
    },
  });
  const pending =
    actionMutation.isPending ||
    fileMutation.isPending ||
    preflight.isPending ||
    importAll.isPending;
  const blocked = inputLocked || pending || unconfirmed;
  // 서버가 묶음 기능을 닫으면 읽기, 멈추기, 빼기만 된다. 거절될 단추를 누르게 두지 않는다.
  const sessionsClosed = list.data !== undefined && list.data.sessions !== true;
  const cannotStart = blocked || sessionsClosed;
  const maxFiles = session.sessionMaxFiles;
  const activationScope = { sessionId: session.sessionId };
  const ready = files.filter(isReady);
  const unlinked = files.filter(
    (file) => isEditable(file) && !file.sourceSystem && !isManaged(file),
  );
  // 그 뒤에 직접 연결했거나 묶음에서 뺀 파일은 남긴 목록에서도 지운다.
  const leftNow = leftFiles.filter(({ batchId }) =>
    unlinked.some(({ batch }) => batch.batchId === batchId),
  );
  // 같은 묶음에서 이미 쓴 출처 이름이 하나면 그대로 이어 쓴다.
  const usedSources = [...new Set(files.flatMap((file) => file.sourceSystem || []))];
  const sourceSystem = sourceName ?? (usedSources.length === 1 ? (usedSources[0] ?? "") : "");
  function startImportAll() {
    if (checkingFiles.current || cannotStart || busy) return;
    const name = sourceSystem.trim();
    setSourceError(name ? undefined : IMPORT_COPY.sourceSystemRequired);
    if (!name) return;
    checkingFiles.current = true;
    importAll.mutate({ targets: unlinked, sourceSystem: name });
  }
  const priorFiles = ready.filter(
    (file) => file.batch.targetType === "CUSTOMER" || file.batch.targetType === "PROPERTY",
  );
  const contracts = ready.filter((file) => file.batch.targetType === "CONTRACT");
  const acceptsContracts = supportsContractImport(list.data, role);
  // 계약을 받지 않는 서버에서 계약도 가져오는 것처럼 적지 않는다.
  const runOrder = acceptsContracts || contracts.length > 0 ? "고객, 매물, 계약" : "고객, 매물";
  const canSeparate =
    priorFiles.length > 0 &&
    contracts.length > 0 &&
    priorFiles.length + contracts.length === ready.length;
  const retryable = files.filter(isRetryable);
  const retryRows = retryable.reduce(
    (sum, { batch }) => ({
      failed: sum.failed + (batch.failedCount ?? 0),
      unprocessed: sum.unprocessed + (batch.unprocessedCount ?? 0),
    }),
    { failed: 0, unprocessed: 0 },
  );
  const retryNotice = retryRowsNotice(retryRows);
  // 한 묶음의 파일 수 한도와 같아 보통은 넘지 않는다. 넘으면 일부를 빼고 보내지 않고 이유를 알린다.
  const overLimit = running
    ? []
    : [
        ...(ready.length > maxFiles ? [tooManyFiles(ready.length, "실행", maxFiles)] : []),
        ...(retryable.length > maxFiles
          ? [tooManyFiles(retryable.length, "다시 시도", maxFiles)]
          : []),
      ];
  const confirmingType = (type: string) =>
    (confirming?.ready ?? []).some(({ batch }) => batch.targetType === type);
  const hasContract = confirmingType("CONTRACT");
  const hasProperty = confirmingType("PROPERTY");
  const needsManager = role === "OWNER" && (hasProperty || hasContract);
  const missingChoice = Boolean(confirming?.recovery && (!needsManager || managerId === undefined));
  const stoppedFile = files.find(({ batch }) => batch.batchId === session.stoppedBatchId)?.batch;
  const mappingTargets = (file: ImportSessionFile) =>
    files.filter(
      (other) =>
        other !== file && isEditable(other) && other.batch.targetType === file.batch.targetType,
    ).length;
  const serverUploads = session.uploads.filter(
    ({ uploadId, status }) => status !== "UPLOADING" || !localUploads.includes(uploadId),
  );
  const unfinished = session.uploads.flatMap((upload) => {
    const reason = unfinishedText(session.uploads, upload);
    return reason ? [{ uploadId: upload.uploadId, fileName: upload.fileName, reason }] : [];
  });
  const addedSince = confirming
    ? files.filter(({ batch }) => !confirming.known.includes(batch.batchId)).length
    : 0;
  const closedReason = sessionsClosed
    ? "지금은 묶음에 파일을 더할 수 없습니다."
    : session.canAddFiles === false
      ? addClosedReason(files.length, maxFiles)
      : undefined;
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
          {!running && session.stoppedReason === "FILE_CHANGED" ? (
            <ChangedStopSummary session={session} run={stoppedRun} />
          ) : null}
          {feedback ? (
            feedback.tone === "alert" ? (
              <FormAlert>
                {feedback.text}
                {feedback.tellsRefresh
                  ? ` ${refreshedText(unconfirmed ? (pending ? "checking" : "stale") : "fresh")}`
                  : null}
              </FormAlert>
            ) : (
              <FormNotice>{feedback.text}</FormNotice>
            )
          ) : null}
          {feedback?.changes?.length ? (
            <ScrollArea label="바뀐 파일 목록" className="max-h-60">
              <ul aria-label="바뀐 파일" className="flex flex-col gap-1 text-caption text-ink">
                {feedback.changes.map((change, index) => (
                  <li key={`${index}:${change}`} className="break-all">
                    {change}
                  </li>
                ))}
              </ul>
            </ScrollArea>
          ) : null}
          {overLimit.map((text) => (
            <FormNotice key={text}>{text}</FormNotice>
          ))}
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
          {leftNow.length > 0 ? (
            <ScrollArea label="직접 확인할 파일 목록" className="max-h-60">
              <p className="text-caption font-semibold text-ink">
                아래 파일 {leftNow.length}개는 이번 실행에 넣지 않았습니다. 파일을 열어 확인해
                주세요.
              </p>
              <ul
                aria-label="직접 확인할 파일"
                className="flex flex-col gap-1 text-caption text-ink"
              >
                {leftNow.map(({ batchId, fileName, reason }) => (
                  <li key={batchId} className="break-all">
                    {fileName} · {reason}
                  </li>
                ))}
              </ul>
            </ScrollArea>
          ) : null}
          {sessionsClosed ? (
            <FormNotice>
              지금은 묶음에 파일을 더하거나 차례대로 실행할 수 없습니다. 이미 올린 파일은 아래에서
              하나씩 열어 이어서 가져올 수 있고, 마친 결과도 그대로 볼 수 있습니다.
            </FormNotice>
          ) : null}
          {!running && !sessionsClosed && unlinked.length > 0 ? (
            <div className="grid gap-3 rounded-control border border-line px-4 py-3">
              <p className="text-caption text-ink-2">
                열 연결이 남은 파일이 {unlinked.length}개 있습니다. 사이로 양식 그대로인 파일은
                자동으로 연결하고, 준비된 파일을 모두 확인한 뒤 실행할지 묻습니다. 열 이름이 다른
                파일은 넣지 않고 따로 알려 드립니다.
              </p>
              <TextField
                label={IMPORT_COPY.sourceSystemLabel}
                required
                value={sourceSystem}
                maxLength={50}
                disabled={blocked || busy}
                onValueChange={(value) => {
                  setSourceName(value);
                  setSourceError(undefined);
                }}
                error={sourceError}
                hint="이 자료를 어디에서 가져왔는지 적습니다. 예시 · 기존 매물 장부. 같은 출처의 자료는 다음에도 같은 이름을 써야 중복을 찾을 수 있습니다."
              />
              <div>
                <Button
                  disabled={blocked || busy}
                  isLoading={importAll.isPending}
                  guardDoubleClick
                  onClick={startImportAll}
                >
                  전체 가져오기
                </Button>
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {importAll.isPending ? (
              <p role="status">
                열 연결을 확인하고 있습니다({importAll.variables.targets.length}개 중{" "}
                {checkingNumber}번째). 끝날 때까지 이 화면을 열어 두세요.
              </p>
            ) : null}
            {preflight.isPending ? (
              <p role="status">
                파일별 열 연결과 미리보기를 확인하고 있습니다({preflight.variables.targets.length}개
                중 {checkingNumber}번째). 서버가 다른 파일을 처리하는 중이면 몇 분 걸릴 수 있습니다.
              </p>
            ) : null}
            {running ? (
              <Button
                variant="outlined"
                disabled={pending || unconfirmed}
                guardDoubleClick
                isLoading={actionMutation.isPending}
                onClick={() =>
                  actionMutation.mutate({ action: "stop", runGeneration: session.runGeneration })
                }
              >
                다음 파일부터 멈추기
              </Button>
            ) : (
              <Button
                variant={unlinked.length > 0 ? "outlined" : "submit"}
                disabled={cannotStart || busy || ready.length === 0 || ready.length > maxFiles}
                isLoading={preflight.isPending}
                onClick={() => {
                  if (checkingFiles.current) return;
                  checkingFiles.current = true;
                  preflight.mutate({ targets: ready, deferred: [] });
                }}
              >
                차례대로 실행
              </Button>
            )}
            {!running && canSeparate ? (
              <div className="grid gap-2">
                <Button
                  variant="outlined"
                  disabled={cannotStart || busy || priorFiles.length > maxFiles}
                  onClick={() => {
                    if (checkingFiles.current) return;
                    checkingFiles.current = true;
                    preflight.mutate({ targets: priorFiles, deferred: contracts });
                  }}
                >
                  고객·매물 먼저 실행
                </Button>
                <p className="text-caption text-ink-2">
                  처음 옮기는 자료라면 고객과 매물을 먼저 가져오세요. 완료 후 같은 출처의 원본
                  번호로 계약 미리보기를 다시 확인하고 실행하세요.
                </p>
              </div>
            ) : null}
            {!running && retryable.length > 0 ? (
              <Button
                variant="outlined"
                disabled={cannotStart || busy || retryable.length > maxFiles}
                guardDoubleClick
                isLoading={
                  actionMutation.isPending && actionMutation.variables?.action === "retry-failed"
                }
                onClick={() =>
                  actionMutation.mutate({ action: "retry-failed", targets: retryable })
                }
              >
                {retryRows.unprocessed > 0 ? retryRowsLabel(retryRows) : "실패한 줄 다시 시도"}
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
                : `열 연결을 마친 파일을 ${runOrder} 순서로 한 번에 실행합니다. 처리는 한 파일씩 이어집니다.`}
          </p>
          {!running && retryNotice ? (
            <p className="text-caption text-ink-2">{retryNotice}</p>
          ) : null}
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
                  {isManaged(file) ? (
                    <p className="text-caption text-ink-2">
                      이전 지원에 맡긴 파일이라 이 묶음에서는 실행하지 않습니다.
                    </p>
                  ) : null}
                  {!busy && !isManaged(file) && isRetryClosed(file) ? (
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
                        disabled={cannotStart || busy}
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

      <PropertyActivationJob
        scope={activationScope}
        enabled={files.some(
          ({ batch }) =>
            batch.targetType === "PROPERTY" && ["COMPLETED", "FAILED"].includes(batch.status),
        )}
        isLocked={inputLocked}
      />

      <SessionUploads
        uploads={serverUploads}
        tracked={tracked}
        disabled={blocked}
        limits={limits}
        uploadSession={uploadSession}
      />
      <SessionFileUploader
        sessionId={session.sessionId}
        fileCount={files.length}
        maxFiles={maxFiles}
        uploads={serverUploads}
        limits={limits}
        contracts={acceptsContracts}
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
              열 연결을 마친 파일 {confirming?.ready.length ?? 0}개를 {runOrder} 순서로 하나씩
              실행합니다. 미리보기에서 오류로 표시된 줄은 가져오지 않고 실패로 남습니다.
            </p>
            {unfinished.length > 0 ? (
              <FormNotice>
                <span className="block">
                  아래 원본은 일부나 전체가 이번 실행에서 빠질 수 있습니다. 모두 가져오려면 실행하지
                  말고 올리기를 먼저 마쳐 주세요.
                </span>
                {unfinished.map(({ uploadId, fileName, reason }) => (
                  <span key={uploadId} className="block break-all">
                    {fileName} · {reason}
                  </span>
                ))}
              </FormNotice>
            ) : null}
            {addedSince > 0 ? (
              <FormNotice>
                이 창을 연 뒤 묶음에 파일 {addedSince}개가 더 생겼습니다. 이번 실행에는 들어가지
                않습니다. 함께 실행하려면 창을 닫고 열 연결을 마친 뒤 다시 눌러 주세요.
              </FormNotice>
            ) : null}
            <ScrollArea label="실행할 파일 목록" className="max-h-40">
              <ul aria-label="실행할 파일" className="flex flex-col gap-1 text-caption text-ink-2">
                {confirming?.ready.map(({ batch }) => (
                  <li key={batch.batchId} className="break-all">
                    <span>{batch.fileName}</span>
                    <span className="block">{confirming.reports[batch.batchId]}</span>
                  </li>
                ))}
              </ul>
            </ScrollArea>
            {confirming && confirming.duplicates.length > 0 ? (
              <details>
                <summary>
                  모든 행이 중복된 파일 {confirming.duplicates.length}개는 실행하지 않습니다.
                </summary>
                <ul aria-label="중복으로 건너뛸 파일">
                  {confirming.duplicates.map(({ batch }) => (
                    <li className="break-all" key={batch.batchId}>
                      {batch.fileName} · {confirming.reports[batch.batchId]}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {confirming && confirming.deferred.length > 0 ? (
              <p>
                계약 파일 {confirming.deferred.length}개는 이번에 실행하지 않습니다. 고객과 매물의
                결과를 확인한 뒤 계약을 다시 확인해 주세요.
              </p>
            ) : null}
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
            {confirming?.recovery && !needsManager ? (
              <FormNotice>
                이 묶음은 대표가 담당자를 직접 선택해야 합니다. 파일별 미리보기에서 대상을
                확인하세요.
              </FormNotice>
            ) : null}
            {needsManager ? (
              <ManagerPicker
                explicit={confirming?.recovery}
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
        confirmDisabled={missingChoice || cannotStart || busy}
        isPending={actionMutation.isPending}
        guardConfirm
        onConfirm={() => {
          if (!confirming || cannotStart || busy || missingChoice) return;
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
  if (!canUseImport(role, canImport)) return <ErrorScreen kind="forbidden" />;
  return (
    <AuthorizedSession key={`${context.officeId}:${role}:${sessionId}`} sessionId={sessionId} />
  );
}
