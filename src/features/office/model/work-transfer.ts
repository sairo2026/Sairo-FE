import { TRANSFER_BATCH_LIMIT, TRANSFER_KINDS } from "@/lib/api/contracts/work-transfer.schema";
import type {
  MoveResult,
  TransferItem,
  TransferKind,
  WorkTransferRequest,
  WorkTransferResponse,
} from "@/lib/api/contracts/work-transfer.schema";
import { ApiError, createRequestId } from "@/shared/api/client";
import { describeWait } from "@/shared/components/feedback/wait-button";
import { isDecidedRejection, isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { HANDOVER_KEY_TTL_MS } from "@/shared/session/unconfirmed-handover";
import type { TransferJob } from "@/shared/session/unconfirmed-handover";

export const DELEGATIONS_PATH = "/members/delegations";

export function transferPath(membershipId: number): string {
  return `/members/${membershipId}/transfer`;
}

/** 한 번에 고를 수 있는 항목 수. 묶음으로 나눠 보내는 요청이 지나치게 길어지지 않게 한다. */
export const TRANSFER_SELECT_LIMIT = 1000;

export const TRANSFER_KIND_LABEL: Record<TransferKind, string> = {
  CUSTOMER: "고객",
  PROPERTY: "매물",
  TASK: "업무",
  CONTRACT: "계약",
  VISIT: "방문",
};

const RESULT_TEXT: Record<string, string> = {
  ALREADY_ASSIGNED: "이미 받는 사람이 맡고 있습니다.",
  ASSIGNEE_CHANGED: "그사이 담당자가 다른 사람으로 바뀌어 그대로 두었습니다.",
  VERSION_CONFLICT: "그사이 내용이 바뀌었습니다. 확인한 뒤 다시 넘겨 주세요.",
  CLOSED: "보관·완료되었거나 이미 끝났습니다.",
  NOT_TRANSFERABLE: "담당을 바꿀 수 없는 항목입니다.",
  NOT_FOUND: "삭제되었거나 찾을 수 없습니다.",
  // 휴가 위임에서만 오고, 이 항목만 빠지고 나머지는 맡겨진다.
  NOT_RETURNABLE:
    "나중에 원래 담당자가 돌려받을 수 없어 맡기지 않았습니다. 넘기려면 ‘완전히 넘기기’를 이용해 주세요.",
};

export function resultText(result: string): string {
  return RESULT_TEXT[result] ?? "담당을 바꾸지 못했습니다. 지금 담당자를 확인해 주세요.";
}

export function isMoved({ result }: MoveResult): boolean {
  return result === "MOVED" || result === "MOVED_NEEDS_RESCHEDULE";
}

export function itemKey(item: { targetType: string; targetId: number }): string {
  return `${item.targetType}:${item.targetId}`;
}

export function kindLabel(targetType: string): string {
  return TRANSFER_KIND_LABEL[targetType as TransferKind] ?? "업무";
}

/** '고객 · 김수요'처럼 이름을 붙이고, 이름을 모르면 종류만 보인다. */
export function itemTitle(targetType: string, title: string | null | undefined): string {
  return title ? `${kindLabel(targetType)} · ${title}` : kindLabel(targetType);
}

/** '고객 2건, 방문 1건'처럼 종류별로 센다. */
export function countText(items: readonly { targetType: string }[]): string {
  return TRANSFER_KINDS.flatMap((kind) => {
    const count = items.filter((item) => item.targetType === kind).length;
    return count > 0 ? [`${TRANSFER_KIND_LABEL[kind]} ${count}건`] : [];
  }).join(", ");
}

export function createTransferJob(input: {
  toMembershipId: number;
  returnOn: string | null;
  items: readonly TransferItem[];
}): TransferJob {
  const batches: TransferJob["batches"] = [];
  for (let index = 0; index < input.items.length; index += TRANSFER_BATCH_LIMIT) {
    batches.push(
      input.items
        .slice(index, index + TRANSFER_BATCH_LIMIT)
        .map(({ targetType, targetId, version }) => ({ targetType, targetId, version })),
    );
  }
  return {
    toMembershipId: input.toMembershipId,
    mode: input.returnOn === null ? "TRANSFER" : "LEAVE",
    returnOn: input.returnOn,
    delegationId: null,
    batches,
    key: createRequestId(),
    sentAt: new Date().getTime(),
    moved: 0,
    needsReschedule: 0,
    failures: [],
  };
}

/** 같은 묶음을 다시 보내면 언제나 같은 내용이 된다. 서버는 같은 키에 다른 내용을 거절한다. */
function requestOf(fromMembershipId: number, job: TransferJob): WorkTransferRequest {
  return {
    fromMembershipId,
    toMembershipId: job.toMembershipId,
    mode: job.mode,
    returnOn: job.delegationId === null ? job.returnOn : null,
    delegationId: job.delegationId,
    items: job.batches[0] ?? [],
  };
}

function advance(job: TransferJob, response: WorkTransferResponse): TransferJob {
  const sent = job.batches[0] ?? [];
  const results = new Map(response.items.map((item) => [itemKey(item), item]));
  const settled: MoveResult[] = sent.map(
    (item) => results.get(itemKey(item)) ?? { ...item, result: "UNKNOWN", version: null },
  );
  return {
    ...job,
    delegationId: job.delegationId ?? response.delegationId,
    batches: job.batches.slice(1),
    key: createRequestId(),
    sentAt: new Date().getTime(),
    moved: job.moved + response.moved,
    needsReschedule:
      job.needsReschedule +
      settled.filter((item) => item.result === "MOVED_NEEDS_RESCHEDULE").length,
    failures: [...job.failures, ...settled.filter((item) => !isMoved(item))],
  };
}

export function isTransferExpired(sentAt: number): boolean {
  return new Date().getTime() - sentAt >= HANDOVER_KEY_TTL_MS;
}

/**
 * done은 모두 보냄, unknown은 지금 묶음의 결과를 모름, rejected는 지금 묶음이 처리되지 않은 것이 확실함,
 * expired는 기간이 지나 보내지 않음, blocked는 기억하지 못해 보내지 않음, switched는 로그인한 계정이 바뀜이다.
 */
export type TransferOutcome = {
  status: "done" | "unknown" | "rejected" | "expired" | "blocked" | "switched";
  /** 보내지 못한 묶음이 batches에 남아 있다. */
  job: TransferJob;
  /** 이미 보냈던 묶음을 다시 확인하다 멈췄다. */
  isRecheck: boolean;
  error?: unknown;
};

/** 묶음을 차례로 보낸다. 앞 묶음의 결과가 확실할 때만 다음 묶음으로 넘어간다. */
export async function runTransfer(options: {
  fromMembershipId: number;
  job: TransferJob;
  isRecheck: boolean;
  send: (request: WorkTransferRequest, key: string) => Promise<WorkTransferResponse>;
  /** 보내기 직전에 기억한다. false면 보내지 않는다. */
  remember: (job: TransferJob) => boolean;
  isSameAccount: () => boolean;
}): Promise<TransferOutcome> {
  let { job, isRecheck } = options;
  while (job.batches.length > 0) {
    if (!options.isSameAccount()) return { status: "switched", job, isRecheck };
    if (isTransferExpired(job.sentAt)) return { status: "expired", job, isRecheck };
    if (!isRecheck && !options.remember(job)) return { status: "blocked", job, isRecheck };
    try {
      const response = await options.send(requestOf(options.fromMembershipId, job), job.key);
      job = advance(job, response);
      isRecheck = false;
    } catch (error) {
      // 서버는 권한과 요청 횟수를 먼저 보므로, 다시 확인하다 거절되어도 처음 요청이 실패했다는 뜻은 아니다.
      const isUnknown = isWriteOutcomeUnknown(error) || (isRecheck && !isDecidedRejection(error));
      return { status: isUnknown ? "unknown" : "rejected", job, isRecheck, error };
    }
  }
  return { status: "done", job, isRecheck };
}

/** 결과를 모를 때, 오류에 따라 무엇을 하면 확인할 수 있는지 알린다. */
export function describeUnknownResult(error: unknown, button: string): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return `로그인이 끝나 결과를 확인하지 못했습니다. 같은 계정으로 다시 로그인한 뒤 ‘${button}’을 눌러 주세요.`;
    }
    if (error.status === 403) {
      return `지금 권한으로는 결과를 확인할 수 없습니다. 대표 권한과 사무소 이용 상태를 확인한 뒤 ‘${button}’을 눌러 주세요.`;
    }
    if (error.status === 429) {
      const seconds = error.retryAfterSeconds ?? 0;
      return `요청이 많아 결과를 확인하지 못했습니다. ${seconds > 0 ? describeWait(seconds) : "잠시"} 뒤에 ‘${button}’을 눌러 주세요.`;
    }
  }
  return `처리되었는지 확인하지 못했습니다. ‘${button}’을 누르면 같은 업무가 두 번 처리되지 않습니다.`;
}

/** 서울 시간으로 오늘부터 며칠 뒤의 날짜(YYYY-MM-DD). */
export function seoulDateAfter(days: number): string {
  return new Date(new Date().getTime() + 9 * 3_600_000 + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
