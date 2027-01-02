/**
 * 로그인하지 않은 채 휴대전화 알림을 누르면, 로그인한 뒤 그 알림을 이어 열 수 있게 번호만 탭 안에 잠시 둔다.
 * 카카오 로그인은 돌아올 주소를 받지 않는다. 다른 계정으로 로그인해도 서버가 남의 알림을 알려 주지 않으므로
 * 누구의 알림인지는 저장하지 않는다.
 */
const STORAGE_KEY = "sairo.notification.pending";
const TTL_MS = 30 * 60_000;

export function parseNotificationId(raw: string | string[] | null | undefined): number | null {
  const text = Array.isArray(raw) ? raw[0] : raw;
  if (!text || !/^[1-9]\d{0,15}$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) ? id : null;
}

export function notificationOpenPath(notificationId: number): string {
  return `/notifications/open?id=${notificationId}`;
}

export function rememberNotification(notificationId: number): void {
  try {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ id: String(notificationId), savedAt: new Date().getTime() }),
    );
  } catch {
    // 저장소를 쓸 수 없으면 로그인 뒤 첫 화면에 머문다.
  }
}

/** 한 번 꺼내면 지운다. 없거나 오래됐으면 null. */
export function takePendingNotification(now: number = new Date().getTime()): number | null {
  try {
    const value = window.sessionStorage.getItem(STORAGE_KEY);
    window.sessionStorage.removeItem(STORAGE_KEY);
    if (!value) return null;
    const saved = JSON.parse(value) as { id?: unknown; savedAt?: unknown };
    if (typeof saved.id !== "string" || typeof saved.savedAt !== "number") return null;
    if (now < saved.savedAt || now - saved.savedAt > TTL_MS) return null;
    return parseNotificationId(saved.id);
  } catch {
    return null;
  }
}
