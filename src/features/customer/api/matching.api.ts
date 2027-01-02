import { z } from "zod";
import { ApiError, apiFetch, withQuery } from "@/shared/api/client";
import { fetchCandidateProperties } from "./customer.api";

const MatchReasonSchema = z.object({ criterion: z.string(), result: z.string() });
export type MatchReason = z.infer<typeof MatchReasonSchema>;

const ExclusionSchema = z.object({
  reason: z.string().nullish(),
  excludedAt: z.iso.datetime({ offset: true }),
  excludedByName: z.string().nullish(),
});

const MatchingPropertyPageSchema = z.object({
  items: z.array(
    z.object({
      propertyId: z.number(),
      name: z.string(),
      dealType: z.string(),
      reasons: z.array(MatchReasonSchema),
    }),
  ),
  hasNext: z.boolean(),
  nextCursor: z.string().nullish(),
});

export type Candidate = {
  propertyId: number;
  name: string;
  dealType: string;
  /** 맞는 이유를 알려 주지 않는 서버의 후보에는 없다. */
  reasons?: MatchReason[];
};
export type CandidatePage = {
  items: Candidate[];
  hasNext: boolean;
  nextCursor?: string | null;
  hasReasons: boolean;
};

/** 희망조건의 후보 매물. 맞는 이유를 받을 수 없으면 지금까지의 조회를 쓴다. */
export async function fetchCandidatePage(
  conditionId: number,
  withReasons: boolean,
  cursor: string | undefined,
  signal?: AbortSignal,
): Promise<CandidatePage> {
  async function plain(): Promise<CandidatePage> {
    const { items } = await fetchCandidateProperties(conditionId);
    return { items, hasNext: false, hasReasons: false };
  }
  if (!withReasons) return plain();
  try {
    const page = await apiFetch(
      withQuery(`/api/demand-conditions/${conditionId}/matching-properties`, { size: 25, cursor }),
      { schema: MatchingPropertyPageSchema, signal },
    );
    return { ...page, hasReasons: true };
  } catch (error) {
    // 맞는 이유는 대표와 고객 담당자에게만 준다. 다른 직원에게는 404이므로 지금까지의 후보를 보인다.
    // 고객이나 조건이 정말 없으면 이 조회도 404로 끝난다.
    if (cursor === undefined && error instanceof ApiError && error.status === 404) return plain();
    throw error;
  }
}

const ExcludedPageSchema = z.object({
  items: z.array(
    ExclusionSchema.extend({
      propertyId: z.number(),
      propertyName: z.string(),
      // null이면 지금 추천에서 빠져 있다.
      restoredAt: z.iso.datetime({ offset: true }).nullish(),
      restoredByName: z.string().nullish(),
    }),
  ),
  hasNext: z.boolean(),
  nextCursor: z.string().nullable(),
});
export type ExcludedPage = z.infer<typeof ExcludedPageSchema>;
export type ExcludedCandidate = ExcludedPage["items"][number];

function exclusionPath(conditionId: number, propertyId: number): string {
  return `/api/demand-conditions/${conditionId}/excluded-properties/${propertyId}`;
}

/** 추천에서 뺀 기록을 최근에 뺀 것부터 받는다. cursor는 앞 응답의 nextCursor를 그대로 넣고 첫 쪽에는 넣지 않는다. */
export function fetchExcludedPage(
  conditionId: number,
  cursor: string | undefined,
  signal?: AbortSignal,
): Promise<ExcludedPage> {
  return apiFetch(
    withQuery(`/api/demand-conditions/${conditionId}/excluded-properties`, { size: 25, cursor }),
    { schema: ExcludedPageSchema, signal },
  );
}

const ExcludeResultSchema = z.object({ excluded: z.boolean() });

/** 이미 뺀 매물이면 서버가 처음 기록을 그대로 돌려준다. */
export function excludeCandidate(
  conditionId: number,
  propertyId: number,
  reason: string | null,
  signal?: AbortSignal,
) {
  return apiFetch(exclusionPath(conditionId, propertyId), {
    method: "PUT",
    body: { reason },
    retry: false,
    signal,
    schema: ExcludeResultSchema,
  });
}

export function restoreCandidate(conditionId: number, propertyId: number, signal?: AbortSignal) {
  return apiFetch(exclusionPath(conditionId, propertyId), {
    method: "DELETE",
    retry: false,
    signal,
    schema: ExcludeResultSchema,
  });
}

const FieldSearchSchema = z.object({
  properties: z.array(
    z.object({
      propertyId: z.number(),
      name: z.string(),
      address: z.string().nullish(),
      addressDetail: z.string().nullish(),
      people: z.array(
        z.object({
          customerId: z.number(),
          name: z.string(),
          phone: z.string().nullish(),
          role: z.string(),
        }),
      ),
    }),
  ),
  moreProperties: z.boolean(),
  incomplete: z.boolean(),
});
export type PropertySearchResult = z.infer<typeof FieldSearchSchema>;

/** 매물명·주소로 매물과 지금 연결된 소유자·점유자를 찾는다. */
export function searchPropertyPeople(
  query: string,
  signal?: AbortSignal,
): Promise<PropertySearchResult> {
  return apiFetch("/api/field-search", {
    method: "POST",
    body: { query },
    cache: "no-store",
    retry: false,
    schema: FieldSearchSchema,
    signal,
  });
}
