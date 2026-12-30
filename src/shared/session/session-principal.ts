import type { SessionScope } from "./session-broadcast";

/**
 * 이 브라우저가 마지막으로 본 로그인 주체를 기억한다.
 * 카카오 로그인처럼 서버가 세션을 만든 뒤 업무 화면으로 바로 보내는 경로는 로그인 화면이 다른 탭에 알릴 기회가 없다.
 * 그래서 로그인한 화면에 처음 도착했을 때 주체가 바뀌었는지 이 값으로 판단한다.
 */
export type SessionPrincipal = {
  userId: number;
  officeId: number | null;
};

export const SESSION_PRINCIPAL_STORAGE_PREFIX = "sairo:session-principal:";

// 로그인 화면이 이미 다른 탭에 알렸거나 이 탭이 다른 탭의 알림을 받아 이동하는 중이면
// 착지한 화면에서 같은 변화를 다시 알리지 않는다. 착지까지 걸리는 시간만 기억한다.
const ANNOUNCED_TTL_MS = 2 * 60_000;
const announcedAt: Partial<Record<SessionScope, number>> = {};

function storageKey(scope: SessionScope): string {
  return `${SESSION_PRINCIPAL_STORAGE_PREFIX}${scope}`;
}

function parsePrincipal(value: string | null): SessionPrincipal | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<SessionPrincipal>;
    if (typeof parsed.userId !== "number") return null;
    return {
      userId: parsed.userId,
      officeId: typeof parsed.officeId === "number" ? parsed.officeId : null,
    };
  } catch {
    return null;
  }
}

/**
 * 사용자가 다르면 다른 주체다. 같은 사용자라도 소속 사무소가 둘 다 있는데 서로 다르면 다른 주체로 본다.
 * 사무소가 없다가 생기는 경우는 가입·인증 진행이라 같은 주체로 본다.
 */
export function isDifferentPrincipal(previous: SessionPrincipal, next: SessionPrincipal): boolean {
  if (previous.userId !== next.userId) return true;
  return (
    previous.officeId !== null && next.officeId !== null && previous.officeId !== next.officeId
  );
}

/** 이번 주체를 기억하고 그 전에 이 브라우저가 기억하던 주체를 돌려준다. 저장소가 막혀 있으면 null이다. */
export function rememberSessionPrincipal(
  scope: SessionScope,
  principal: SessionPrincipal,
): SessionPrincipal | null {
  if (typeof window === "undefined") return null;
  try {
    const previous = parsePrincipal(window.localStorage.getItem(storageKey(scope)));
    window.localStorage.setItem(storageKey(scope), JSON.stringify(principal));
    return previous;
  } catch {
    return null;
  }
}

// 이 탭이 세션 조회로 직접 확인한 주체. 브라우저 전체가 공유하는 저장소와 달리 다른 탭의 로그인에 영향을 받지 않는다.
const confirmedInTab: Partial<Record<SessionScope, SessionPrincipal>> = {};
/** 이 탭이 세션 조회로 확인한 주체를 기억한다. */
export function confirmSessionPrincipalInTab(
  scope: SessionScope,
  principal: SessionPrincipal,
): void {
  verifying.delete(scope);
  confirmedInTab[scope] = principal;
  notifyPrincipal(scope);
}

const principalListeners: Record<SessionScope, Set<() => void>> = {
  member: new Set(),
  operator: new Set(),
};

function notifyPrincipal(scope: SessionScope): void {
  for (const listener of [...principalListeners[scope]]) listener();
}

/** 이 탭이 확인한 주체가 새로 확인되거나 지워질 때마다 알린다. 지워질 때만 필요하면 subscribeTabPrincipalEpoch를 쓴다. */
export function subscribeConfirmedSessionPrincipal(
  scope: SessionScope,
  listener: () => void,
): () => void {
  principalListeners[scope].add(listener);
  return () => {
    principalListeners[scope].delete(listener);
  };
}

