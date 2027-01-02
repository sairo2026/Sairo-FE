"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useState } from "react";
import { ApiContractError, ApiError, ApiNetworkError } from "@/shared/api/client";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { TextLink } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { FileField } from "@/shared/components/ui/file-field";
import { SelectField } from "@/shared/components/ui/select-field";
import { isImportStaff } from "@/shared/session/import-access";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { fetchImportSession } from "../api/import-sessions.api";
import {
  AlreadySplittingError,
  OtherSessionUploadError,
  cancelImportUpload,
  fetchImportUpload,
  hashFile,
  isExistingUpload,
  sendLargeFile,
} from "../api/import-uploads.api";
import type { ImportUpload } from "../api/import-uploads.api";
import { ImportUploadAccessError, uploadImportFile } from "../api/migration.api";
import type { LargeUploadLimits } from "../api/wire";
import { importSessionKeys, ownImportSession } from "../hooks/import-session-queries";
import { migrationKeys } from "../hooks/migration-queries";
import type { ImportUploadSession } from "../hooks/use-import-upload-session";
import {
  CONTRACT_TARGET_TYPE,
  IMPORT_ACCEPTED_EXTENSIONS,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_UPLOAD_RECEIPT_WINDOW_MS,
  TARGET_TYPES,
} from "../model/labels";
import { CONTRACT_IMPORT_COPY } from "../model/contract-import";
import {
  ALREADY_SPLITTING,
  canSplit,
  checkSplitLimits,
  describeSessionUploadError,
  earlierFileText,
  earlierUpload,
  earlierUploadText,
  largeUploadHint,
  sessionFileProblem,
  settlesEarlierReceipt,
  splitHelps,
} from "../model/import-session-copy";

type QueueItem = {
  id: string;
  file: File;
  target: string;
  /** asking은 이미 넣은 파일과 같아 보여 올릴지 사용자가 고르기를 기다리는 상태다. */
  state: "waiting" | "sending" | "failed" | "interrupted" | "asking";
  phase?: "checking" | "sending" | "waiting";
  percent?: number;
  message?: string;
  /** 다른 묶음에서 올리던 파일이면 그 묶음 번호. */
  otherSessionId?: number;
  /** 줄 수가 한도를 넘어 나누어 올려야 하는 작은 파일. */
  canSplit?: boolean;
  split?: boolean;
  /** 같은 파일일 수 있다는 안내를 보고도 올리겠다고 골랐는지. */
  acceptsSame?: boolean;
  /** 큰 파일: 지금 묻고 있는 앞선 올리기와, 보고도 새로 올리겠다고 고른 것들. 자료 종류를 바꾸면 다시 묻는다. */
  askedUpload?: number;
  acceptedUploads?: number[];
  /** 접수 결과를 모를 때 같은 접수로 다시 확인하기 위한 번호와 유효 시각. */
  receipt?: Receipt;
  uploadId?: number;
  sha256?: string;
};

type Receipt = {
  key: string;
  expiresAt: number;
  /** 이 번호로 보낸 요청의 결과를 아직 모르는지. 서버가 결론을 내기 전에는 번호를 바꾸지 않는다. */
  unresolved?: boolean;
};

/**
 * 접수 결과를 모르는 작은 파일. 목록에서 빼도 남겨, 내용이 같은 파일을 다시 고르면 같은 번호로 확인한다.
 * 큰 파일은 서버가 내용 지문으로 올리던 것을 찾아 주므로 남기지 않는다.
 */
type UnresolvedFile = {
  itemId: string;
  file: File;
  target: string;
  receipt: Receipt;
  /** 내용 지문. 파일을 읽지 못해 계산하지 못했으면 없다. */
  sha256?: string;
};

/** 앞서 결과를 모르는 파일과 견준 결과. unknown이면 같은 파일인지 알 수 없어 보내지 않는다. */
type Comparison =
  | { kind: "different"; sha256?: string }
  | { kind: "same"; sha256: string; earlier: UnresolvedFile }
  | { kind: "unknown"; earlier: UnresolvedFile[] };

