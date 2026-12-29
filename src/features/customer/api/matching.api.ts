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
      excluded: z.boolean().optional(),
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
  /** 추천에서 뺄 수 있는 서버만 보낸다. 없으면 빼기를 보이지 않는다. */
  excluded?: boolean;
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

/** 희망조건의 후보 매물. 맞는 이유를 주는 서버(withReasons)가 아니면 지금까지의 조회를 쓴다. */
export async function fetchCandidatePage(
  conditionId: number,
  withReasons: boolean,
  cursor: string | undefined,
  signal?: AbortSignal,
): Promise<CandidatePage> {
  if (!withReasons) {
    const { items } = await fetchCandidateProperties(conditionId);
    return { items, hasNext: false, hasReasons: false };
  }
  const page = await apiFetch(
    withQuery(`/api/demand-conditions/${conditionId}/matching-properties`, { size: 25, cursor }),
    { schema: MatchingPropertyPageSchema, signal },
  );
  return { ...page, hasReasons: true };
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
  page: z.number(),
  hasNext: z.boolean(),
});
export type ExcludedPage = z.infer<typeof ExcludedPageSchema>;
export type ExcludedCandidate = ExcludedPage["items"][number];

function exclusionPath(conditionId: number, propertyId: number): string {
  return `/api/demand-conditions/${conditionId}/excluded-properties/${propertyId}`;
}

/** 추천에서 뺀 기록을 최근에 뺀 것부터 받는다. 빼기가 없는 서버면 null이다. */
export async function fetchExcludedPage(
  conditionId: number,
  page: number,
  signal?: AbortSignal,
): Promise<ExcludedPage | null> {
  try {
    return await apiFetch(
      withQuery(`/api/demand-conditions/${conditionId}/excluded-properties`, { page, size: 25 }),
      { schema: ExcludedPageSchema, signal },
    );
  } catch (error) {
    if (isMissingRoute(error)) return null;
    throw error;
  }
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
