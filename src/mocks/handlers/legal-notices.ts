import { http, HttpResponse } from "msw";
import {
  INVITE_ACCEPT_NOTICE,
  OFFICE_REGISTER_NOTICE,
  ROLE_CHANGE_NOTICE,
  SIGNUP_NOTICE,
  STAFF_APPROVE_NOTICE,
  STAFF_REQUEST_NOTICE,
} from "@/shared/legal-notices/notices";
import type { LegalNotice } from "@/shared/legal-notices/notices";
import { errorResponse } from "../error-responses";

/**
 * 서버(BE #798)와 같은 방식의 모의 법적 고지 API. 내용 해시는 제목·본문·확인 문구를 제어 문자(U+001F)로
 * 이어 붙인 UTF-8의 SHA-256 소문자 16진이다. 문구는 DOCS 확정본(notices.ts)과 같다.
 */
const SEPARATOR = "\u001F";

export async function mockLegalNoticeHash(title: string, body: string, confirmText: string) {
  const bytes = new TextEncoder().encode(`${title}${SEPARATOR}${body}${SEPARATOR}${confirmText}`);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const MOCK_NOTICES: Array<[LegalNotice, string]> = [
  [SIGNUP_NOTICE, "CHECKBOX"],
  [OFFICE_REGISTER_NOTICE, "CHECKBOX"],
  [STAFF_REQUEST_NOTICE, "CHECKBOX"],
  [INVITE_ACCEPT_NOTICE, "CHECKBOX"],
  [STAFF_APPROVE_NOTICE, "CHECKBOX"],
  [ROLE_CHANGE_NOTICE, "BUTTON"],
];

export async function mockLegalNoticeCatalogItems() {
  return Promise.all(
    MOCK_NOTICES.map(async ([notice, method]) => {
      const confirmText = notice.checkLabel ?? "확인";
      return {
        routeCode: notice.path,
        itemCode: notice.itemCode,
        version: notice.version,
        title: notice.title,
        body: notice.body,
        confirmText,
        confirmationMethod: method,
        contentHash: await mockLegalNoticeHash(notice.title, notice.body, confirmText),
      };
    }),
  );
}

let pending = false;

/** 시험·시나리오에서 ⑥ 기존 이용자 변경 고지 대상 여부를 정한다. */
export function setMockLegalNoticePending(next: boolean) {
  pending = next;
}

export function resetMockLegalNotices() {
  pending = false;
}

export const legalNoticeHandlers = [
  http.get("/api/legal-notices/catalog", async () =>
    HttpResponse.json({ items: await mockLegalNoticeCatalogItems() }),
  ),
  http.get("/api/legal-notices/status", () =>
    HttpResponse.json({ legalNoticePending: pending, routes: [] }),
  ),
  http.post("/api/legal-notices/confirmations", async ({ request }) => {
    const body = (await request.json()) as Record<string, string>;
    if (body.routeCode !== "EXISTING_USER_NOTICE") {
      return errorResponse(400, "INVALID_REQUEST", "이 경로는 해당 요청 본문으로만 기록합니다.", {
        fieldErrors: [{ field: "routeCode", code: "NOT_ALLOWED", message: "허용되지 않습니다." }],
      });
    }
    const item = (await mockLegalNoticeCatalogItems()).find(
      (candidate) => candidate.routeCode === body.routeCode,
    );
    if (
      !item ||
      item.itemCode !== body.itemCode ||
      item.version !== body.version ||
      item.contentHash !== body.contentHash
    ) {
      return errorResponse(409, "LEGAL_NOTICE_STALE", "법적 고지 문구가 바뀌었습니다.");
    }
    const alreadyConfirmed = !pending;
    pending = false;
    return HttpResponse.json({
      routeCode: item.routeCode,
      itemCode: item.itemCode,
      version: item.version,
      contentHash: item.contentHash,
      officeId: null,
      confirmationKind: "INITIAL",
      confirmedAt: "2026-12-24T10:00:00+09:00",
      alreadyConfirmed,
    });
  }),
];
