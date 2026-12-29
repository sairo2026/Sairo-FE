import { ApiError } from "@/shared/api/api-error";
import { isWriteOutcomeUnknown } from "@/shared/lib/write-outcome";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import type { PropertyListResponse } from "@/lib/api/contracts/property.schema";
import {
  countProperties,
  fetchProperty,
  listPropertySlice,
  updateProperty,
} from "../api/property.api";
import type { PropertyCountParams } from "../api/property.api";
import { describePropertyError, isApiCode } from "./messages";

export type ActivateTarget = {
  propertyId: number;
  name: string;
  address: string | null;
  managingMembershipId?: number | null;
  version: number;
};

/** 한 번에 등록하는 매물 수의 상한. 서버에 한 건씩 보내므로 이보다 많으면 나누어 처리한다. */
export const BULK_ACTIVATE_LIMIT = 1_000;
const COLLECT_PAGE_SIZE = 100;
/** 서버가 한 번에 세어 주는 최대 건수 */
const COUNT_LIMIT = 10_000;

export type CollectedDrafts = {
  targets: PropertyListResponse["items"];
  /** 이번 대상에 담지 못하고 남은 매물 */
  leftover: Leftover;
};

export type Leftover = {
  /** 앞서 등록하지 못해 뒤로 미룬 매물 수 */
  deferred: number;
  /**
   * 상한을 채워 아직 읽지 않은 임시저장 매물. 끝까지 읽었으면 null이다.
   * count가 null이면 몇 건인지 알 수 없고, isMinimum이면 그보다 많을 수 있다.
   */
  unread: { count: number | null; isMinimum: boolean } | null;
};

/** 읽지 않은 매물 수. 세지 못해도 등록은 할 수 있으므로 모르는 것으로 둔다. */
async function countUnread(
  criteria: PropertyCountParams,
  read: number,
  signal: AbortSignal,
): Promise<Leftover["unread"]> {
  try {
    const { totalElements, capped } = await countProperties(
      { ...criteria, registrationStage: "DRAFT" },
      signal,
      COUNT_LIMIT,
    );
    const count = totalElements - read;
    return { count: count > 0 ? count : null, isMinimum: Boolean(capped) };
  } catch {
    return { count: null, isMinimum: false };
  }
}

export function hasAddress(target: { address: string | null }): boolean {
  return Boolean(target.address?.trim());
}

/**
 * 조건에 맞는 임시저장 매물을 모든 쪽에 걸쳐 모은다. 등록하면 목록이 줄어들므로 등록 전에 모두 모은다.
 * 주소 없는 매물은 등록되지 않아 다음에도 같은 자리에 남으므로, 읽는 쪽수에는 상한을 두지 않는다.
 * 상한을 두면 주소 없는 매물이 앞에 많을 때 뒤의 매물에 영영 닿지 못한다. 끝내려면 signal로 취소한다.
 * 앞서 등록하지 못한 매물(tried, 오래전에 시도한 순서)도 같은 자리에 남으므로 아직 시도하지 않은 매물부터 담고,
 * 끝까지 읽어 자리가 남을 때만 오래전에 시도한 순서로 다시 담는다.
 */
export async function collectDraftProperties(
  criteria: PropertyCountParams,
  sort: string | undefined,
  {
    signal,
    onProgress,
    tried = [],
  }: { signal: AbortSignal; onProgress: (count: number) => void; tried?: readonly number[] },
): Promise<CollectedDrafts> {
  const found = new Map<number, CollectedDrafts["targets"][number]>();
  const triedOrder = new Map(tried.map((id, index) => [id, index]));
  const deferred = new Map<number, CollectedDrafts["targets"][number]>();
  let sendable = 0;
  let cursor: string | undefined;
  for (let page = 0; ; page += 1) {
    const slice = await listPropertySlice(
      { ...criteria, registrationStage: "DRAFT", sort, page, size: COLLECT_PAGE_SIZE, cursor },
      signal,
    );
    for (const item of slice.items) {
      if (item.registrationStage !== "DRAFT") continue;
      if (found.has(item.propertyId) || deferred.has(item.propertyId)) continue;
      if (hasAddress(item)) {
        if (triedOrder.has(item.propertyId)) {
          deferred.set(item.propertyId, item);
          continue;
        }
        if (sendable === BULK_ACTIVATE_LIMIT) {
          const unread = await countUnread(criteria, found.size + deferred.size, signal);
          return {
            targets: [...found.values()],
            leftover: { deferred: deferred.size, unread },
          };
        }
        sendable += 1;
      }
      found.set(item.propertyId, item);
    }
    onProgress(found.size + deferred.size);
    if (!slice.hasNext || slice.items.length === 0) {
      const again = [...deferred.values()]
        .sort((a, b) => (triedOrder.get(a.propertyId) ?? 0) - (triedOrder.get(b.propertyId) ?? 0))
        .slice(0, BULK_ACTIVATE_LIMIT - sendable);
      return {
        targets: [...found.values(), ...again],
        leftover: { deferred: deferred.size - again.length, unread: null },
      };
    }
    // cursor를 주지 않는 옛 서버에서는 쪽 번호로 이어서 읽는다.
    const next = slice.nextCursor ?? undefined;
    if (next !== undefined && next === cursor) {
      throw new Error("매물 목록의 다음 쪽 위치가 바뀌지 않아 모두 읽지 못했습니다.");
    }
    cursor = next;
  }
}

