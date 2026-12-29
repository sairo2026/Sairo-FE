import { z } from "zod";

/** 대표가 구성원의 담당을 한 번에 넘길 수 있는 종류. 계약과 방문은 넘기지 않는다. */
export const HANDOVER_KINDS = ["CUSTOMER", "PROPERTY", "TASK"] as const;
export type HandoverKind = (typeof HANDOVER_KINDS)[number];

export const WorkHandoverRequestSchema = z.object({
  toMembershipId: z.number(),
  /** 비어 있으면 서버가 400으로 거절한다. */
  kinds: z.array(z.enum(HANDOVER_KINDS)).min(1),
});
export type WorkHandoverRequest = z.infer<typeof WorkHandoverRequestSchema>;

/**
 * 인계 결과. 한 번에 모두 넘어가거나 아무것도 넘어가지 않는다.
 * handedOver에는 요청한 종류만 온다. 뒤의 두 값은 인계 뒤에도 남아 있는 계약과 방문 건수다.
 */
export const WorkHandoverResponseSchema = z.object({
  fromMembershipId: z.number(),
  toMembershipId: z.number(),
  handedOver: z.object({
    CUSTOMER: z.number().optional(),
    PROPERTY: z.number().optional(),
    TASK: z.number().optional(),
  }),
  contractsNotHandedOver: z.number(),
  visitsNotHandedOver: z.number(),
});
export type WorkHandoverResponse = z.infer<typeof WorkHandoverResponseSchema>;
