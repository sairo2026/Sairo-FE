import { z } from "zod";

/** 골라서 넘길 수 있는 종류. */
export const TRANSFER_KINDS = ["CUSTOMER", "PROPERTY", "TASK", "CONTRACT", "VISIT"] as const;
export type TransferKind = (typeof TRANSFER_KINDS)[number];

/** 한 번에 보낼 수 있는 항목 수. 넘으면 나눠 보낸다. */
export const TRANSFER_BATCH_LIMIT = 100;

export const TransferPreviewResponseSchema = z.object({
  fromMembershipId: z.number(),
  fromName: z.string().nullable(),
  /** capped면 상한에서 세기를 멈춘 것이라 그 수 이상이다. */
  kinds: z.array(z.object({ targetType: z.string(), count: z.number(), capped: z.boolean() })),
});
export type TransferPreviewResponse = z.infer<typeof TransferPreviewResponseSchema>;

export const TransferItemsResponseSchema = z.object({
  items: z.array(
    z.object({
      targetType: z.enum(TRANSFER_KINDS),
      targetId: z.number(),
      /** 고객을 정하지 않은 방문은 null이다. */
      title: z.string().nullable(),
      version: z.number(),
    }),
  ),
  nextCursor: z.string().nullable(),
  hasNext: z.boolean(),
});
export type TransferItemsResponse = z.infer<typeof TransferItemsResponseSchema>;
export type TransferItem = TransferItemsResponse["items"][number];

/** TRANSFER는 완전히 넘기기, LEAVE는 휴가 동안 맡기기다. 돌려받을 날과 위임 번호는 LEAVE에서만 보낸다. */
export type WorkTransferRequest = {
  fromMembershipId: number;
  toMembershipId: number;
  mode: "TRANSFER" | "LEAVE";
  returnOn: string | null;
  delegationId: number | null;
  items: { targetType: TransferKind; targetId: number; version: number }[];
};

const MoveResultSchema = z.object({
  targetType: z.string(),
  targetId: z.number(),
  /** 서버가 새 결과를 더할 수 있어 문자열로 받고, 모르는 값은 넘기지 못한 것으로 본다. */
  result: z.string(),
  version: z.number().nullable(),
  /** 고객·매물·계약의 매물·방문의 고객 이름이나 업무 제목. 이름이 없으면 null이고 이전 서버는 보내지 않는다. */
  title: z.string().nullable().optional(),
});
export type MoveResult = z.infer<typeof MoveResultSchema>;

/** 일부 항목이 넘어가지 못해도 나머지는 저장되고 200으로 온다. */
export const WorkTransferResponseSchema = z.object({
  moved: z.number(),
  failed: z.number(),
  delegationId: z.number().nullable(),
  items: z.array(MoveResultSchema),
});
export type WorkTransferResponse = z.infer<typeof WorkTransferResponseSchema>;

export const DelegationListResponseSchema = z.object({
  items: z.array(
    z.object({
      delegationId: z.number(),
      fromMembershipId: z.number(),
      fromName: z.string().nullable(),
      toMembershipId: z.number(),
      toName: z.string().nullable(),
      returnOn: z.string(),
      /** 돌려받을 날이 되었다. 서버가 자동으로 돌려주지는 않는다. */
      due: z.boolean(),
      status: z.string(),
      total: z.number(),
      remaining: z.number(),
      createdAt: z.string(),
      closedAt: z.string().nullable(),
    }),
  ),
  nextCursor: z.string().nullable(),
  hasNext: z.boolean(),
});
export type DelegationListResponse = z.infer<typeof DelegationListResponseSchema>;
export type Delegation = DelegationListResponse["items"][number];

/** 한 번에 100건까지 돌려받는다. remaining이 0이 될 때까지 새 요청으로 이어 보낸다. */
export const DelegationReturnResponseSchema = z.object({
  moved: z.number(),
  failed: z.number(),
  remaining: z.number(),
  status: z.string(),
  items: z.array(MoveResultSchema),
});
export type DelegationReturnResponse = z.infer<typeof DelegationReturnResponseSchema>;

/** 담당과 공유가 바뀐 기록. from이 없으면 처음 정한 담당이다. */
export const WorkHistoryResponseSchema = z.object({
  items: z.array(
    z.object({
      id: z.number(),
      action: z.string(),
      fromMembershipId: z.number().nullable(),
      fromName: z.string().nullable(),
      toMembershipId: z.number().nullable(),
      toName: z.string().nullable(),
      actorMembershipId: z.number().nullable(),
      actorName: z.string().nullable(),
      at: z.string(),
    }),
  ),
  nextCursor: z.string().nullable(),
  hasNext: z.boolean(),
});
export type WorkHistoryResponse = z.infer<typeof WorkHistoryResponseSchema>;
