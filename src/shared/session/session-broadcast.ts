import {
  forgetConfirmedSessionPrincipalInTab,
  forgetSessionPrincipal,
  markSessionChangeAnnounced,
} from "./session-principal";
import { clearUnconfirmedHandovers } from "./unconfirmed-handover";

/**
 * 같은 브라우저의 다른 탭에 로그인·로그아웃을 알린다.
 * 세션 쿠키는 탭끼리 같이 쓰지만 화면에 남은 조회 결과는 탭마다 따로 있어서, 알리지 않으면
 * 다른 탭은 다음 조작 전까지 이전 계정의 화면을 그대로 보여 준다.
 * BroadcastChannel을 쓰고, 없는 브라우저에서는 localStorage의 storage 이벤트로 대신 알린다.
 */

export type SessionScope = "member" | "operator";

export type SessionChange = {
  type: "signed-out" | "signed-in";
  scope: SessionScope;
};

const localSessionListeners = new Set<(change: SessionChange) => void>();

export function subscribeLocalSessionChanges(
  listener: (change: SessionChange) => void,
): () => void {
  localSessionListeners.add(listener);
  return () => {
    localSessionListeners.delete(listener);
  };
}

type SessionMessage = SessionChange & { source: string; at: number };

export const SESSION_CHANNEL_NAME = "sairo-session";
export const SESSION_STORAGE_KEY = "sairo:session-change";
// 전송은 성공했지만 수신 탭에서 채널을 만들지 못한 경우에만 읽는 보조 신호다.
const STORAGE_ONLY_KEY = SESSION_STORAGE_KEY + ":storage-only";

// 같은 탭이 보낸 알림을 그 탭이 다시 처리하지 않도록 탭마다 다른 값을 붙인다.
const TAB_ID =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;

function hasBroadcastChannel(): boolean {
  return typeof BroadcastChannel !== "undefined";
}

function parseMessage(value: unknown): SessionMessage | null {
  if (typeof value !== "object" || value === null) return null;
  const message = value as Partial<SessionMessage>;
  if (message.type !== "signed-out" && message.type !== "signed-in") return null;
  if (message.scope !== "member" && message.scope !== "operator") return null;
  if (typeof message.source !== "string" || message.source === TAB_ID) return null;
  return message as SessionMessage;
}

/**
 * 이 탭에서 일어난 로그인·로그아웃을 다른 탭에 알린다. 알리지 못해도 이 탭의 처리는 그대로 진행한다.
 * 로그인을 알렸으면 착지한 화면이 같은 로그인을 다시 알리지 않게 표시하고, 로그아웃이면 기억한 주체를 지운다.
 */
export function announceSessionChange(change: SessionChange): void {
  if (typeof window === "undefined") return;
  // 캐시된 주체가 없어도 이전 요청이 새 로그인으로 이어지지 않게 한다.
  forgetConfirmedSessionPrincipalInTab(change.scope);
  if (change.type === "signed-in") markSessionChangeAnnounced(change.scope);
  else {
    forgetSessionPrincipal(change.scope);
    if (change.scope === "member") clearUnconfirmedHandovers();
  }
  postSessionChange(change);
}

/** 로그인한 화면에 도착해 주체가 바뀐 것을 알게 됐을 때 다른 탭에 로그인을 알린다. */
export function announceDetectedSignIn(scope: SessionScope): void {
  if (typeof window === "undefined") return;
  postSessionChange({ type: "signed-in", scope });
}

function closeChannel(channel?: BroadcastChannel): void {
  try {
    channel?.close();
  } catch {
    // 닫기 오류는 이미 전송한 세션 신호를 다시 보낼 이유가 아니다.
  }
}

type MemberShell = {
  sessionChanged?: (type: SessionChange["type"]) => void;
  sessionExpired?: () => void;
  sessionConfirmed?: () => void;
};

function memberShell(): MemberShell | undefined {
  if (window.top !== window) return;
  return (window as Window & { __sairoShell?: MemberShell }).__sairoShell;
}

