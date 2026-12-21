import { z } from "zod";

/**
 * 고객·매물 목록(slice) 응답의 이동 정보. 모두 선택 필드이므로 구 서버 응답도 오류 없이 읽는다.
 * nextCursor는 hasNext일 때만, prevCursor는 hasPrevious일 때만 값이 있다. 토큰은 해석하지 않고 그대로 보낸다.
 */
export const SliceMoveFieldsSchema = z.object({
  nextCursor: z.string().min(1).nullish().catch(undefined),
  prevCursor: z.string().min(1).nullish().catch(undefined),
  hasPrevious: z.boolean().optional().catch(undefined),
});

/**
 * slice 요청 본문. 위치는 쪽 번호(page), 이어서 이동(cursor), 끝(edge=LAST) 중 하나만 보낸다.
 * cursor와 edge는 criteria 안이 아니라 page·size와 같은 최상위에 둔다.
 */
export function buildSliceBody(
  criteria: object,
  size: number,
  position: { page: number; cursor?: string; edge?: "LAST" },
) {
  if (position.cursor !== undefined) return { criteria, size, cursor: position.cursor };
  if (position.edge !== undefined) return { criteria, size, edge: position.edge };
  return { criteria, size, page: position.page };
}
