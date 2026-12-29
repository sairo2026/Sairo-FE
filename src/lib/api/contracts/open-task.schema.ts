import { z } from "zod";

/** 맡을 사람을 정하지 않고 사무소에 올려 둔 업무. 먼저 맡은 사람이 담당자가 된다. */
export const OpenTaskListResponseSchema = z.object({
  items: z.array(
    z.object({
      taskId: z.number(),
      title: z.string(),
      dueDate: z.string(),
      dueTime: z.string().nullable(),
      relatedCustomerId: z.number().nullable(),
      relatedCustomerName: z.string().nullable(),
      relatedPropertyId: z.number().nullable(),
      relatedPropertyName: z.string().nullable(),
      openedByMembershipId: z.number(),
      openedByName: z.string().nullable(),
      openedAt: z.string(),
      version: z.number(),
    }),
  ),
  nextCursor: z.string().nullable(),
  hasNext: z.boolean(),
});
export type OpenTaskListResponse = z.infer<typeof OpenTaskListResponseSchema>;
export type OpenTaskItem = OpenTaskListResponse["items"][number];

/** 담당자는 보내지 않는다. 맡는 사람이 나올 때까지 서버가 올린 사람을 담당자로 둔다. */
export const OpenTaskCreateRequestSchema = z.object({
  title: z.string(),
  dueDate: z.iso.date(),
  dueTime: z.string().nullable(),
  relatedCustomerId: z.number().nullable(),
  relatedPropertyId: z.number().nullable(),
  memo: z.string().nullable(),
});
export type OpenTaskCreateRequest = z.infer<typeof OpenTaskCreateRequestSchema>;

/** 올리기·내리기·맡기·다시 올리기의 결과. state는 OPEN, CLAIMED, CLOSED(내림)다. */
export const OpenTaskStateResponseSchema = z.object({
  taskId: z.number(),
  state: z.string(),
  assigneeMembershipId: z.number(),
  version: z.number(),
});
export type OpenTaskStateResponse = z.infer<typeof OpenTaskStateResponseSchema>;
