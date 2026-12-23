import { useSyncExternalStore } from "react";

const KEY = "sairo.signup.draft";

export type SignupDraft = { name: string; email: string; phone: string };

const EMPTY: SignupDraft = { name: "", email: "", phone: "" };

/**
 * 가입 중 입력은 이 기기의 브라우저에 잠시만 둔다. 공용 PC에 이름·이메일·휴대폰 번호가 남지 않도록
 * 저장 시각을 함께 두고 이 시간이 지나면 읽지 않고 지운다. 저장 시각이 없는 이전 형식도 만료로 본다.
 */
export const SIGNUP_DRAFT_TTL_MS = 2 * 60 * 60 * 1000;

function isExpired(record: Record<string, unknown>, now: number): boolean {
  const savedAt = record.savedAt;
  return typeof savedAt !== "number" || now - savedAt > SIGNUP_DRAFT_TTL_MS || savedAt > now;
}

function removeStoredDraft(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    return;
  }
}

export function loadSignupDraft(): SignupDraft {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return EMPTY;
    return parseDraft(raw);
  } catch {
    return EMPTY;
  }
}

export function saveSignupDraft(draft: SignupDraft): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...draft, savedAt: new Date().getTime() }));
  } catch {
    return;
  }
}

export function clearSignupDraft(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    return;
  }
}

const CONTACT_KEY = "sairo.contact.pendingEmail";

export function loadPendingContactEmail(): string {
  try {
    return window.localStorage.getItem(CONTACT_KEY) ?? "";
  } catch {
    return "";
  }
}

export function savePendingContactEmail(email: string): void {
  try {
    if (email === "") window.localStorage.removeItem(CONTACT_KEY);
    else window.localStorage.setItem(CONTACT_KEY, email);
  } catch {
    return;
  }
}

function subscribeStorage(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function readRaw(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function parseDraft(raw: string): SignupDraft {
  if (raw === "") return EMPTY;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return EMPTY;
    const record = parsed as Record<string, unknown>;
    if (isExpired(record, new Date().getTime())) {
      removeStoredDraft();
      return EMPTY;
    }
    return {
      name: typeof record.name === "string" ? record.name : "",
      email: typeof record.email === "string" ? record.email : "",
      phone: typeof record.phone === "string" ? record.phone : "",
    };
  } catch {
    return EMPTY;
  }
}

let cachedRaw = "";
let cachedDraft: SignupDraft = EMPTY;

function readDraftSnapshot(): SignupDraft {
  const raw = readRaw(KEY);
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedDraft = parseDraft(raw);
  }
  return cachedDraft;
}

export function useSignupDraft(): SignupDraft {
  return useSyncExternalStore(subscribeStorage, readDraftSnapshot, () => EMPTY);
}

export function usePendingContactEmail(): string {
  return useSyncExternalStore(
    subscribeStorage,
    () => readRaw(CONTACT_KEY),
    () => "",
  );
}
