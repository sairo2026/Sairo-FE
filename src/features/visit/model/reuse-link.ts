import { normalizeLinkToken } from "@/shared/lib/link-token";
import { BLOCK_MINUTES, parseSubmittedSlots, rangesToBlocks } from "./customer-times";
import { kstParts } from "./time";

/** Accept a token or a link from this app, without ever putting it in a query string. */
export function previousCustomerToken(value: string, origin: string): string | null {
  const raw = value.trim();
  const direct = normalizeLinkToken(raw);
  if (direct) return direct;
  try {
    const url = new URL(raw);
    if (url.origin !== origin || url.search || url.username || url.password) return null;
    if (url.pathname === "/visit-responses" || url.pathname === "/visit-responses/") {
      return normalizeLinkToken(url.hash.slice(1));
    }
    if (url.hash) return null;
    const match = /^\/visit-responses\/([^/]+)\/?$/.exec(url.pathname);
    return match ? normalizeLinkToken(match[1]) : null;
  } catch {
    return null;
  }
}

/** 이전에 확인한 시간을 서버 격자(5분) 그대로 옮긴다. 넓히지 않으며 날짜를 넘는 구간은 뺀다. */
export function safeReusableBlocks(raw: unknown) {
  return rangesToBlocks(
    parseSubmittedSlots(raw).flatMap((slot) => {
      const start = kstParts(slot.startsAt);
      const end = kstParts(slot.endsAt);
      if (start.date !== end.date) return [];
      return [{ date: start.date, start: start.time, end: end.time }];
    }),
    BLOCK_MINUTES,
  );
}
