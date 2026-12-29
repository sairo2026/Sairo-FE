import { z } from "zod";
import { ApiError, apiFetch, withQuery } from "@/shared/api/client";
import { fetchCandidateProperties } from "./customer.api";

const MatchReasonSchema = z.object({ criterion: z.string(), result: z.string() });
export type MatchReason = z.infer<typeof MatchReasonSchema>;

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

/** 경로가 없는 이전 서버의 응답인지. */
function isMissingRoute(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 405);
}

/**
 * 희망조건의 후보 매물. 맞는 이유를 함께 주는 조회를 먼저 부르고, 그 경로가 없는 서버에서는 지금까지의 조회를 쓴다.
 * 희망조건 자체가 없어 404인 경우에도 기존 조회가 같은 404로 답하므로 오류가 가려지지 않는다.
 */
export async function fetchCandidatePage(
  conditionId: number,
  cursor: string | undefined,
  signal?: AbortSignal,
): Promise<CandidatePage> {
  try {
    const page = await apiFetch(
      withQuery(`/api/demand-conditions/${conditionId}/matching-properties`, { size: 25, cursor }),
      { schema: MatchingPropertyPageSchema, signal },
    );
    return { ...page, hasReasons: true };
  } catch (error) {
    if (cursor !== undefined || !isMissingRoute(error)) throw error;
    const { items } = await fetchCandidateProperties(conditionId);
    return { items, hasNext: false, hasReasons: false };
  }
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

/** 매물명·주소로 매물과 지금 연결된 소유자·점유자를 찾는다. 이 검색이 없는 서버면 null이다. */
export async function searchPropertyPeople(
  query: string,
  signal?: AbortSignal,
): Promise<PropertySearchResult | null> {
  try {
    return await apiFetch("/api/field-search", {
      method: "POST",
      body: { query },
      cache: "no-store",
      retry: false,
      schema: FieldSearchSchema,
      signal,
    });
  } catch (error) {
    if (isMissingRoute(error)) return null;
    throw error;
  }
}
