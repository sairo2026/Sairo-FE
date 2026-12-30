import { z } from "zod";
import { apiFetch, withQuery } from "@/shared/api/client";

const MatchingCustomerSchema = z.object({
  // null이면 담당이 아닌 고객이다. 번호·이름·전화번호만 오고 희망 조건은 오지 않는다.
  conditionId: z.number().nullable(),
  customerId: z.number(),
  customerName: z.string(),
  phone: z.string().nullish(),
  dealType: z.string().nullish(),
  categoryName: z.string().nullish(),
  priceMin: z.number().nullish(),
  priceMax: z.number().nullish(),
  depositMin: z.number().nullish(),
  depositMax: z.number().nullish(),
  rentMin: z.number().nullish(),
  rentMax: z.number().nullish(),
  areaMin: z.number().nullish(),
  areaMax: z.number().nullish(),
  moveInDate: z.string().nullish(),
  regions: z.array(z.string()),
  reasons: z.array(z.object({ criterion: z.string(), result: z.string() })),
  // 추천에서 빼기를 모르는 서버에는 두 칸이 없다.
  excluded: z.boolean().nullish(),
  exclusion: z
    .object({
      reason: z.string().nullish(),
      excludedAt: z.iso.datetime({ offset: true }),
      excludedByName: z.string().nullish(),
    })
    .nullish(),
});
export type MatchingCustomer = z.infer<typeof MatchingCustomerSchema>;

const MatchingCustomerPageSchema = z.object({
  items: z.array(MatchingCustomerSchema),
  hasNext: z.boolean(),
  nextCursor: z.string().nullish(),
  unavailableReason: z.string().nullish(),
});
export type MatchingCustomerPage = z.infer<typeof MatchingCustomerPageSchema>;

/** 이 매물에 맞는 희망 조건을 최근에 등록한 것부터 찾는다. 오래 걸리는 조회라 실패해도 저절로 다시 보내지 않는다. */
export function fetchMatchingCustomers(
  propertyId: number,
  { includeExcluded, cursor }: { includeExcluded: boolean; cursor?: string },
  signal?: AbortSignal,
): Promise<MatchingCustomerPage> {
  return apiFetch(
    withQuery(`/api/properties/${propertyId}/matching-customers`, {
      size: 25,
      cursor,
      includeExcluded: includeExcluded ? true : undefined,
    }),
    { schema: MatchingCustomerPageSchema, cache: "no-store", retry: false, signal },
  );
}
