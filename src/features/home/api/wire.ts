import { z } from "zod";
import { HomeSummaryResponseSchema, TaskListResponseSchema } from "@/lib/api/contracts/work.schema";
import { TaskListWithScopeResponseSchema } from "@/lib/api/contracts/work-sharing.schema";

/** 후속업무의 contractId는 서버 배포 순서에 따라 빠진 응답이 올 수 있어 선택으로 받는다. */
const FollowupTaskWireSchema = HomeSummaryResponseSchema.shape.openFollowupTasks.element.extend({
  contractId: z.number().optional(),
});

export const HomeSummaryWireSchema = HomeSummaryResponseSchema.extend({
  openFollowupTasks: z.array(FollowupTaskWireSchema),
  /** 오늘 방문의 전체 건수. todayScheduledVisits는 todayVisitLimit만큼 잘려 올 수 있다. 이전 서버에는 없다. */
  todayScheduledVisitCount: z.number().int().nonnegative().optional(),
});
export type HomeSummary = z.infer<typeof HomeSummaryWireSchema>;

/**
 * 홈 한눈에 보기의 한 줄. 서버가 항목을 더할 수 있으므로 모르는 kind·reason도 받아 두고 화면에서 고른다.
 * kind가 VISIT·VISIT_REQUEST이면 parentId가, COORDINATION이면 id가 방문 조율 번호다.
 */
const OverviewItemSchema = z.object({
  kind: z.string(),
  id: z.number(),
  parentId: z.number().nullish(),
  date: z.iso.date().nullish(),
  at: z.iso.datetime({ offset: true }).nullish(),
  title: z.string().nullish(),
  subtitle: z.string().nullish(),
  status: z.string().nullish(),
  reason: z.string().nullish(),
  /** 자동으로 생긴 업무의 출처. 원본을 볼 수 없으면 sourceId가 null이고, 이전 응답에는 없다. */
  sourceType: z.string().nullish(),
  sourceId: z.number().nullish(),
  assigneeMembershipId: z.number().nullish(),
  assigneeName: z.string().nullish(),
  /** 업무에만 있다. 중요도가 없는 이전 서버는 보내지 않는다. */
  importance: z.string().nullish(),
  /** 고객 시간을 기다리는 방문의 링크 상태. 그 밖의 항목은 null이고 이전 서버에는 없다. */
  customerLinkState: z.string().nullish(),
});
export type OverviewItem = z.infer<typeof OverviewItemSchema>;

/** 전체 건수는 오지 않는다. hasMore면 받은 것보다 더 있다는 것만 알 수 있다. */
const OverviewSectionSchema = z.object({
  items: z.array(OverviewItemSchema),
  hasMore: z.boolean(),
});

export const HomeOverviewWireSchema = z.object({
  date: z.iso.date(),
  priority: z.array(OverviewItemSchema),
  /** 먼저 할 일이 받은 것보다 더 있는지. 없는 응답이면 더 있는지 알 수 없다. */
  priorityHasMore: z.boolean().optional(),
  today: OverviewSectionSchema,
  overdue: OverviewSectionSchema,
  /** 오늘까지 다시 연락할 업무. 같은 업무가 today나 overdue에도 온다. 이전 서버에는 없다. */
  recontact: OverviewSectionSchema.nullish(),
  waiting: OverviewSectionSchema,
  recent: OverviewSectionSchema,
});
export type HomeOverview = z.infer<typeof HomeOverviewWireSchema>;

/** 업무 한 건. 목록의 한 줄과 같은 필드다. */
export const TaskDetailWireSchema = TaskListResponseSchema.shape.items.element.extend({
  importance: z.string().nullish(),
});

/** 전체 건수를 세지 않는 업무 목록. 다음 쪽 cursor만 온다. */
export const TaskSliceWireSchema = TaskListWithScopeResponseSchema.pick({ items: true }).extend({
  nextCursor: z.string().min(1).nullish(),
  hasNext: z.boolean(),
});

export const HomeCalendarWireSchema = z.object({
  date: z.iso.date(),
  monthDays: HomeSummaryResponseSchema.shape.calendarDays,
  visits: z.array(
    z.object({
      scheduleItemId: z.number(),
      coordinationId: z.number(),
      scheduledStartAt: z.iso.datetime({ offset: true }),
      scheduledEndAt: z.iso.datetime({ offset: true }),
      propertyName: z.string().nullable(),
      status: z.string(),
    }),
  ),
  /** 그날 방문 전체 건수. visits는 visitLimit만큼 잘려 올 수 있다. 이전 서버에는 없다. */
  visitTotal: z.number().int().nonnegative().optional(),
  tasks: z.array(
    z.object({
      taskId: z.number(),
      title: z.string(),
      dueDate: z.iso.date(),
      dueTime: z.iso.time().nullable(),
      sourceType: z.string(),
      sourceId: z.number().nullable(),
    }),
  ),
});
