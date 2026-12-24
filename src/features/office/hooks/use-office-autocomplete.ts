"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { OfficeSearchItem } from "@/lib/api/contracts/office.schema";
import { ApiError } from "@/shared/api/client";
import { useCountdown } from "@/shared/components/feedback/wait-button";
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value";
import { searchOffices, suggestOffices } from "../api/office.api";
import { formatBusinessNumber } from "../model/validation";

/** 입력을 멈추고 이 시간이 지나야 서버에 묻는다. */
export const AUTOCOMPLETE_DEBOUNCE_MS = 280;
export const AUTOCOMPLETE_MIN_LENGTH = 2;
const SUGGEST_LIMIT = 10;

export type OfficeQueryKind =
  /** 아직 글자가 모자라 묻지 않는다. */
  | { kind: "short" }
  /** 숫자만 있는데 사업자등록번호(10자리)도 개설등록번호(하이픈 포함)도 아니다. 서버 자동완성은 숫자만 받지 않는다. */
  | { kind: "numeric-incomplete" }
  | { kind: "business"; value: string }
  | { kind: "license"; value: string }
  | { kind: "name"; value: string };

/** 입력 글자로 어떤 검색을 할지 정한다. 번호는 정확히 일치하는 한 건을, 이름은 자동완성 후보를 찾는다. */
export function classifyOfficeQuery(raw: string): OfficeQueryKind {
  const text = raw.trim();
  if (text.length < AUTOCOMPLETE_MIN_LENGTH) return { kind: "short" };
  if (/^[\d\s-]+$/.test(text)) {
    const digits = text.replace(/\D/g, "");
    if (digits.length === 10) return { kind: "business", value: formatBusinessNumber(digits) };
    if (text.includes("-") && digits.length >= 8) return { kind: "license", value: text };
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

type AutocompleteData = { items: OfficeSearchItem[]; needsRegion: boolean };

async function loadCandidates(
  query: OfficeQueryKind,
  region: string,
  signal: AbortSignal,
): Promise<AutocompleteData> {
  if (query.kind === "business") {
    const result = await searchOffices(
      { businessRegistrationNumber: query.value, page: 0, size: SUGGEST_LIMIT },
      signal,
    );
    return { items: result.items, needsRegion: false };
  }
  if (query.kind === "license") {
    const result = await searchOffices(
      { licenseNumber: query.value, page: 0, size: SUGGEST_LIMIT },
      signal,
    );
    return { items: result.items, needsRegion: false };
  }
  if (query.kind !== "name") return { items: [], needsRegion: false };
  if (suggestSupport !== "no") {
    try {
      const items = await suggestOffices({ q: query.value, ...(region ? { region } : {}) }, signal);
      suggestSupport = "yes";
      return { items, needsRegion: false };
    } catch (caught) {
      if (!(caught instanceof ApiError) || (caught.status !== 404 && caught.status !== 405)) {
        throw caught;
      }
      suggestSupport = "no";
    }
  }
  if (region === "") return { items: [], needsRegion: true };
  const result = await searchOffices(
    { name: query.value, region, page: 0, size: SUGGEST_LIMIT },
    signal,
  );
  return { items: result.items, needsRegion: false };
}

export type OfficeAutocomplete = {
  query: OfficeQueryKind;
  /** 입력이 멈추기를 기다리는 중이거나 서버 응답을 기다리는 중. */
  isLoading: boolean;
  items: OfficeSearchItem[];
  /** 이전 서버라서 지역도 함께 입력해야 후보를 찾을 수 있다. */
  needsRegion: boolean;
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
  const regionValue = region.trim();
  const [rateLimit, setRateLimit] = useState<ApiError | null>(null);
  const waitSeconds = useCountdown(rateLimit?.retryAfterSeconds ?? 0, rateLimit ?? undefined);

  const isQueryable =
    query.kind === "business" || query.kind === "license" || query.kind === "name";
  const result = useQuery({
    queryKey: ["office", "autocomplete", query, regionValue],
    enabled: isQueryable && waitSeconds === 0,
    retry: false,
    staleTime: 30_000,
    queryFn: ({ signal }) => loadCandidates(query, regionValue, signal),
  });

  const error = result.error;
  useEffect(() => {
    if (!(error instanceof ApiError) || error.status !== 429) return;
    // 렌더 중 상태를 바꾸지 않도록 한 틱 뒤에 반영한다.
    const timer = setTimeout(() => setRateLimit(error), 0);
    return () => clearTimeout(timer);
  }, [error]);

  const isDebouncing = trimmed !== debounced;
  return {
    query,
    isLoading: isDebouncing || (isQueryable && result.isFetching),
    items: result.data?.items ?? [],
    needsRegion: result.data?.needsRegion ?? false,
    error,
    waitSeconds,
    rateLimitError: error instanceof ApiError && error.status === 429 ? error : null,
    retry: () => void result.refetch(),
  };
}
