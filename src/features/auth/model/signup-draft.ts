import { useSyncExternalStore } from "react";

export type SignupDraft = { name: string; email: string; phone: string };

const EMPTY: SignupDraft = { name: "", email: "", phone: "" };

/**
 * 가입 중 입력(이름·이메일·휴대폰 번호)과 이메일 변경 중인 새 이메일은 개인정보이고 공용 PC에서 쓰는 서비스이므로
 * localStorage·sessionStorage·IndexedDB·쿠키 어디에도 쓰지 않고 이 탭의 메모리에만 둔다.
 * 같은 탭 안에서 화면을 오가거나 오류·인터넷 단절 뒤 다시 시도할 때만 입력이 이어지고, 새로고침하거나 탭을 닫거나
 * 메일 링크를 새 탭으로 열면 비어 있다(다시 입력). 가입 초안은 마지막 저장 뒤 아래 시간이 지나면 같은 탭에서도 읽지 않고 버린다.
 */
export const SIGNUP_DRAFT_TTL_MS = 2 * 60 * 60 * 1000;

/** 예전 버전이 localStorage에 남겨 둔 값의 키. 앱이 처음 읽을 때 한 번 지운다. */
const LEGACY_STORAGE_KEYS = ["sairo.signup.draft", "sairo.contact.pendingEmail"] as const;

type StoredDraft = { draft: SignupDraft; savedAt: number };

let stored: StoredDraft | null = null;
let pendingContactEmail = "";
let legacyPurged = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

function subscribe(onChange: () => void): () => void {
  purgeLegacySignupStorage();
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/** 예전 localStorage 값을 한 번만 지운다(이 페이지 로드 동안 이미 지웠으면 아무것도 하지 않는다). */
export function purgeLegacySignupStorage(): void {
  if (legacyPurged || typeof window === "undefined") return;
  legacyPurged = true;
  for (const key of LEGACY_STORAGE_KEYS) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      continue;
    }
  }
}

function isExpired(entry: StoredDraft, now: number): boolean {
  return now - entry.savedAt >= SIGNUP_DRAFT_TTL_MS || entry.savedAt > now;
}

function readDraft(): SignupDraft {
  if (stored === null) return EMPTY;
  if (isExpired(stored, new Date().getTime())) {
    stored = null;
    return EMPTY;
  }
  return stored.draft;
}

export function loadSignupDraft(): SignupDraft {
  purgeLegacySignupStorage();
  return readDraft();
}

export function saveSignupDraft(draft: SignupDraft): void {
  purgeLegacySignupStorage();
  const current = readDraft();
  const unchanged =
    current.name === draft.name && current.email === draft.email && current.phone === draft.phone;
  stored = {
    draft: unchanged ? current : { name: draft.name, email: draft.email, phone: draft.phone },
    savedAt: new Date().getTime(),
  };
  if (!unchanged) emit();
}

export function clearSignupDraft(): void {
  purgeLegacySignupStorage();
  if (stored === null) return;
  stored = null;
  emit();
}

export function loadPendingContactEmail(): string {
  purgeLegacySignupStorage();
  return pendingContactEmail;
}

export function savePendingContactEmail(email: string): void {
  purgeLegacySignupStorage();
  if (pendingContactEmail === email) return;
  pendingContactEmail = email;
  emit();
}

/** 메모리 보관값을 모두 비우고 예전 값 정리도 다시 한 번 하게 한다(새로고침한 것과 같은 상태). */
export function resetSignupDraftMemory(): void {
  stored = null;
  pendingContactEmail = "";
  legacyPurged = false;
  emit();
}

export function useSignupDraft(): SignupDraft {
  return useSyncExternalStore(subscribe, readDraft, () => EMPTY);
}

export function usePendingContactEmail(): string {
  return useSyncExternalStore(
    subscribe,
    () => pendingContactEmail,
    () => "",
  );
}
