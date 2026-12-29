import { z } from "zod";
import { WorkHandoverRequestSchema } from "@/lib/api/contracts/member-handover.schema";
import { TRANSFER_KINDS } from "@/lib/api/contracts/work-transfer.schema";
import type { SessionPrincipal } from "./session-principal";

/**
 * 결과를 아직 모르는 업무 인계를 이 탭에 기억한다. 새로고침하거나 화면을 다시 열어도 같은 멱등 키로 결과를 확인하고,
 * 그때까지 접근 정지·내보내기를 잠그기 위한 용도다.
 *
 * 지키는 규칙: 로그인한 사용자·사무소와 대상 구성원마다 따로 두고, 번호·종류·멱등 키·보낸 시각만 저장한다
 * (이름·연락처 같은 개인정보는 저장하지 않는다). 결과가 확정되거나 로그아웃·계정 전환이 일어나면 지운다.
 */
const STORAGE_PREFIX = "sairo:unconfirmed-handover:";

/** 서버는 멱등 키를 24시간 보관한다. 그 뒤에 같은 키로 보내면 새 인계로 처리되므로 조금 먼저 멈춘다. */
export const HANDOVER_KEY_TTL_MS = 23 * 60 * 60_000;

const StoredSchema = z.object({
  request: WorkHandoverRequestSchema,
  key: z.string().regex(/^\S{1,100}$/),
  sentAt: z.number(),
});

export type UnconfirmedHandover = z.infer<typeof StoredSchema>;

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

export function subscribeUnconfirmedHandovers(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function accountPrefix(principal: SessionPrincipal): string {
  return `${STORAGE_PREFIX}${principal.userId}:${principal.officeId ?? "none"}:`;
}

function storageKey(principal: SessionPrincipal, membershipId: number): string {
  return `${accountPrefix(principal)}${membershipId}`;
}

function storedKeys(): string[] {
  const keys: string[] = [];
  try {
    const storage = window.sessionStorage;
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(STORAGE_PREFIX)) keys.push(key);
    }
  } catch {
    // 저장소를 쓸 수 없으면 보낸 인계도 없다.
  }
  return keys;
}

function remove(keys: string[]): void {
  if (keys.length === 0) return;
  for (const key of keys) {
    try {
      window.sessionStorage.removeItem(key);
    } catch {
      // 저장소를 쓸 수 없으면 저장한 값도 없다.
    }
  }
  emit();
}

/** 저장된 문자열 그대로. 같은 값이면 같은 문자열이라 화면이 바뀐 때만 다시 그린다. */
export function readUnconfirmedHandoverRaw(
  principal: SessionPrincipal,
  membershipId: number,
): string | null {
  try {
    return window.sessionStorage.getItem(storageKey(principal, membershipId));
  } catch {
    return null;
  }
}