export type ActivateOutcome = {
  target: ActivateTarget;
  /**
   * unknown은 서버가 저장했는지 알 수 없는 경우다. 실패로 알리면 이미 등록된 매물을 다시 건드리게 된다.
   * skipped는 주소가 없어 보내지 않은 매물, pending은 멈춰서 보내지 않은 매물이다.
   */
  status: "done" | "failed" | "unknown" | "skipped" | "pending";
  reason?: string;
};

export type ActivateStop = {
  kind: "user" | "rate-limited" | "unknown" | "denied";
  error?: unknown;
};

const ADDRESS_REQUIRED = "주소가 없습니다. 매물 수정에서 주소를 입력한 뒤 활성 등록해 주세요.";
const MANAGER_REQUIRED = "담당자가 필요합니다. 담당자를 고른 뒤 다시 시도해 주세요.";
const ARCHIVED = "보관된 매물입니다. 복원한 뒤 활성 등록해 주세요.";
const NOT_VISIBLE =
  "매물을 볼 수 없어 등록됐는지 확인하지 못했습니다. 매물 목록에서 확인해 주세요.";
const FAILED = "활성 등록하지 못했습니다. 다시 시도해 주세요.";
/** 결과를 알 수 없는 실패가 이만큼 이어지면 연결이나 서버에 문제가 있다고 보고 멈춘다. */
const MAX_UNKNOWN_IN_A_ROW = 3;

export function skipOutcome(target: ActivateTarget): ActivateOutcome {
  return { target, status: "skipped", reason: ADDRESS_REQUIRED };
}

/** 남은 매물을 보내도 모두 거절될 오류인지. 요청 과다와 로그인·사무소 단위의 제한이 해당한다. */
function stopKindOf(error: unknown): ActivateStop["kind"] | undefined {
  if (!(error instanceof ApiError)) return undefined;
  if (error.isRateLimited) return "rate-limited";
  const isDenied =
    error.status === 401 ||
    error.isOfficeWriteRestricted ||
    error.isSubprocessingConsentRequired ||
    error.isReconsentRequired;
  return isDenied ? "denied" : undefined;
}

type RunOptions = {
  /** 다시 시도할 때는 매물마다 최신 상태를 읽어 이미 등록된 매물을 다시 보내지 않는다. */
  isRetry: boolean;
  needsManager: (target: ActivateTarget) => boolean;
  /** 담당자가 필요한 매물에 넣을 구성원. 고르지 않았으면 null이다. */
  managerId: number | null;
  shouldStop: () => boolean;
  onProgress: (done: number) => void;
};

/** isHalted는 멈추기를 눌렀거나 화면을 떠났거나 계정이 바뀌어 더 보내면 안 되는지를 알려 준다. */
type StepOptions = RunOptions & { isHalted: () => boolean };

type Step = { outcome: ActivateOutcome; stop?: ActivateStop; isUncertain?: boolean };

