"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { OfficeSearchItem } from "@/lib/api/contracts/office.schema";
import { ApiError } from "@/shared/api/client";
import { noteErrorObservedAt } from "@/shared/api/error-kind";
import { useCountdown } from "@/shared/components/feedback/wait-button";
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value";
import { searchOffices, suggestOffices } from "../api/office.api";
import { formatBusinessNumber } from "../model/validation";

/** 입력을 멈추고 이 시간이 지나야 서버에 묻는다. */
export const AUTOCOMPLETE_DEBOUNCE_MS = 280;
export const AUTOCOMPLETE_MIN_LENGTH = 2;
/** /search 요청 크기. 이전 서버는 25·50·100만 받고 새 서버도 25를 받는다(새 서버 응답은 10건 고정). */
const SEARCH_REQUEST_SIZE = 25;
/** 후보로 보이는 최대 건수. */
const CANDIDATE_LIMIT = 10;

/** 이름 자동완성이 받는 최대 글자 수(공백 정리 후). 서버가 이보다 길면 400으로 거절한다. */
const NAME_QUERY_MAX_LENGTH = 50;
/** 자동완성 조회는 자동으로 다시 보내지 않는다(한도 보호). 오류는 화면의 다시 시도 단추로 받는다. */
const NO_RETRY = { retry: false } as const;
const BUSINESS_DIGITS_SHAPE = /^\d{10}$/;
const BUSINESS_NUMBER_SHAPE = /^\d{3}-\d{2}-\d{5}$/;
const LICENSE_NUMBER_SHAPE = /^\d{5}-\d{4}-\d{5}$/;

export type OfficeQueryKind =
  /** 아직 글자가 모자라 묻지 않는다. */
  | { kind: "short" }
  /** 한 글자 이름. 자동완성(/suggest)은 두 글자부터 받지만, 지역이 있으면 기존 검색(/search)이 한 글자도 받는다. */
  | { kind: "single-char"; value: string }
  /** 숫자만 있는데 사업자등록번호(10자리)도 개설등록번호(하이픈 포함)도 아니다. 서버 자동완성은 숫자만 받지 않는다. */
  | { kind: "numeric-incomplete" }
  | { kind: "business"; value: string }
  | { kind: "license"; value: string }
  | { kind: "name"; value: string };

/** 서버(OfficeSearchFormats.normalizeKeyword)와 같이 제어·서식·구분 문자와 공백의 연속을 공백 하나로 바꾸고 양끝을 뗀다. */
export function normalizeKeyword(raw: string): string {
  return raw.replace(/[\p{Cc}\p{Cf}\p{Z}\s]+/gu, " ").trim();
}

export function keywordLength(normalized: string): number {
  return [...normalized].length;
}

/** 입력 글자로 어떤 검색을 할지 정한다. 번호는 정확히 일치하는 한 건을, 이름은 자동완성 후보를 찾는다. */
export function classifyOfficeQuery(raw: string): OfficeQueryKind {
  const text = normalizeKeyword(raw);
  const length = keywordLength(text);
  if (length === 0) return { kind: "short" };
  if (length < AUTOCOMPLETE_MIN_LENGTH) {
    return /^[0-9\- ]+$/.test(text) ? { kind: "short" } : { kind: "single-char", value: text };
  }
  if (/^[0-9\- ]+$/.test(text)) {
    const digits = text.replace(/\D/g, "");
    // 번호 검색은 서버가 10분에 10번만 받는다. 번호를 치는 중간 값이 한도를 쓰지 않도록 입력한 그대로가 번호의 완성된 모양일 때만 묻는다.
    // 사업자등록번호는 하이픈 없는 10자리나 000-00-00000 모양이고, 개설등록번호는 00000-0000-00000 모양이다(중간 공백은 허용하지 않는다).
    // 하이픈이 다른 자리에 있는 10자리(개설등록번호를 치는 중간)는 사업자등록번호로 보지 않는다.
    if (BUSINESS_DIGITS_SHAPE.test(text) || BUSINESS_NUMBER_SHAPE.test(text)) {
      return { kind: "business", value: formatBusinessNumber(digits) };
    }
    if (LICENSE_NUMBER_SHAPE.test(text)) return { kind: "license", value: text };
    return { kind: "numeric-incomplete" };
  }
  return { kind: "name", value: text };
}

/**
 * 서버가 자동완성(/suggest)을 지원하는지. 지원하지 않는 이전 서버(404·405)를 한 번 알아내면 그 뒤에는 묻지 않고
 * 이름과 지역을 모두 받는 기존 검색으로 대신한다.
 */
let suggestSupport: "unknown" | "yes" | "no" = "unknown";

export function resetSuggestSupportForTest() {
  suggestSupport = "unknown";
}

type AutocompleteData = {
  items: OfficeSearchItem[];
  needsRegion: boolean;
  /** 이전 서버는 개설등록번호 정확 검색을 모른다. */
  licenseUnsupported: boolean;
  /** 이름이 자동완성(/suggest)이 받는 길이를 넘어 묻지 않았다(서버가 400으로 거절한다). */
  lengthUnsupported: boolean;
};

