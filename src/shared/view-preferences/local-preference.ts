import { readConfirmedSessionPrincipal } from "@/shared/session/session-principal";
import type { ViewPreference } from "./view-preference.api";

const PREFIX = "sairo:view-preference:";

/** 사람과 사무소를 확인한 탭에서만 기기에 둔다. 확인하지 못했으면 이번 화면에만 적용된다. */
function storageKey(viewKey: string): string | null {
  const principal = readConfirmedSessionPrincipal("member");
  if (principal === null || principal.officeId === null) return null;
  return `${PREFIX}${principal.officeId}:${principal.userId}:${viewKey}`;
}

export function readLocalPreference(viewKey: string): ViewPreference | null {
  const key = storageKey(viewKey);
  if (key === null) return null;
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    if (typeof stored !== "object" || stored === null) return null;
    const { value, version } = Object.fromEntries(Object.entries(stored));
    if (typeof version !== "number" || typeof value !== "object" || value === null) return null;
    return { value: Object.fromEntries(Object.entries(value)), version };
  } catch {
    return null;
  }
}

export function writeLocalPreference(viewKey: string, preference: ViewPreference): void {
  const key = storageKey(viewKey);
  if (key === null) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(preference));
  } catch {
    // 저장소가 막혀 있으면 이번 화면에만 적용된다.
  }
}

export function clearLocalPreference(viewKey: string): void {
  const key = storageKey(viewKey);
  if (key === null) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // 저장소가 막혀 있으면 남은 값도 없다.
  }
}
