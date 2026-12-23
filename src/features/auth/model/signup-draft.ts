import { useSyncExternalStore } from "react";

const KEY = "sairo.signup.draft";

export type SignupDraft = { name: string; email: string; phone: string };

const EMPTY: SignupDraft = { name: "", email: "", phone: "" };

/**
 * 가입 중 입력은 이 기기의 브라우저에 잠시만 둔다. 공용 PC에 이름·이메일·휴대폰 번호가 남지 않도록
 * 저장 시각을 함께 두고 이 시간 이상 지나면 읽지 않고 지운다(정확히 2시간이 되는 순간부터 만료). 저장 시각이 없는
 * 이전 형식도 만료로 본다. 만료는 값을 읽는 때(훅이 마운트되거나 스냅샷을 다시 읽는 때)마다 확인하므로, 같은
 * 탭에서 이미 읽어 둔 초안도 시간이 지난 뒤 다시 열면 복원되지 않고 저장소에서 지워진다. 가입 화면을 다시 열지
 * 않으면 값은 localStorage에 남아 있을 수 있으며 다음에 읽을 때 지워진다.
 */
export const SIGNUP_DRAFT_TTL_MS = 2 * 60 * 60 * 1000;

function isExpired(record: Record<string, unknown>, now: number): boolean {
  const savedAt = record.savedAt;
  return typeof savedAt !== "number" || now - savedAt >= SIGNUP_DRAFT_TTL_MS || savedAt > now;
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
  // 같은 문자열이라도 읽을 때마다 만료를 다시 확인한다. 값이 같다는 이유로 캐시를 돌려주면
  // 시간이 지난 초안이 복원되고, 복원 직후 저장 효과가 저장 시각을 새로 써서 보관 시간이 늘어난다.
  if (raw === "") {
    cachedRaw = "";
    cachedDraft = EMPTY;
    return EMPTY;
  }
  if (raw === cachedRaw && !isStoredDraftExpired(raw)) return cachedDraft;
  cachedRaw = raw;
  cachedDraft = parseDraft(raw);
  return cachedDraft;
}

function isStoredDraftExpired(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    return (
      typeof parsed !== "object" ||
      parsed === null ||
      isExpired(parsed as Record<string, unknown>, new Date().getTime())
    );
  } catch {
    return true;
  }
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