// 같은 사용자의 재조회는 화면과 입력을 버릴 이유가 아니다. 확인 전에는 과거 주체를 근거로 사용하지 않는다.
const verifying = new Set<SessionScope>();
export function pauseSessionPrincipalCheck(scope: SessionScope): void {
  verifying.add(scope);
  delete confirmedInTab[scope];
}
export function isSessionPrincipalPending(scope: SessionScope): boolean {
  return verifying.has(scope);
}

// 이 탭이 확인한 주체를 무효화한 횟수. 주체 확인 요청을 보낸 뒤 이 값이 바뀌었다면 세션이 바뀐 것이므로 응답을 쓰지 않는다.
const tabPrincipalEpoch: Record<SessionScope, number> = { member: 0, operator: 0 };

/** 이 탭이 확인한 주체의 무효화 횟수를 읽는다. 비동기 확인을 시작할 때 읽어 두고 응답 도착 때 비교한다. */
export function readTabPrincipalEpoch(scope: SessionScope): number {
  return tabPrincipalEpoch[scope];
}

const epochListeners: Record<SessionScope, Set<() => void>> = {
  member: new Set(),
  operator: new Set(),
};

/** 주체가 무효화될 때마다 알린다. 이전 계정의 처리 결과나 검색어를 화면에서 비우는 데 쓴다. */
export function subscribeTabPrincipalEpoch(scope: SessionScope, listener: () => void): () => void {
  epochListeners[scope].add(listener);
  return () => {
    epochListeners[scope].delete(listener);
  };
}

/** 이 탭이 확인해 둔 주체를 지운다. 로그아웃·세션 만료·주체 전환 때 이전 주체가 새 세션에 쓰이지 않게 한다. */
export function forgetConfirmedSessionPrincipalInTab(scope: SessionScope): void {
  verifying.delete(scope);
  tabPrincipalEpoch[scope] += 1;
  delete confirmedInTab[scope];
  for (const listener of [...epochListeners[scope]]) listener();
  notifyPrincipal(scope);
}

/** 이 탭이 직접 확인한 주체를 읽는다. 확인한 적이 없으면 null이다(다른 탭이 기록한 값은 쓰지 않는다). */
export function readConfirmedSessionPrincipal(scope: SessionScope): SessionPrincipal | null {
  return confirmedInTab[scope] ?? null;
}

/** 이 브라우저가 마지막으로 본 주체를 읽는다. 이 탭의 확인이 끝나기 전에 미리 가릴 때만 쓰고 확인값으로 쓰지 않는다. */
export function readRememberedSessionPrincipal(scope: SessionScope): SessionPrincipal | null {
  if (typeof window === "undefined") return null;
  try {
    return parsePrincipal(window.localStorage.getItem(storageKey(scope)));
  } catch {
    return null;
  }
}

/** 시험에서 탭 상태를 비운다. */
export function resetConfirmedSessionPrincipalsForTest(): void {
  verifying.clear();
  delete confirmedInTab.member;
  delete confirmedInTab.operator;
}

/** 로그아웃하면 기억한 주체를 지운다. */
export function forgetSessionPrincipal(scope: SessionScope): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(storageKey(scope));
  } catch {
    // 저장소가 막힌 환경에서는 기억한 값도 없다.
  }
}

/** 이 탭의 다음 착지에서 확인할 로그인 변화를 이미 다른 탭이 알고 있다고 표시한다. */
export function markSessionChangeAnnounced(scope: SessionScope, now: number = Date.now()): void {
  announcedAt[scope] = now;
}

/** 표시가 있고 아직 유효하면 true를 돌려주고 표시를 지운다. */
export function consumeSessionChangeAnnounced(
  scope: SessionScope,
  now: number = Date.now(),
): boolean {
  const at = announcedAt[scope];
  delete announcedAt[scope];
  return at !== undefined && now - at <= ANNOUNCED_TTL_MS;
}
