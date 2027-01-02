import { z } from "zod";
import { listPropertySlice } from "@/features/property/api/property.api";
import { DirectRecordSchema, VisitOverlapSchema } from "@/lib/api/contracts/visit.schema";
import { apiFetch } from "@/shared/api/client";
import { ENTITY_SEARCH_LIMIT } from "@/shared/hooks/use-entity-search";

const directRecordResultWire = z.object({
  coordinationId: z.number(),
  version: z.number(),
  directRecord: DirectRecordSchema,
  overlaps: z.array(VisitOverlapSchema).optional(),
});

export type DirectRecordRequest = {
  visits: Array<{ propertyId: number; visitedAt: string; endedAt?: string }>;
  customerIds: number[];
  managerMembershipId: number | null;
  /** 겹치는 방문을 화면에서 보여 주고 사용자가 확인한 뒤에만 true로 보낸다. */
  acknowledgeOverlaps: boolean;
};

/** 다녀온 방문을 남긴다. 같은 키로 다시 보내면 서버가 처음 결과를 돌려준다. */
export function createDirectRecord(
  request: DirectRecordRequest,
  idempotencyKey: string,
  signal: AbortSignal,
) {
  return apiFetch("/api/visit-coordinations/direct-records", {
    method: "POST",
    body: request,
    idempotencyKey,
    signal,
    retry: false,
    schema: directRecordResultWire,
  });
}

/** 나중에 고객을 연결한다. 이미 연결된 고객은 서버가 무시한다. */
export function linkDirectRecordCustomers(
  coordinationId: number,
  customerIds: number[],
  version: number,
) {
  return apiFetch(`/api/visit-coordinations/${coordinationId}/direct-record/customers`, {
    method: "POST",
    body: { customerIds },
    headers: { "If-Match": String(version) },
    retry: false,
    schema: directRecordResultWire,
  });
}

/** 직접 기록은 우리 사무소의 거래 중 매물만 받는다. 허용받은 매물은 찾지 않는다. */
export async function searchOwnProperties(keyword: string, signal: AbortSignal, pageIndex = 0) {
  const page = await listPropertySlice(
    { keyword, registrationStage: "ACTIVE", page: pageIndex, size: ENTITY_SEARCH_LIMIT },
    signal,
  );
  return { items: page.items, hasMore: page.hasNext };
}