function isSameFile(left: File, right: File): boolean {
  return (
    left.name === right.name && left.size === right.size && left.lastModified === right.lastModified
  );
}

/** 조각으로 나누어 올리는 파일인지. */
function isLarge({ file, split }: QueueItem): boolean {
  return split === true || file.size > IMPORT_MAX_FILE_BYTES;
}

function isExpired(receipt: Receipt): boolean {
  return new Date().getTime() >= receipt.expiresAt;
}

/** 직접 올리는 작은 파일의 내용 지문. 읽지 못하면 undefined이고, 멈췄으면 그대로 던진다. */
async function fingerprint(file: File, signal: AbortSignal): Promise<string | undefined> {
  try {
    return await hashFile(file, IMPORT_MAX_FILE_BYTES, signal, () => undefined);
  } catch (error) {
    if (signal.aborted) throw error;
    return undefined;
  }
}

/** 서버는 파일 이름까지 같아야 같은 접수로 보므로, 이름만 바꾼 같은 내용은 처음 보낸 이름으로 보낸다. */
function withName(file: File, name: string): File {
  return file.name === name
    ? file
    : new File([file], name, { type: file.type, lastModified: file.lastModified });
}

/** 앞선 올리기가 여럿이면 하나씩 묻는다. 눌러도 그대로인 것처럼 보이지 않게 하나 더 있다고 알린다. */
function askText(earlier: ImportUpload, { file, acceptedUploads }: QueueItem): string {
  const more = acceptedUploads?.length ? "확인할 파일이 하나 더 있습니다. " : "";
  return more + earlierUploadText(earlier, file.name);
}

/** 접수 직전에 다시 보니 같은 원본이 이미 묶음에 있다. */
class EarlierUploadFound extends Error {
  constructor(readonly upload: ImportUpload) {
    super();
  }
}

function newReceipt(): Receipt {
  return {
    key: crypto.randomUUID(),
    expiresAt: new Date().getTime() + IMPORT_UPLOAD_RECEIPT_WINDOW_MS,
  };
}

function isUncertain(error: unknown): boolean {
  return (
    error instanceof ApiNetworkError ||
    error instanceof ApiContractError ||
    (error instanceof ApiError && (error.status === 408 || error.status >= 500))
  );
}

/** 권한·이용 상태 문제는 다음 파일도 똑같이 거절되므로 나머지를 보내지 않는다. */
function stopsQueue(error: unknown): boolean {
  return (
    error instanceof ImportUploadAccessError ||
    (error instanceof ApiError && (error.status === 401 || error.status === 403))
  );
}

function stateText(item: QueueItem): string {
  if (item.state === "waiting") return "올리기 대기";
  if (item.state === "asking") return "올릴지 확인 필요";
  if (item.state === "failed") return "올리지 못함";
  if (item.state === "interrupted") return item.uploadId ? "올리다 멈춤" : "접수 결과 확인 필요";
  const percent = item.percent === undefined ? "" : ` ${item.percent}%`;
  if (item.phase === "waiting") return `서버가 바빠 잠시 기다리는 중${percent}`;
  return item.phase === "checking" ? `파일 확인 중${percent}` : `전송 중${percent}`;
}

/**
 * 묶음에 파일을 더한다. 한 번에 한 파일씩 보내고, 한 파일이 실패해도 나머지는 이어서 보낸다.
 * 계정이 바뀌면 부모 화면이 이 양식을 없애고 보내던 요청을 끊으므로 고른 파일도 함께 사라진다.
 */