const EMPTY: AutocompleteData = {
  items: [],
  needsRegion: false,
  licenseUnsupported: false,
  lengthUnsupported: false,
};

async function loadCandidates(
  query: OfficeQueryKind,
  region: string,
  signal: AbortSignal,
): Promise<AutocompleteData> {
  if (query.kind === "business") {
    const result = await searchOffices(
      { businessRegistrationNumber: query.value, page: 0, size: SEARCH_REQUEST_SIZE },
      signal,
      NO_RETRY,
    );
    return { ...EMPTY, items: result.items.slice(0, CANDIDATE_LIMIT) };
  }
  if (query.kind === "license") {
    if (suggestSupport === "no") return { ...EMPTY, licenseUnsupported: true };
    try {
      const result = await searchOffices(
        { licenseNumber: query.value, page: 0, size: SEARCH_REQUEST_SIZE },
        signal,
        NO_RETRY,
      );
      return { ...EMPTY, items: result.items.slice(0, CANDIDATE_LIMIT) };
    } catch (caught) {
      // 개설등록번호 조건을 모르는 이전 서버는 조건이 없다며 400으로 거절한다.
      if (caught instanceof ApiError && caught.status === 400 && suggestSupport !== "yes") {
        return { ...EMPTY, licenseUnsupported: true };
      }
      throw caught;
    }
  }
  if (query.kind === "single-char") {
    // 한 글자는 지역이 있을 때만 기존 검색으로 찾는다(지역이 없으면 서버가 2자 미만이라며 거절한다).
    if (region === "") return EMPTY;
    const result = await searchOffices(
      { name: query.value, region, page: 0, size: SEARCH_REQUEST_SIZE },
      signal,
      NO_RETRY,
    );
    return { ...EMPTY, items: result.items.slice(0, CANDIDATE_LIMIT) };
  }
  if (query.kind !== "name") return EMPTY;
  if (suggestSupport !== "no") {
    // 후보를 고르면 입력칸에 긴 정식 상호가 채워진다. 자동완성이 받는 길이를 넘으면 서버가 400으로 거절하므로 묻지 않는다.
    if (keywordLength(query.value) > NAME_QUERY_MAX_LENGTH)
      return { ...EMPTY, lengthUnsupported: true };
    try {
      const items = await suggestOffices({ q: query.value, ...(region ? { region } : {}) }, signal);
      suggestSupport = "yes";
      return { ...EMPTY, items: items.slice(0, CANDIDATE_LIMIT) };
    } catch (caught) {
      if (!(caught instanceof ApiError) || (caught.status !== 404 && caught.status !== 405)) {
        throw caught;
      }
      suggestSupport = "no";
    }
  }
  if (region === "") return { ...EMPTY, needsRegion: true };
  const result = await searchOffices(
    { name: query.value, region, page: 0, size: SEARCH_REQUEST_SIZE },
    signal,
    NO_RETRY,
  );
  return { ...EMPTY, items: result.items.slice(0, CANDIDATE_LIMIT) };
}

export type OfficeAutocomplete = {
  query: OfficeQueryKind;
  /** 입력이 멈추기를 기다리는 중이거나 서버 응답을 기다리는 중. */
  isLoading: boolean;
  items: OfficeSearchItem[];
  /** 이전 서버라서 지역도 함께 입력해야 후보를 찾을 수 있다. */
  needsRegion: boolean;
  licenseUnsupported: boolean;
  lengthUnsupported: boolean;
  error: unknown;
  /** 서버가 요청이 많다고 알려 준 뒤 남은 대기 초. 0이면 대기가 없다. */
  waitSeconds: number;
  rateLimitError: ApiError | null;
  retry: () => void;
};

/**
 * 사무소 이름·번호 입력에 맞는 후보를 찾는다. 입력이 멈춘 뒤에만 묻고, 입력이 바뀌면 이전 요청을 취소하며,
 * 현재 입력에 대한 응답만 결과로 쓴다. 429를 받으면 알려 준 시간 동안은 새로 묻지 않는다.
 */
