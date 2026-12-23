/**
 * 로그인 세션이 끝났을 때 보던 화면을 다시 로그인한 뒤 이어 열기 위한 복귀 경로를 탭 안에만(sessionStorage) 잠시 둔다.
 * 카카오 로그인은 서버가 복귀 주소를 받지 않으므로 주소 쿼리 대신 이 방식을 쓴다.
 *
 * 지키는 규칙: 사이로 안의 회원 업무 화면 경로만 저장하고(쿼리·해시·링크 토큰 경로·로그인/가입 화면 제외),
 * 길이를 제한하며, 한 번 읽으면 지우고, 정해진 시간이 지나면 버린다. 개인정보가 든 값은 저장하지 않는다.
 */
const STORAGE_KEY = "sairo.login.return";
const MAX_PATH_LENGTH = 200;
export const RETURN_PATH_TTL_MS = 30 * 60_000;

/** 다시 로그인한 뒤 돌아가도 되는 회원 업무 화면의 첫 경로 조각. 링크 토큰 화면(승인자·방문 응답 등)은 넣지 않는다. */
const RETURNABLE_AREAS: ReadonlySet<string> = new Set([
  "home",
  "customers",
  "properties",
  "contracts",
  "coordinations",
  "notifications",
  "tasks",
  "members",
  "settlements",
  "billing",
  "import",
  "exports",
  "settings",
  "archive",
  "support",
  "help",
  "access",
]);

type StoredReturn = { path: string; savedAt: number };

/** 저장·복귀해도 되는 경로로 걸러낸다. 허용되지 않으면 null. 쿼리와 해시는 버린다. */
export function sanitizeReturnPath(raw: string | null | undefined): string | null {
  if (!raw || raw.length > MAX_PATH_LENGTH) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || /[\\\p{Cc}]/u.test(raw)) return null;
  let pathname: string;
  try {
    const base = "https://internal.invalid";
    const url = new URL(raw, base);
    if (url.origin !== base) return null;
    pathname = url.pathname;
  } catch {
    return null;
  }
  if (pathname.startsWith("//") || pathname.length > MAX_PATH_LENGTH) return null;
  const area = pathname.split("/")[1] ?? "";
  return RETURNABLE_AREAS.has(area) ? pathname : null;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function saveReturnPath(raw: string | null | undefined): void {
  const store = storage();
  if (!store) return;
  const path = sanitizeReturnPath(raw);
  try {
    if (path === null) store.removeItem(STORAGE_KEY);
    else store.setItem(STORAGE_KEY, JSON.stringify({ path, savedAt: new Date().getTime() }));
  } catch {
    // 저장소를 쓸 수 없으면 복귀 없이 기본 화면으로 간다.
  }
}

/** 저장된 복귀 경로를 한 번만 꺼내고 지운다. 없거나 오래됐거나 형식이 맞지 않으면 null. */
export function consumeReturnPath(now: number = new Date().getTime()): string | null {
  const store = storage();
  if (!store) return null;
  let value: string | null = null;
  try {
    value = store.getItem(STORAGE_KEY);
    store.removeItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<StoredReturn>;
    if (typeof parsed.path !== "string" || typeof parsed.savedAt !== "number") return null;
    if (now - parsed.savedAt > RETURN_PATH_TTL_MS || now < parsed.savedAt) return null;
    return sanitizeReturnPath(parsed.path);
  } catch {
    return null;
  }
}
