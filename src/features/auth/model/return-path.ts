/**
 * 로그인 세션이 끝났을 때 보던 화면을 다시 로그인한 뒤 이어 열기 위한 복귀 경로를 탭 안에만(sessionStorage) 잠시 둔다.
 * 카카오 로그인은 서버가 복귀 주소를 받지 않으므로 주소 쿼리 대신 이 방식을 쓴다.
 *
 * 지키는 규칙: 사이로 안의 회원 업무 화면 경로만 저장하고(쿼리·해시·링크 토큰 경로·로그인/가입/인증·콜백 화면 제외),
 * 길이를 제한하며, 한 번 읽으면 지우고, 정해진 시간이 지나면 버린다.
 * 다른 계정이 같은 탭에서 로그인했을 때 이전 계정이 보던 화면으로 가지 않도록 세션이 끝난 주체의 사용자·사무소 번호를
 * 함께 저장한다(이름·이메일 같은 개인정보는 저장하지 않는다). 복귀할 때 현재 주체와 같을 때만 쓴다.
 */
import type { SessionPrincipal } from "@/shared/session/session-principal";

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

/** 설정 아래에서 다시 로그인한 뒤 돌아가도 되는 화면. 인증 메일·카카오 콜백 같은 하위 경로는 넣지 않는다. */
const RETURNABLE_SETTINGS_PATHS: ReadonlySet<string> = new Set([
  "/settings",
  "/settings/contact",
  "/settings/login-methods",
]);

/** 인증 확인·외부 서비스 복귀 화면에 쓰이는 경로 조각. 어느 영역 아래에 있어도 복귀 경로로 쓰지 않는다. */
function isAuthOrCallbackSegment(segment: string): boolean {
  return /verify|callback|result|token|reset|confirm/i.test(segment);
}

type StoredReturn = { path: string; savedAt: number; userId: number; officeId: number | null };

export type ReturnTarget = { path: string; principal: SessionPrincipal };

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
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const segments = normalized.split("/").slice(1);
  const area = segments[0] ?? "";
  if (!RETURNABLE_AREAS.has(area)) return null;
  if (segments.some((segment) => segment === "" || isAuthOrCallbackSegment(segment))) return null;
  if (area === "settings") return RETURNABLE_SETTINGS_PATHS.has(normalized) ? normalized : null;
  // 카드 등록과 결제 복귀 화면은 결제 서비스를 거쳐 오는 흐름이라 되돌아오지 않는다. 스캔은 로컬 전용 기능이다.
  if (area === "billing" && segments[1] === "card") return null;
  if (area === "import" && segments[1] === "scan") return null;
  return normalized;
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** 세션이 끝난 주체를 모르면(기억한 주체가 없으면) 누구의 화면인지 확인할 수 없으므로 저장하지 않는다. */
export function saveReturnPath(
  raw: string | null | undefined,
  principal: SessionPrincipal | null,
): void {
  const store = storage();
  if (!store) return;
  const path = sanitizeReturnPath(raw);
  try {
    if (path === null || principal === null) store.removeItem(STORAGE_KEY);
    else {
      const value: StoredReturn = {
        path,
        savedAt: new Date().getTime(),
        userId: principal.userId,
        officeId: principal.officeId,
      };
      store.setItem(STORAGE_KEY, JSON.stringify(value));
    }
  } catch {
    // 저장소를 쓸 수 없으면 복귀 없이 기본 화면으로 간다.
  }
}

/** 저장된 복귀 경로와 그때의 주체를 한 번만 꺼내고 지운다. 없거나 오래됐거나 형식이 맞지 않으면 null. */
export function consumeReturnPath(now: number = new Date().getTime()): ReturnTarget | null {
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
    if (typeof parsed.userId !== "number") return null;
    if (now - parsed.savedAt > RETURN_PATH_TTL_MS || now < parsed.savedAt) return null;
    const path = sanitizeReturnPath(parsed.path);
    if (path === null) return null;
    const officeId = typeof parsed.officeId === "number" ? parsed.officeId : null;
    return { path, principal: { userId: parsed.userId, officeId } };
  } catch {
    return null;
  }
}