export function useOfficeAutocomplete(rawQuery: string, region: string): OfficeAutocomplete {
  const trimmed = rawQuery.trim();
  const debounced = useDebouncedValue(trimmed, AUTOCOMPLETE_DEBOUNCE_MS);
  const query = classifyOfficeQuery(debounced);
  // 지역도 서버와 같은 기준으로 비었는지 판단한다(보이지 않는 제어 문자만 있으면 서버는 지역이 없다고 본다).
  const regionTrimmed = normalizeKeyword(region);
  const regionValue = useDebouncedValue(regionTrimmed, AUTOCOMPLETE_DEBOUNCE_MS);
  // 번호 검색은 지역을 쓰지 않는다. 번호를 넣은 뒤 지역만 고쳐도 같은 번호로 다시 묻지 않도록 조회 키에서도 뺀다(번호 검색 한도 보호).
  const isNumber = query.kind === "business" || query.kind === "license";
  const queryRegion = isNumber ? "" : regionValue;
  const isQueryable =
    isNumber || query.kind === "name" || (query.kind === "single-char" && queryRegion !== "");
  const queryKey = ["office", "autocomplete", query, queryRegion] as const;

  // 진행 중인 대기와 그 종료 시각. 새 한도 응답이 와도 더 긴 대기를 짧게 만들지 않는다.
  const [rateLimitState, setRateLimit] = useState<{ error: ApiError; endsAt: number } | null>(null);
  // 지금 검색어의 캐시에 남은 429도 대기로 본다(창을 닫았다 다시 열어 같은 검색어로 돌아와도, 효과가 대기를 복원하기 전에
  // 묻지 않도록 조회 켜짐 조건보다 먼저 읽는다). 오류를 받은 시각을 대기의 기준 시각으로 삼아 비교·잠금·버튼이 같은 시계를 쓴다.
  const queryClient = useQueryClient();
  const cached = queryClient.getQueryState<AutocompleteData>(queryKey);
  let cachedLimit: { error: ApiError; endsAt: number } | null = null;
  if (cached?.error instanceof ApiError && cached.error.status === 429) {
    noteErrorObservedAt(cached.error, cached.errorUpdatedAt);
    cachedLimit = {
      error: cached.error,
      endsAt: cached.errorUpdatedAt + (cached.error.retryAfterSeconds ?? 0) * 1000,
    };
  }
  const limit =
    cachedLimit !== null && cachedLimit.endsAt > (rateLimitState?.endsAt ?? 0)
      ? cachedLimit
      : rateLimitState;
  const rateLimit = limit?.error ?? null;
  const waitSeconds = useCountdown(rateLimit?.retryAfterSeconds ?? 0, rateLimit ?? undefined);

  const result = useQuery<AutocompleteData>({
    queryKey,
    // 이름과 지역은 각각 디바운스되므로, 둘이 모두 안정된 뒤에만 묻는다(먼저 안정된 쪽과 이전 값으로 한 번 더 묻지 않도록).
    enabled:
      isQueryable &&
      waitSeconds === 0 &&
      trimmed === debounced &&
      (isNumber || regionTrimmed === regionValue),
    retry: false,
    // 길이 때문에 묻지 않은 결과는 보관하지 않는다. 그 뒤 이전 서버로 확인되면 같은 입력을 기존 검색으로 다시 찾아야 한다.
    staleTime: (entry) => (entry.state.data?.lengthUnsupported ? 0 : 30_000),
    queryFn: ({ signal }) => loadCandidates(query, queryRegion, signal),
  });

  const error = result.error;
  const errorUpdatedAt = result.errorUpdatedAt;
  useEffect(() => {
    if (!(error instanceof ApiError) || error.status !== 429) return;
    // 이미 끝난 응답은 대기로 삼지 않고, 예전 검색어로 돌아오며 다시 보이는 캐시된 429가 진행 중인 더 긴 대기를 덮어써
    // 대기를 일찍 풀지 않게 종료 시각이 더 늦은 대기만 받아들인다.
    noteErrorObservedAt(error, errorUpdatedAt);
    const endsAt = errorUpdatedAt + (error.retryAfterSeconds ?? 0) * 1000;
    if (endsAt <= new Date().getTime()) return;
    // 렌더 중 상태를 바꾸지 않도록 한 틱 뒤에 반영한다.
    const timer = setTimeout(
      () =>
        setRateLimit((previous) =>
          previous !== null && previous.error !== error && previous.endsAt >= endsAt
            ? previous
            : { error, endsAt },
        ),
      0,
    );
    return () => clearTimeout(timer);
  }, [error, errorUpdatedAt]);

  // 입력이나 지역이 바뀐 뒤 조회가 시작되기 전까지는 이전 입력의 후보를 보이지도 고르지도 못하게 한다.
  const isDebouncing = trimmed !== debounced || (!isNumber && regionTrimmed !== regionValue);
  return {
    query,
    isLoading: isDebouncing || (isQueryable && result.isFetching),
    items: isDebouncing ? [] : (result.data?.items ?? []),
    needsRegion: !isDebouncing && (result.data?.needsRegion ?? false),
    licenseUnsupported: !isDebouncing && (result.data?.licenseUnsupported ?? false),
    lengthUnsupported: !isDebouncing && (result.data?.lengthUnsupported ?? false),
    error,
    waitSeconds,
    // 대기 중에는 검색어를 바꿔도 받아 둔 429를 그대로 보인다(현재 입력의 오류가 아니어도 대기는 계속된다).
    rateLimitError:
      waitSeconds > 0
        ? rateLimit
        : error instanceof ApiError && error.status === 429
          ? error
          : null,
    // 다시 시도도 대기와 입력 안정 조건을 지킨다(캐시된 다른 입력의 오류로 대기를 건너뛰지 않는다).
    retry: () => {
      if (waitSeconds > 0 || isDebouncing || !isQueryable) return;
      void result.refetch();
    },
  };
}