async function activateOne(current: ActivateOutcome, options: StepOptions): Promise<Step> {
  let { target } = current;
  // 앞선 요청의 결과를 모르는 매물은 이번에 분명히 확인하기 전까지 실패로 바꾸지 않는다.
  const wasUnknown = current.status === "unknown";
  if (options.isRetry) {
    try {
      const latest = await fetchProperty(target.propertyId);
      target = {
        propertyId: latest.propertyId,
        name: latest.name,
        address: latest.address ?? null,
        managingMembershipId: latest.managingMembershipId,
        version: latest.version,
      };
      if (latest.deletedAt) {
        return { outcome: { target, status: "failed", reason: ARCHIVED } };
      }
      if (latest.registrationStage === "ACTIVE") return { outcome: { target, status: "done" } };
      if (!hasAddress(target)) return { outcome: skipOutcome(target) };
    } catch (caught) {
      // 읽기만 실패했고 새로 보낸 것은 없으므로 앞선 결과를 그대로 둔다.
      const kind = stopKindOf(caught);
      if (kind) return { outcome: current, stop: { kind, error: caught } };
      if (isWriteOutcomeUnknown(caught)) return { outcome: current, isUncertain: true };
      if (wasUnknown) return { outcome: { ...current, reason: NOT_VISIBLE } };
      return {
        outcome: { target, status: "failed", reason: describePropertyError(caught, FAILED) },
      };
    }
  }
  // 최신 상태를 읽는 사이 멈추거나 화면을 떠나거나 계정이 바뀌었으면 보내지 않는다.
  if (options.isHalted()) return { outcome: current, stop: { kind: "user" } };
  const needsManager = options.needsManager(target);
  if (needsManager && options.managerId === null) {
    return { outcome: { target, status: "failed", reason: MANAGER_REQUIRED } };
  }
  try {
    await updateProperty(
      target.propertyId,
      {
        registrationStage: "ACTIVE",
        ...(needsManager && options.managerId !== null
          ? { managingMembershipId: options.managerId }
          : {}),
      },
      target.version,
    );
    return { outcome: { target, status: "done" } };
  } catch (caught) {
    const kind = stopKindOf(caught);
    // 서버가 이번 요청을 처리하지 않았다고 답했으므로 보내기 전의 상태로 둔다.
    if (kind) return { outcome: { ...current, target }, stop: { kind, error: caught } };
    // 결과를 모르던 앞선 요청이 방금 처리돼 버전이 바뀌었을 수 있다. 다음 시도에서 단계를 다시 읽는다.
    if (wasUnknown && isApiCode(caught, "VERSION_CONFLICT")) {
      return { outcome: { target, status: "unknown" }, isUncertain: true };
    }
    if (!isWriteOutcomeUnknown(caught)) {
      return {
        outcome: { target, status: "failed", reason: describePropertyError(caught, FAILED) },
      };
    }
    const latest = await fetchProperty(target.propertyId).catch(() => null);
    return latest?.registrationStage === "ACTIVE"
      ? { outcome: { target, status: "done" } }
      : { outcome: { target, status: "unknown" }, isUncertain: true };
  }
}

export type ActivateRun = { outcomes: ActivateOutcome[]; stop?: ActivateStop };

/**
 * 매물을 한 건씩 차례로 활성 등록한다. 일부가 실패해도 이어서 처리하고, 멈춘 뒤의 매물은 앞선 상태로 남긴다.
 * 처리하는 사이 로그아웃했거나 다른 계정으로 바뀌었으면 남은 매물을 보내지 않고 null을 돌려준다.
 */
export async function runActivation(
  items: readonly ActivateOutcome[],
  options: RunOptions,
): Promise<ActivateRun | null> {
  const epoch = readTabPrincipalEpoch("member");
  const isSwitched = () => readTabPrincipalEpoch("member") !== epoch;
  const stepOptions = { ...options, isHalted: () => isSwitched() || options.shouldStop() };
  const outcomes = [...items];
  let unknownInARow = 0;
  for (const [index, item] of items.entries()) {
    if (isSwitched()) return null;
    if (options.shouldStop()) return { outcomes, stop: { kind: "user" } };
    const step = await activateOne(item, stepOptions);
    if (isSwitched()) return null;
    outcomes[index] = step.outcome;
    if (step.stop) return { outcomes, stop: step.stop };
    options.onProgress(index + 1);
    unknownInARow = step.isUncertain ? unknownInARow + 1 : 0;
    if (unknownInARow === MAX_UNKNOWN_IN_A_ROW && index + 1 < items.length) {
      return { outcomes, stop: { kind: "unknown" } };
    }
  }
  return { outcomes };
}