/** 형식이 맞지 않는 값은 다시 보낼 수 없으므로 없는 것으로 본다. */
export function parseUnconfirmedHandover(raw: string | null): UnconfirmedHandover | null {
  if (raw === null) return null;
  try {
    const parsed = StoredSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * 요청을 보내기 직전에 기억한다. 응답을 기다리는 사이 새로고침해도 결과를 확인할 수 있어야 한다.
 * 저장하지 못하면 false이고, 결과를 되찾을 길이 없으므로 부르는 쪽은 요청을 보내지 않아야 한다.
 */
export function rememberUnconfirmedHandover(
  principal: SessionPrincipal,
  membershipId: number,
  handover: UnconfirmedHandover,
): boolean {
  const key = storageKey(principal, membershipId);
  const { toMembershipId, kinds } = handover.request;
  const raw = JSON.stringify({
    request: { toMembershipId, kinds },
    key: handover.key,
    sentAt: handover.sentAt,
  });
  try {
    window.sessionStorage.setItem(key, raw);
    if (window.sessionStorage.getItem(key) !== raw) return false;
  } catch {
    return false;
  }
  emit();
  return true;
}

/** 결과가 확정된 요청을 지운다. 그사이 다른 요청으로 바뀌었으면 그대로 둔다. */
export function forgetUnconfirmedHandover(
  principal: SessionPrincipal,
  membershipId: number,
  idempotencyKey: string,
): void {
  const stored = parseUnconfirmedHandover(readUnconfirmedHandoverRaw(principal, membershipId));
  if (stored?.key === idempotencyKey) remove([storageKey(principal, membershipId)]);
}

/** 로그인한 계정을 아직 모를 때, 누구의 것이든 이 구성원에 남은 미확인 인계가 있는지 본다. */
export function hasAnyUnconfirmedHandover(membershipId: number): boolean {
  return storedKeys().some((key) => key.endsWith(`:${membershipId}`));
}

/** 다른 계정이 남긴 값을 지운다. 이 탭이 로그인한 계정을 확인했을 때 부른다. */
export function dropOtherAccountsHandovers(principal: SessionPrincipal): void {
  const own = accountPrefix(principal);
  remove(storedKeys().filter((key) => !key.startsWith(own)));
}

/** 로그아웃하면 모두 지운다. */
export function clearUnconfirmedHandovers(): void {
  if (typeof window === "undefined") return;
  remove(storedKeys());
}

const TransferItemSchema = z.object({
  targetType: z.enum(TRANSFER_KINDS),
  targetId: z.number(),
  version: z.number(),
});

/**
 * 골라서 넘기는 중인 업무. 한 번에 보낼 수 있는 수를 넘으면 나눠 보내므로 남은 묶음과 앞 묶음의 결과를 함께 둔다.
 * 첫 묶음이 지금 보냈거나 곧 보낼 묶음이고, key와 sentAt은 그 묶음의 값이다. 항목의 이름은 저장하지 않는다.
 */
const TransferJobSchema = z.object({
  toMembershipId: z.number(),
  mode: z.enum(["TRANSFER", "LEAVE"]),
  returnOn: z.string().nullable(),
  delegationId: z.number().nullable(),
  batches: z.array(z.array(TransferItemSchema).min(1)),
  key: z.string().regex(/^\S{1,100}$/),
  sentAt: z.number(),
  moved: z.number(),
  needsReschedule: z.number(),
  failures: z.array(
    z.object({
      targetType: z.string(),
      targetId: z.number(),
      result: z.string(),
      version: z.number().nullable(),
    }),
  ),
});
export type TransferJob = z.infer<typeof TransferJobSchema>;

/** 앞부분이 인계와 같아 로그아웃·계정 전환 때 함께 지워진다. */
function transferKey(principal: SessionPrincipal, fromMembershipId: number): string {
  return `${accountPrefix(principal)}transfer:${fromMembershipId}`;
}

export function readUnconfirmedTransferRaw(
  principal: SessionPrincipal,
  fromMembershipId: number,
): string | null {
  try {
    return window.sessionStorage.getItem(transferKey(principal, fromMembershipId));
  } catch {
    return null;
  }
}

export function parseUnconfirmedTransfer(raw: string | null): TransferJob | null {
  if (raw === null) return null;
  try {
    const parsed = TransferJobSchema.safeParse(JSON.parse(raw));
    return parsed.success && parsed.data.batches.length > 0 ? parsed.data : null;
  } catch {
    return null;
  }
}

/** 묶음을 보내기 직전에 기억한다. false면 결과를 되찾을 길이 없으므로 보내지 않아야 한다. */
export function rememberUnconfirmedTransfer(
  principal: SessionPrincipal,
  fromMembershipId: number,
  job: TransferJob,
): boolean {
  const key = transferKey(principal, fromMembershipId);
  // 정한 항목만 남기고 화면에서 쓰던 이름은 버린다.
  const raw = JSON.stringify(TransferJobSchema.parse(job));
  try {
    window.sessionStorage.setItem(key, raw);
    if (window.sessionStorage.getItem(key) !== raw) return false;
  } catch {
    return false;
  }
  emit();
  return true;
}

/** 이 구성원의 요청은 한 번에 하나만 보내므로 묶음이 바뀌었어도 그대로 지운다. */
export function forgetUnconfirmedTransfer(
  principal: SessionPrincipal,
  fromMembershipId: number,
): void {
  const key = transferKey(principal, fromMembershipId);
  if (readUnconfirmedTransferRaw(principal, fromMembershipId) !== null) remove([key]);
}
