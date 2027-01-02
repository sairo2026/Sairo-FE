import { z } from "zod";
import { apiFetch, withQuery } from "@/shared/api/client";

const TimelineItemSchema = z.object({
  // 서버가 새 종류를 더해도 이력 전체가 막히지 않도록 문자열로 받고, 모르는 값은 화면에서 '기록'으로 보인다.
  kind: z.string(),
  at: z.iso.datetime({ offset: true }),
  sourceId: z.number().nullish(),
  // 업무의 종류와 상담 방법. 직원이 적은 값만 오며, 없으면 짐작하지 않고 보통 업무·상담으로 보인다.
  taskKind: z.string().nullish(),
  contactMethod: z.string().nullish(),
  title: z.string().nullish(),
  detail: z.string().nullish(),
  // detail의 뒤가 잘렸는지. 없으면 잘렸는지 알 수 없다.
  detailTruncated: z.boolean().nullish(),
  fromStatus: z.string().nullish(),
  toStatus: z.string().nullish(),
  actorName: z.string().nullish(),
  subjectName: z.string().nullish(),
});
export type TimelineItem = z.infer<typeof TimelineItemSchema>;

const TimelinePageSchema = z.object({
  customerId: z.number(),
  items: z.array(TimelineItemSchema),
  nextCursor: z.string().nullish(),
  hasNext: z.boolean(),
});

const TIMELINE_PAGE_SIZE = 25;

/** 한 고객의 상담·방문·계약·업무 기록을 최근 것부터 받는다. */
export function fetchTimeline(
  customerId: number,
  params: { types: readonly string[]; cursor?: string },
  signal?: AbortSignal,
) {
  return apiFetch(
    withQuery(`/api/customers/${customerId}/timeline`, {
      types: params.types.length > 0 ? params.types.join(",") : undefined,
      cursor: params.cursor,
      size: TIMELINE_PAGE_SIZE,
    }),
    { schema: TimelinePageSchema, signal },
  );
}