export function SessionFileUploader({
  sessionId,
  fileCount,
  maxFiles,
  uploads,
  limits,
  contracts,
  uploadSession,
  disabled,
  closedReason,
  onUploadStarted,
  onSplitStarted,
}: {
  sessionId: number;
  fileCount: number;
  maxFiles: number;
  uploads: ImportUpload[];
  limits: LargeUploadLimits | null;
  /** 서버가 계약 파일을 받는지. */
  contracts: boolean;
  uploadSession: ImportUploadSession;
  disabled: boolean;
  /** 더는 파일을 더할 수 없는 이유. 이미 고른 파일은 그대로 남겨 올리던 것을 끊지 않는다. */
  closedReason?: string;
  onUploadStarted: (uploadId: number) => void;
  onSplitStarted: (upload: ImportUpload) => void;
}) {
  const queryClient = useQueryClient();
  const { context, role } = useOfficeAccess();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [target, setTarget] = useState("");
  const [signal, setSignal] = useState<AbortSignal | null>(null);
  const [problem, setProblem] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const { beginUpload, endUpload, cancelUpload } = uploadSession;
  const running = signal !== null;
  const activeSignal = useRef<AbortSignal | null>(null);
  const unresolvedFiles = useRef<UnresolvedFile[]>([]);

  // 묶음을 볼 수 없게 되어 이 양식만 사라질 때도 보내던 요청을 끊는다.
  useLayoutEffect(() => {
    return () => {
      const active = activeSignal.current;
      if (active) cancelUpload(active);
    };
  }, [cancelUpload]);

  const locked = disabled || running;
  const options = [...TARGET_TYPES, ...(contracts ? [CONTRACT_TARGET_TYPE] : [])].map((item) => ({
    value: item.value,
    label: item.label,
  }));

  function patch(id: string, change: Partial<QueueItem>) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...change } : item)));
  }

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: importSessionKeys.all });
    void queryClient.invalidateQueries({ queryKey: importSessionKeys.uploads });
    void queryClient.invalidateQueries({ queryKey: migrationKeys.batches });
  }

  function addFiles(files: File[]) {
    if (locked || files.length === 0) return;
    setNotice(undefined);
    const problems: string[] = [];
    const next = [...items];
    for (const file of files) {
      const reason = sessionFileProblem(file, limits);
      const duplicated = next.some(({ file: known }) => isSameFile(known, file));
      if (reason) problems.push(`${file.name} · ${reason}`);
      else if (duplicated) problems.push(`${file.name} · 이미 선택한 파일입니다.`);
      else next.push({ id: crypto.randomUUID(), file, target, state: "waiting" });
    }
    setItems(next);
    setProblem(problems.length > 0 ? problems.join("\n") : undefined);
  }

  function forgetUnresolved(id: string) {
    unresolvedFiles.current = unresolvedFiles.current.filter(({ itemId }) => itemId !== id);
  }

  /** 파일이 나중에 바뀌면 읽을 수 없으므로 결과를 모르게 된 바로 그때 지문을 계산해 둔다. */
  async function keepUnresolved(item: QueueItem, receipt: Receipt) {
    // 사용자가 올리기를 멈췄어도 지문은 남겨야 하므로 멈춤 신호를 쓰지 않는다.
    const { id: itemId, file, target: type } = item;
    const sha256 =
      item.sha256 ??
      unresolvedFiles.current.find((known) => known.itemId === itemId)?.sha256 ??
      (await fingerprint(file, new AbortController().signal));
    forgetUnresolved(itemId);
    unresolvedFiles.current.push({ itemId, file, target: type, receipt, sha256 });
  }

  /** 결과를 모르는 파일 가운데 종류와 크기가 같은 것이 있을 때만 내용 지문을 견준다. */
  async function compareWithUnresolved(item: QueueItem, current: AbortSignal): Promise<Comparison> {
    // 시간이 지난 번호는 서버가 기억하지 않는다.
    unresolvedFiles.current = unresolvedFiles.current.filter(({ receipt }) => !isExpired(receipt));
    const candidates = unresolvedFiles.current.filter(
      (known) => known.target === item.target && known.file.size === item.file.size,
    );
    if (candidates.length === 0) return { kind: "different" };
    patch(item.id, {
      state: "sending",
      phase: "checking",
      percent: undefined,
      message: undefined,
    });
    const sha256 = item.sha256 ?? (await fingerprint(item.file, current));
    const same = candidates.find((known) => sha256 !== undefined && known.sha256 === sha256);
    if (sha256 !== undefined && same) return { kind: "same", sha256, earlier: same };
    const unknown = candidates.filter(
      (known) => sha256 === undefined || known.sha256 === undefined,
    );
    return unknown.length > 0
      ? { kind: "unknown", earlier: unknown }
      : { kind: "different", sha256 };
  }

  /** 앞서 보낸 파일 가운데 하나라도 같은 이름으로 지금 묶음에 있는지. 묶음을 읽지 못했으면 undefined다. */
  async function isInSession(
    earlier: UnresolvedFile[],
    current: AbortSignal,
  ): Promise<boolean | undefined> {
    try {
      const latest = ownImportSession(
        await fetchImportSession(sessionId, current),
        sessionId,
        context.officeId,
      );
      return latest.files.some(({ batch }) =>
        earlier.some(
          ({ file, target: type }) =>
            batch.fileName === file.name.trim() && batch.targetType === type,
        ),
      );
    } catch (error) {
      if (current.aborted) throw error;
      return undefined;
    }
  }

  /**
   * 접수 번호가 없는 작은 파일이 앞서 결과를 모르는 파일과 같은지 확인해, 보낼 줄을 돌려준다.
   * 같은 내용이면 앞선 번호를 이어받고, 알 수 없으면 묶음을 다시 읽어 알린 뒤 null을 돌려준다.
   */
  async function resolveEarlier(item: QueueItem, current: AbortSignal): Promise<QueueItem | null> {
    const result = await compareWithUnresolved(item, current);
    if (result.kind === "different") return { ...item, sha256: result.sha256 };
    if (result.kind === "unknown") {
      const found = await isInSession(result.earlier, current);
      refresh();
      patch(item.id, {
        state: found === undefined ? "failed" : "asking",
        message: earlierFileText(found),
      });
      return null;
    }
    const { earlier } = result;
    forgetUnresolved(earlier.itemId);
    const merged = {
      ...item,
      file: withName(item.file, earlier.file.name),
      sha256: result.sha256,
      receipt: earlier.receipt,
    };
    // 앞선 줄이 아직 목록에 있으면 이 줄이 이어받는다.
    setItems((list) =>
      list
        .filter(({ id }) => id !== earlier.itemId)
        .map((other) => (other.id === item.id ? merged : other)),
    );
    return merged;
  }

  /**
   * 파일 하나를 올린다. 이어 올리는 데 필요한 값은 단계가 끝날 때마다 줄에 남겨 둔다.
   * 서버가 그사이 올리기를 취소했거나 실패로 끝냈으면 false다. 이유는 큰 파일 상태 목록이 보여 준다.
   */
  async function send(
    item: QueueItem,
    receipt: Receipt,
    current: AbortSignal,
    onStarted: () => void,
    beforeStart: () => Promise<void>,
  ): Promise<boolean> {
    const { file, id } = item;
    const asStaff = isImportStaff(role);
    if (isLarge(item)) {
      if (!limits || !canSplit(file, limits)) throw new ImportUploadAccessError("unavailable");
      const upload = await sendLargeFile({
        file,
        targetType: item.target,
        sessionId,
        chunkBytes: limits.partBytes,
        checkLimits: () => checkSplitLimits(file, limits.partBytes, current),
        asStaff,
        signal: current,
        idempotencyKey: receipt.key,
        acceptsExisting: (uploadId = 0) => item.acceptedUploads?.includes(uploadId) === true,
        uploadId: item.uploadId,
        sha256: item.sha256,
        onHashed: (sha256) => patch(id, { sha256 }),
        beforeStart,
        onUpload: ({ uploadId }) => {
          onStarted();
          patch(id, { uploadId });
          onUploadStarted(uploadId);
        },
        onProgress: (step) => patch(id, step),
      });
      current.throwIfAborted();
      onSplitStarted(upload);
      return upload.status !== "FAILED" && upload.status !== "CANCELLED";
    }
    const batch = await uploadImportFile(
      {
        file,
        targetType: item.target,
        signal: current,
        idempotencyKey: receipt.key,
        asStaff,
        sessionId,
      },
      (loaded, total) => {
        if (total > 0) {
          patch(id, { phase: "sending", percent: Math.floor((loaded / total) * 100) });
        }
      },
    );
    current.throwIfAborted();
    if (batch.officeId !== context.officeId) {
      throw new ApiContractError("/api/import-batches", ["officeId"]);
    }
    queryClient.setQueryData(migrationKeys.sheets(batch.batchId), batch);
    return true;
  }

  /** 같은 원본이 이미 있어 접수하지 않았으면 사용자에게 물을 것. 그 밖의 오류면 undefined. */
  async function earlierFound(error: unknown, item: QueueItem, current: AbortSignal) {
    if (error instanceof EarlierUploadFound) {
      return {
        askedUpload: error.upload.uploadId,
        message: askText(error.upload, item),
      };
    }
    if (!isExistingUpload(error)) return undefined;
    const askedUpload = error.details.existingUploadId;
    const existing =
      askedUpload === undefined
        ? undefined
        : await fetchImportUpload(askedUpload, current).catch(() => undefined);
    if (existing?.sessionId !== sessionId) {
      return {
        askedUpload,
        message:
          "같은 내용의 파일을 앞서 올렸거나 지금 올리고 있습니다. 다시 올리면 같은 자료가 두 번 들어갈 수 있습니다. 같은 파일이면 빼 주세요.",
      };
    }
    // 묶음 목록은 최근 것만 담으므로, 이어서 나눠야 할 오래된 올리기는 상태 목록에 따로 넣어 준다.
    if (existing.status !== "COMPLETED") onSplitStarted(existing);
    return { askedUpload, message: askText(existing, item) };
  }

  async function run(targets: QueueItem[]) {
    if (disabled) return;
    if (targets.some((item) => !item.target)) {
      setProblem("자료 종류를 고르지 않은 파일이 있습니다. 파일마다 종류를 골라 주세요.");
      return;
    }
    const current = beginUpload();
    if (!current) return;
    activeSignal.current = current;
    setSignal(current);
    setProblem(undefined);
    setNotice(undefined);
    let sent = 0;
    for (const queued of targets) {
      let item = queued;
      if (!item.receipt && !item.acceptsSame && !isLarge(item)) {
        try {
          const resolved = await resolveEarlier(item, current);
          if (!resolved) continue;
          item = resolved;
        } catch {
          // 견주는 동안 멈췄다. 보낸 것이 없으므로 처음 상태로 돌린다.
          patch(item.id, { state: "waiting", phase: undefined, message: undefined });
          break;
        }
      }
      const known = item.receipt;
      // 큰 파일은 서버가 내용으로도 올리던 파일을 찾으므로 시간이 지났으면 새 번호로 보낸다.
      if (!isLarge(item) && known && isExpired(known)) {
        patch(item.id, {
          state: "failed",
          message:
            "같은 접수를 확인할 수 있는 24시간이 지났습니다. 아래 파일 목록에 없으면 목록에서 빼고 다시 선택해 주세요.",
        });
        continue;
      }
      // 이름과 크기만으로는 수정본인지 알 수 없어, 막지 않고 고르게 한다.
      const checksEarlier =
        (isLarge(item) || !item.acceptsSame) && item.uploadId === undefined && !known?.unresolved;
      const findEarlier = (latest: ImportUpload[]) =>
        checksEarlier
          ? earlierUpload(latest, {
              file: item.file,
              target: item.target,
              large: isLarge(item),
              accepted: item.acceptedUploads,
            })
          : undefined;
      const earlier = findEarlier(uploads);
      if (earlier) {
        patch(item.id, {
          state: "asking",
          askedUpload: earlier.uploadId,
          acceptedUploads: item.acceptedUploads,
          message: askText(earlier, item),
        });
        continue;
      }
      // 응답을 못 받은 파일은 같은 번호로 다시 보내 서버가 처음 접수를 돌려주게 한다.
      const receipt = known && !isExpired(known) ? known : newReceipt();
      // 큰 파일의 올리기 번호를 받았는지. 받았으면 접수 결과를 아는 것이다.
      let started = item.uploadId !== undefined;
      // 큰 파일의 접수를 보냈는지. 보내기 전에 멈춘 것은 접수 결과를 모르는 것이 아니다.
      let posted = !isLarge(item) || started || known?.unresolved === true;
      // 앞 파일을 나누는 중이거나 다른 창이 먼저 올렸을 수 있다. 서버는 나누기 시작한 원본을 또 받으면 새로 만들어 자료가 두 벌이 된다.
      const beforeStart = async () => {
        if (checksEarlier) {
          const found = findEarlier((await fetchImportSession(sessionId, current)).uploads);
          if (found) throw new EarlierUploadFound(found);
        }
        posted = true;
      };
      patch(item.id, {
        receipt,
        state: "sending",
        phase: undefined,
        percent: undefined,
        message: undefined,
        otherSessionId: undefined,
        canSplit: undefined,
        split: item.split,
        acceptsSame: item.acceptsSame,
        acceptedUploads: item.acceptedUploads,
      });
      try {
        const onStarted = () => {
          started = true;
        };
        const added = await send(item, receipt, current, onStarted, beforeStart);
        if (added) sent += 1;
        forgetUnresolved(item.id);
        setItems((list) => list.filter(({ id }) => id !== item.id));
        refresh();
      } catch (error) {
        const found = await earlierFound(error, item, current);
        if (found !== undefined && !current.aborted) {
          patch(item.id, { receipt: undefined, state: "asking", ...found });
          refresh();
          continue;
        }
        if (current.aborted) {
          patch(item.id, {
            ...(posted
              ? { receipt: { ...receipt, unresolved: true }, state: "interrupted" }
              : // 접수를 보내기 전에 멈췄으므로 결과를 모르는 것이 아니다.
                { receipt: undefined, state: "failed" }),
            message: "올리기를 멈췄습니다. 다시 누르면 이어서 진행합니다.",
          });
          if (!isLarge(item)) await keepUnresolved(item, { ...receipt, unresolved: true });
          break;
        }
        const large = isLarge(item);
        const uncertain = posted && isUncertain(error);
        // 앞선 요청이 접수됐는지 모르는 채 다른 이유로 거절되면, 접수를 확인할 때까지 같은 번호를 지킨다.
        const unresolved =
          uncertain || (receipt.unresolved === true && !started && !settlesEarlierReceipt(error));
        const reason = uncertain
          ? large
            ? "올리기가 도중에 멈췄습니다. 서버가 받은 부분은 남아 있으니 이어서 올려 주세요."
            : "접수됐는지 확인하지 못했습니다. 다시 확인하면 같은 접수로 처리해 두 번 올리지 않습니다."
          : describeSessionUploadError(error, {
              large,
              fileCount: fileCount + sent,
              maxFiles,
            });
        patch(item.id, {
          state: unresolved ? "interrupted" : "failed",
          canSplit:
            !large &&
            splitHelps(error) &&
            fileCount + sent < maxFiles &&
            canSplit(item.file, limits),
          otherSessionId: error instanceof OtherSessionUploadError ? error.sessionId : undefined,
          receipt: unresolved ? { ...receipt, unresolved: true } : undefined,
          ...(error instanceof ApiError && error.status === 404 ? { uploadId: undefined } : {}),
          message:
            unresolved && !uncertain
              ? `${reason} 앞서 보낸 요청이 접수됐는지는 아직 확인하지 못했습니다. 다시 시도하면 같은 접수로 확인해 두 번 올리지 않습니다.`
              : reason,
        });
        if (!large && unresolved) {
          await keepUnresolved(item, { ...receipt, unresolved: true });
        } else if (!large) {
          forgetUnresolved(item.id);
        }
        refresh();
        if (stopsQueue(error)) break;
      }
    }
    endUpload(current);
    activeSignal.current = null;
    setSignal(null);
    if (sent > 0)
      setNotice(`파일 ${sent}개를 올렸습니다. 아래에서 파일마다 열 연결을 확인해 주세요.`);
  }

  async function discard(item: QueueItem) {
    if (item.uploadId !== undefined) {
      try {
        await cancelImportUpload(item.uploadId);
      } catch (error) {
        if (error instanceof AlreadySplittingError) setNotice(ALREADY_SPLITTING);
        // 이미 사라졌거나 나누기가 끝난 올리기는 아래 서버 목록이 상태를 보여 준다. 그 밖에는 남아 있을 수 있어 줄을 지우지 않는다.
        else if (!(error instanceof ApiError && (error.status === 404 || error.status === 409))) {
          patch(item.id, {
            message: "올리기를 취소했는지 확인하지 못했습니다. 잠시 뒤 다시 취소해 주세요.",
          });
          return;
        }
      }
      refresh();
    }
    setItems((current) => current.filter(({ id }) => id !== item.id));
  }

  const waiting = items.filter(({ state }) => state === "waiting");
  const largeHint = largeUploadHint(limits);
  const resumable = uploads.some(({ status }) => status === "UPLOADING");
  return (
    <Card title="파일 더하기">
      <div className="flex flex-col gap-5">
        {closedReason ? (
          <FormNotice>{closedReason}</FormNotice>
        ) : (
          <div className="grid gap-4 lg:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]">
            <SelectField
              label="더할 자료"
              value={target}
              placeholder="자료 종류를 선택해 주세요"
              options={options}
              disabled={locked}
              onValueChange={(value) => {
                setTarget(value);
                setItems((current) =>
                  current.map((item) => (item.target ? item : { ...item, target: value })),
                );
                setProblem(undefined);
              }}
            />
            <FileField
              id="import-session-file"
              label={
                largeHint
                  ? "파일 (XLS, XLSX, CSV · 일반 최대 4MB)"
                  : "파일 (XLS, XLSX, CSV · 최대 4MB)"
              }
              accept={IMPORT_ACCEPTED_EXTENSIONS.join(",")}
              multiple
              clearAfterSelect
              file={items[0]?.file ?? null}
              onFileChange={(_, files) => addFiles(files)}
              disabled={locked}
            />
          </div>
        )}
        {largeHint && !closedReason ? (
          <p className="text-caption text-ink-2">
            {largeHint} 나눈 파일이 이 묶음에 추가됩니다. 결과의 줄 번호는 나눈 파일 기준입니다.
          </p>
        ) : null}
        {contracts &&
        (target === CONTRACT_TARGET_TYPE.value ||
          items.some((item) => item.target === CONTRACT_TARGET_TYPE.value)) ? (
          <FormNotice>{CONTRACT_IMPORT_COPY.sessionOrder}</FormNotice>
        ) : null}
        {resumable && !running && !closedReason ? (
          <FormNotice>
            아직 다 올리지 않은 큰 파일이 있습니다. 다른 창에서 올리는 중이면 그대로 두세요. 멈춘
            파일은 같은 종류로 다시 선택하면 받은 부분부터 이어서 올립니다.
          </FormNotice>
        ) : null}
        {problem ? (
          <p role="alert" className="whitespace-pre-line break-all text-caption text-danger">
            {problem}
          </p>
        ) : null}
        {items.length > 0 ? (
          <ol aria-label="올릴 파일" className="flex flex-col gap-3">
            {items.map((item, index) => (
              <li
                key={item.id}
                className="flex flex-wrap items-end gap-3 rounded-control border border-line px-4 py-3"
              >
                <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1 text-caption">
                  <p className="break-all font-semibold text-ink">{item.file.name}</p>
                  <p role="status" className="text-ink-2">
                    {stateText(item)}
                  </p>
                  {item.state === "sending" ? (
                    <progress
                      aria-label={`${item.file.name} 진행률`}
                      className="h-2 w-full accent-primary"
                      max={100}
                      value={item.percent}
                    />
                  ) : null}
                  {item.message ? (
                    <p
                      role="alert"
                      className={item.state === "asking" ? "text-ink" : "text-danger"}
                    >
                      {item.message}
                    </p>
                  ) : null}
                  {item.otherSessionId ? (
                    <TextLink href={`/import/sessions/${item.otherSessionId}`}>
                      올리던 묶음 열기
                    </TextLink>
                  ) : null}
                </div>
                <SelectField
                  label={`${index + 1}번째 파일 종류`}
                  value={item.target}
                  placeholder="자료 종류 선택"
                  options={options}
                  disabled={locked || item.uploadId !== undefined || item.receipt !== undefined}
                  onValueChange={(value) =>
                    patch(item.id, {
                      target: value,
                      acceptsSame: undefined,
                      acceptedUploads: undefined,
                      ...(item.state === "asking" ? { state: "waiting", message: undefined } : {}),
                    })
                  }
                />
                {item.state === "asking" ? (
                  <Button
                    size="sm"
                    variant="outlined"
                    disabled={locked}
                    guardDoubleClick
                    aria-label={`${item.file.name} 그대로 올리기`}
                    onClick={() =>
                      void run([
                        {
                          ...item,
                          acceptsSame: true,
                          acceptedUploads: [...(item.acceptedUploads ?? []), item.askedUpload ?? 0],
                        },
                      ])
                    }
                  >
                    그대로 올리기
                  </Button>
                ) : null}
                {item.state === "failed" || item.state === "interrupted" ? (
                  <Button
                    size="sm"
                    variant="outlined"
                    disabled={locked}
                    guardDoubleClick
                    aria-label={`${item.file.name} ${
                      item.canSplit ? "나누어 올리기" : item.uploadId ? "이어 올리기" : "다시 시도"
                    }`}
                    onClick={() => void run([item.canSplit ? { ...item, split: true } : item])}
                  >
                    {item.canSplit ? "나누어 올리기" : item.uploadId ? "이어 올리기" : "다시 시도"}
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={running}
                  aria-label={`${item.file.name} ${item.uploadId ? "올리기 취소" : "목록에서 빼기"}`}
                  onClick={() => void discard(item)}
                >
                  {item.uploadId ? "올리기 취소" : "빼기"}
                </Button>
              </li>
            ))}
          </ol>
        ) : null}
        {notice ? <FormNotice>{notice}</FormNotice> : null}
        {closedReason && items.length === 0 ? null : (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              isLoading={running}
              disabled={disabled || (!running && waiting.length === 0)}
              onClick={() => void run(waiting)}
            >
              {waiting.length > 1 ? `파일 ${waiting.length}개 올리기` : "올리기"}
            </Button>
            {signal ? (
              <Button variant="ghost" onClick={() => cancelUpload(signal)}>
                올리기 멈추기
              </Button>
            ) : null}
            {running ? (
              <p className="text-caption text-ink-2">
                올리는 동안 이 화면을 열어 두세요. 화면을 닫으면 남은 파일은 올리지 않습니다.
              </p>
            ) : null}
          </div>
        )}
      </div>
    </Card>
  );
}
