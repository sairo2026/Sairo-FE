import { http, HttpResponse } from "msw";
import { errorResponse } from "../error-responses";

type MockShare = { membershipId: number; name: string; canEdit: boolean };

/** 업무 범위를 담당·공유 기록으로 좁힌 사무소를 2번 중개사로 볼 때의 상태. 공유는 "CUSTOMER:302"처럼 적는다. */
export type MockRecordScope = {
  shares: Record<string, MockShare[]>;
  /** 볼 수 없는 기록. 서버처럼 조회 결과에서 뺀다. */
  hidden?: string[];
};

const NOW = "2026-11-10T09:00:00+09:00";

let scope: MockRecordScope | null = null;

/** null이면 지금 서버처럼 범위를 좁히지 않은 사무소다. 중개사 화면을 보는 시험에서만 쓴다. */
export function setMockRecordScope(next: MockRecordScope | null): void {
  scope = next;
}

const restricted = () =>
  scope
    ? errorResponse(403, "RECORD_SCOPE_RESTRICTED", "사무소가 정한 업무 범위에서는 쓸 수 없습니다.")
    : undefined;

/** 범위를 좁히지 않았으면 아무것도 답하지 않아 기존 모의 응답이 그대로 쓰인다. */
export const recordScopeHandlers = [
  http.get("/api/exports", restricted),
  http.get("/api/exports/allowed-tables", restricted),
  http.get("/api/settlements", restricted),
  http.get("/api/memberships/me", () =>
    scope
      ? HttpResponse.json({
          membershipId: 2,
          officeId: 12,
          officeName: "사이로 공인중개사사무소",
          role: "AGENT",
          status: "APPROVED",
          requestSource: "REQUEST",
          createdAt: NOW,
          updatedAt: NOW,
          version: 1,
        })
      : undefined,
  ),
  http.get("/api/work/lookup", ({ request }) => {
    if (!scope) return undefined;
    const { searchParams } = new URL(request.url);
    const targetType = searchParams.get("targetType") ?? "";
    const { shares, hidden = [] } = scope;
    const items = (searchParams.get("ids") ?? "")
      .split(",")
      .filter((id) => !hidden.includes(`${targetType}:${id}`))
      .map((id) => ({
        targetType,
        targetId: Number(id),
        sharedMembers: shares[`${targetType}:${id}`] ?? [],
      }));
    return HttpResponse.json({ items });
  }),
];
