import { HttpResponse } from "msw";
import { mockErrors } from "./error-responses";

/** 목록 서버의 cursor 이동을 흉내 낸다. 토큰은 불투명 문자열이며 "A.<행 번호>"는 뒤쪽, "B.<행 번호>"는 앞쪽 이동이다. */
export const MOCK_CURSOR_PREFIX = "mockcursor";

type SliceRequest = { page?: number; size: number; cursor?: string; edge?: string };

function invalid(field: "cursor" | "edge") {
  return mockErrors.validation([{ field, message: "이동 위치를 확인해 주세요." }]);
}

export function mockSliceResponse<T>(items: T[], request: SliceRequest) {
  const { page, size, cursor, edge } = request;
  if (cursor !== undefined && (page !== undefined || edge !== undefined)) return invalid("cursor");
  if (edge !== undefined && (edge !== "LAST" || page !== undefined)) return invalid("edge");
  let start = (page ?? 0) * size;
  let end = start + size;
  if (edge === "LAST") {
    start = Math.max(0, items.length - size);
    end = items.length;
  } else if (cursor !== undefined) {
    const match = /^mockcursor\.([AB])\.(\d+)$/.exec(cursor);
    if (!match) return invalid("cursor");
    const row = Number(match[2]);
    if (match[1] === "A") {
      // 기준 행 다음부터 가져온다.
      start = row + 1;
      end = start + size;
    } else {
      end = row;
      start = Math.max(0, end - size);
    }
  }
  const slice = items.slice(start, end);
  const hasNext = end < items.length;
  const hasPrevious = start > 0 && (page !== undefined || cursor !== undefined || edge === "LAST");
  return HttpResponse.json({
    items: slice,
    page: page ?? 0,
    size,
    hasNext,
    hasPrevious,
    nextCursor: hasNext && slice.length > 0 ? `${MOCK_CURSOR_PREFIX}.A.${end - 1}` : null,
    prevCursor: hasPrevious && slice.length > 0 ? `${MOCK_CURSOR_PREFIX}.B.${start}` : null,
  });
}

/** 다음 쪽 cursor만 주는 목록의 응답. 이전 쪽 cursor와 전체 건수는 없다. */
export function mockForwardSlice<T>(
  items: T[],
  cursor: string | null,
  size: number,
  extra: object = {},
) {
  const match = cursor === null ? null : /^mockcursor\.A\.(\d+)$/.exec(cursor);
  if (cursor !== null && !match) return invalid("cursor");
  const start = match ? Number(match[1]) + 1 : 0;
  const end = start + size;
  const hasNext = end < items.length;
  return HttpResponse.json({
    items: items.slice(start, end),
    nextCursor: hasNext ? `mockcursor.A.${end - 1}` : null,
    hasNext,
    ...extra,
  });
}
