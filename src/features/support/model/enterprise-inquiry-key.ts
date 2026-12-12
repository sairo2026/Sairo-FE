import type { EnterpriseLeadCreateRequest } from "@/lib/api/contracts/support.schema";

const STORAGE_KEY = "sairo-enterprise-inquiry-keys";
// 서버가 같은 키의 접수 결과를 보존하는 기간과 맞춘다.
const RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;

type RequestKey = { id: string; expiresAt: number };
type SharedKeys = { salt: string; pending: Record<string, RequestKey> };

export type EnterpriseInquiryKey = RequestKey & { digest?: string };

function makeKey(): RequestKey {
  return { id: crypto.randomUUID(), expiresAt: Date.now() + RETRY_WINDOW_MS };
}

function loadKeys(): SharedKeys {
  const saved = localStorage.getItem(STORAGE_KEY);
  return saved ? (JSON.parse(saved) as SharedKeys) : { salt: crypto.randomUUID(), pending: {} };
}

/** 문의 원문은 저장하지 않고, 같은 브라우저의 탭들이 진행 중인 요청 키만 공유한다. */
export async function acquireEnterpriseInquiryKey(
  body: EnterpriseLeadCreateRequest,
): Promise<EnterpriseInquiryKey> {
  if (!navigator.locks || !crypto.subtle) return makeKey();
  try {
    return await navigator.locks.request(STORAGE_KEY, async () => {
      const keys = loadKeys();
      const now = Date.now();
      const active = Object.fromEntries(
        Object.entries(keys.pending).filter(([, entry]) => entry.expiresAt > now),
      );
      const data = new TextEncoder().encode(`${keys.salt}\n${JSON.stringify(body)}`);
      const bytes = await crypto.subtle.digest("SHA-256", data);
      const digest = Array.from(new Uint8Array(bytes), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      const key = active[digest] ?? makeKey();
      active[digest] = key;
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ salt: keys.salt, pending: active }));
      return { ...key, digest };
    });
  } catch {
    return makeKey();
  }
}

export async function completeEnterpriseInquiryKey({ id, digest }: EnterpriseInquiryKey) {
  if (!digest || !navigator.locks) return;
  try {
    await navigator.locks.request(STORAGE_KEY, () => {
      const keys = loadKeys();
      if (keys.pending[digest]?.id !== id) return;
      delete keys.pending[digest];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(keys));
    });
  } catch {
    // 접수가 확인된 뒤 저장소 정리만 실패해도 성공 결과는 표시한다.
  }
}