/** 회원 접근 상태의 새 응답을 확인했다. 앱은 만료 뒤 한 번만 복귀하며 회원 정보는 넘기지 않는다. */
export function notifyMemberSessionConfirmed(): void {
  if (typeof window === "undefined") return;
  try {
    const path = window.location.pathname;
    if (path === "/ops" || path.startsWith("/ops/")) return;
    memberShell()?.sessionConfirmed?.();
  } catch {
    // 앱 통로의 사용 가능 여부와 웹의 접근 상태는 별도로 판단한다.
  }
}

/** 회원 업무 중 만료된 경우에만 앱의 임시 작업을 정리한다. 복귀 경로와 로그인 화면은 웹이 관리한다. */
export function notifyMemberSessionExpiry(): void {
  if (typeof window === "undefined") return;
  try {
    memberShell()?.sessionExpired?.();
  } catch {
    // 읽기 권한이나 서버 로그인 상태를 추정하지 않고 웹의 만료 처리를 계속한다.
  }
}

function notifyMemberShell(change: SessionChange): void {
  if (change.scope !== "member" || window.top !== window) return;
  if (change.type !== "signed-in" && change.type !== "signed-out") return;
  try {
    // 저장소 변경 이벤트는 쓴 문서에는 오지 않는다. 이동 전에 앱의 정리 신호만 보낸다.
    memberShell()?.sessionChanged?.(change.type);
  } catch {
    // 앱 통로가 닫혔어도 다른 탭 통지는 계속한다.
  }
}

function postSessionChange(change: SessionChange): void {
  for (const listener of localSessionListeners) listener(change);
  const message: SessionMessage = {
    type: change.type,
    scope: change.scope,
    source: TAB_ID,
    at: Date.now(),
  };
  let published = false;
  let channel: BroadcastChannel | undefined;
  try {
    if (hasBroadcastChannel()) {
      channel = new BroadcastChannel(SESSION_CHANNEL_NAME);
      channel.postMessage(message);
      published = true;
    }
  } catch {
    // 생성 또는 전송이 거절된 환경에서도 아래 대체 경로를 쓴다.
  } finally {
    closeChannel(channel);
  }
  if (!published) notifyMemberShell(change);
  const storageKey = published ? STORAGE_ONLY_KEY : SESSION_STORAGE_KEY;
  try {
    // storage 이벤트는 값이 바뀔 때만 다른 탭에 전달되므로 시각과 탭 값을 넣어 매번 다른 값으로 쓰고 바로 지운다.
    window.localStorage.setItem(storageKey, JSON.stringify(message));
    window.localStorage.removeItem(storageKey);
  } catch {
    // 저장소가 막힌 환경에서는 다른 탭이 다음 요청에서 세션 만료를 받아 로그인 화면으로 간다.
  }
}

/** 다른 탭이 보낸 로그인·로그아웃 알림을 받는다. 반환한 함수를 부르면 더 받지 않는다. */
export function subscribeSessionChanges(listener: (change: SessionChange) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const deliver = (value: unknown) => {
    const message = parseMessage(value);
    if (message) listener({ type: message.type, scope: message.scope });
  };

  let channel: BroadcastChannel | undefined;
  try {
    if (hasBroadcastChannel()) {
      channel = new BroadcastChannel(SESSION_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent) => deliver(event.data);
    }
  } catch {
    closeChannel(channel);
    channel = undefined;
  }
  // 송신 탭에서만 채널 전송이 거절될 수 있어 저장소도 함께 구독한다.

  function onStorage(event: StorageEvent) {
    if (!event.newValue) return;
    if (event.key !== SESSION_STORAGE_KEY && (channel || event.key !== STORAGE_ONLY_KEY)) return;
    try {
      deliver(JSON.parse(event.newValue));
    } catch {
      // 다른 코드가 같은 키에 쓴 값은 무시한다.
    }
  }
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("storage", onStorage);
    closeChannel(channel);
  };
}
