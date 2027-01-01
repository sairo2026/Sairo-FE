import { z } from "zod";
import { TaskCreateResponseSchema, TaskListResponseSchema } from "./work.schema";

/** 업무 목록의 구분. 본인이 만든 업무, 다른 사람이 배정한 업무, 여러 명이 함께 맡는 공유 업무다. */
export const WORK_VIEWS = ["PERSONAL", "ASSIGNED", "SHARED"] as const;
export type WorkView = (typeof WORK_VIEWS)[number];

/** 공유 업무 참여자와 공동 담당자의 상한. 서버가 이보다 많으면 400으로 거절한다. */
export const WORK_MEMBER_LIMIT = 20;

/**
 * 업무 목록 한 줄에 붙는 배정·공유 정보. 이전 서버는 보내지 않으므로 모두 선택값이다.
 * 중개보조원에게는 서버가 배정자와 원래 담당자를 null로 가린다.
 */
export const TaskScopeFieldsSchema = z.object({
  scope: z.string().optional(),
  shared: z.boolean().optional(),
  claimed: z.boolean().optional(),
  assignedByMembershipId: z.number().nullable().optional(),
  assignedByName: z.string().nullable().optional(),
  originMembershipId: z.number().nullable().optional(),
  originName: z.string().nullable().optional(),
  /** HIGH, NORMAL, LOW. 중요도가 없는 이전 서버는 보내지 않는다. */
  importance: z.string().nullable().optional(),
  /**
   * 맡을 사람을 구하려고 올린 업무이면 그 상태, 아니면 null이다. WAITING은 기다리는 중, CLAIMED는 누가 맡은 뒤다.
   * 서버가 상태를 더해도 업무 목록 전체를 막지 않도록 문자열로 받는다.
   */
  openTask: z
    .object({
      state: z.string(),
      openedByMembershipId: z.number(),
      openedByName: z.string().nullable(),
      claimedByMembershipId: z.number().nullable(),
      claimedByName: z.string().nullable(),
    })
    .nullable()
    .optional(),
});

export const TaskListWithScopeResponseSchema = TaskListResponseSchema.extend({
  items: z.array(TaskListResponseSchema.shape.items.element.extend(TaskScopeFieldsSchema.shape)),
});
export type TaskListWithScopeResponse = z.infer<typeof TaskListWithScopeResponseSchema>;
export type TaskWithScope = TaskListWithScopeResponse["items"][number];

/** 대표 전용 구성원별 업무 현황. 건수는 모두 진행 중인 것만 센다. */
export const WorkStatusResponseSchema = z.object({
  members: z.array(
    z.object({
      membershipId: z.number(),
      name: z.string(),
      role: z.string(),
      customers: z.number(),
      properties: z.number(),
      tasksTodo: z.number(),
      tasksOverdue: z.number(),
      sharedTasks: z.number(),
      contractsOpen: z.number(),
      visitsOpen: z.number(),
    }),
  ),
});
export type WorkStatusResponse = z.infer<typeof WorkStatusResponseSchema>;
export type MemberWorkStatus = WorkStatusResponse["members"][number];

/** 담당자·공동 담당자로 거른 고객 목록. 개인정보는 이름만 온다. */
export const WorkCustomerListResponseSchema = z.object({
  items: z.array(
    z.object({
      customerId: z.number(),
      name: z.string(),
      managingMembershipId: z.number(),
      managingName: z.string().nullable(),
      version: z.number(),
      updatedAt: z.iso.datetime({ offset: true }),
    }),
  ),
  page: z.number(),
  size: z.number(),
  totalElements: z.number(),
});
export type WorkCustomerListResponse = z.infer<typeof WorkCustomerListResponseSchema>;

export const SharedTaskCreateRequestSchema = z.object({
  title: z.string(),
  dueDate: z.iso.date(),
  dueTime: z.string().nullable(),
  relatedCustomerId: z.number().nullable(),
  relatedPropertyId: z.number().nullable(),
  memo: z.string().nullable(),
  /** 만든 사람은 서버가 참여자에 더한다. 비어 있으면 400이다. */
  participantMembershipIds: z.array(z.number()).min(1).max(WORK_MEMBER_LIMIT),
});
export type SharedTaskCreateRequest = z.infer<typeof SharedTaskCreateRequestSchema>;

export const SharedTaskCreateResponseSchema = z.object({
  task: TaskCreateResponseSchema,
  participantMembershipIds: z.array(z.number()),
});
export type SharedTaskCreateResponse = z.infer<typeof SharedTaskCreateResponseSchema>;

/** 재배정·회수·맡기 결과. 한 건이라도 실패하면 서버가 아무것도 바꾸지 않고 오류로 답한다. */
export const WorkChangeResultSchema = z.object({
  changed: z.number(),
  unchanged: z.number(),
  items: z.array(
    z.object({
      targetType: z.string(),
      targetId: z.number(),
      previousMembershipId: z.number().nullable(),
      assigneeMembershipId: z.number(),
      version: z.number(),
      changed: z.boolean(),
    }),
  ),
});
export type WorkChangeResult = z.infer<typeof WorkChangeResultSchema>;

/** 배정자·참여자 조회 한 건. action은 현재 담당자를 정한 마지막 동작이고, 이력이 없으면 null이다. */
export const WorkLookupResponseSchema = z.object({
  items: z.array(
    z.object({
      targetType: z.string(),
      targetId: z.number(),
      assigneeMembershipId: z.number().nullable(),
      assigneeName: z.string().nullable(),
      assignedByMembershipId: z.number().nullable(),
      assignedByName: z.string().nullable(),
      action: z.string().nullable(),
      shared: z.boolean(),
      sharedMembers: z.array(z.object({ membershipId: z.number(), name: z.string().nullable() })),
    }),
  ),
});
export type WorkLookupItem = z.infer<typeof WorkLookupResponseSchema>["items"][number];
