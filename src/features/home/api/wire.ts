import { z } from "zod";
import { HomeSummaryResponseSchema } from "@/lib/api/contracts/work.schema";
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
