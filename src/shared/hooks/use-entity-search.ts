"use client";

import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/shared/api/api-error";
import { useCountdown } from "@/shared/components/feedback/wait-button";

/** 입력을 멈추고 이 시간이 지나야 서버에 묻는다. */
export const ENTITY_SEARCH_DEBOUNCE_MS = 300;
/** 이보다 짧은 검색어는 서버에 묻지 않는다(한 글자는 결과가 너무 넓다). */
export const ENTITY_SEARCH_MIN_LENGTH = 2;

/** 끝에 남은 낱자음·낱모음은 아직 쓰는 중인 글자다. 그대로 보내면 아무것도 찾지 못해 앞의 완성된 말로 찾는다. */
export function completeTerm(value: string): string {
  return value.replace(/[ㄱ-ㅎㅏ-ㅣ]+\s*$/u, "").trim();
}

/** 검색을 눌렀을 때 찾을 말. 입력 중 검색과 같은 말로 찾되, 낱자만 있으면 적은 그대로 찾는다. */
export function submittedTerm(value: string): string {
  return completeTerm(value) || value;
}
/**
 * 한 번에 조회하는 출처별 후보 수.
 * 서버가 받는 크기는 25, 50, 100뿐이라 그중 가장 작은 값을 쓴다(그 밖의 값은 400).
 */
export const ENTITY_SEARCH_LIMIT = 25;

export type EntitySearchPage<T> = {
  items: readonly T[];
  /** 서버에 후보가 더 있다. 이름 끝의 몇 글자를 더 입력하면 줄어든다. */
  hasMore: boolean;
  /** 여러 곳을 합쳐 찾을 때 일부만 찾았다는 안내(예: 한 곳의 오류). 결과는 보이되 완전하지 않음을 알린다. */
  notice?: string;
};

export type EntitySearchStatus =
  /** 검색어가 비어 있거나 검색을 쓸 수 없다. */
  | "idle"
  /** 글자가 모자라 아직 묻지 않는다. */
  | "short"
  /** 입력이 멈추기를 기다리는 중. 이전 입력의 후보는 보이지 않는다. */
  | "waiting"
  | "loading"
  | "success"
  | "error"
  /** 서버가 요청이 많다고 알렸다. 알려 준 시간 동안은 새로 묻지 않는다. */
  | "rate-limited";

export type EntitySearch<T> = {
  status: EntitySearchStatus;
  /** 지금 입력에 대해 방금 성공적으로 받은 후보. 그 밖의 상태에서는 비어 있다. */
  items: readonly T[];
  hasMore: boolean;
  /** 후보는 받았지만 일부를 찾지 못했다는 안내. 없으면 undefined. */
  notice: string | undefined;
  error: unknown;
  /** 429 응답에서 남은 대기 초. 0이면 대기가 없다. */
  waitSeconds: number;
  rateLimitError: ApiError | null;
  retry: () => void;
  pageIndex: number;
  movePage: (direction: -1 | 1) => void;
};

type Settled<T> = { key: string; page: EntitySearchPage<T> } | { key: string; error: unknown };

/**
 * 입력 중 검색의 공용 상태 기계. 입력이 멈춘 뒤 두 글자 이상일 때만 `search`를 부르고, 입력이 바뀌면 이전 요청을
 * 취소하며, 지금 입력에 대한 응답만 결과로 쓴다. 결과는 이 훅의 상태에만 두므로 화면을 닫거나 검색어를 지우면
 * 이름·연락처가 메모리에 남지 않는다(쿼리 캐시를 쓰지 않는다). 429를 받으면 알려 준 시간 동안은 새로 묻지 않는다.
 */
export function useEntitySearch<T>({
  query,
  search,
  enabled = true,
  paused = false,
}: {
  query: string;
  search: (keyword: string, signal: AbortSignal, page: number) => Promise<EntitySearchPage<T>>;
  enabled?: boolean;
  /** IME 입력 중에도 완성된 한글 음절은 입력이 멈추면 조회한다. */
  paused?: boolean;
}): EntitySearch<T> {
  const term = completeTerm(query);
  // 입력이 바뀔 때마다 번호를 올리고, 그 번호가 300ms 동안 그대로여야 "멈췄다"고 본다. 값만 비교하면
  // 국민 -> 국민대 -> 국민으로 빠르게 되돌릴 때 값이 같아 보여 기다림 없이 바로 묻게 된다.
  const [typed, setTyped] = useState({ term, version: 0 });
  if (typed.term !== term) setTyped({ term, version: typed.version + 1 });
  const [settledInput, setSettledInput] = useState(typed);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettledInput((current) => (current.version === typed.version ? current : typed));
    }, ENTITY_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const settledTerm = settledInput.term;
  const [cursor, setCursor] = useState({ version: typed.version, pageIndex: 0 });
  if (cursor.version !== typed.version || (!enabled && cursor.pageIndex !== 0)) {
    setCursor({ version: typed.version, pageIndex: 0 });
  }
  const { pageIndex } = cursor;
  const [epoch, setEpoch] = useState(0);
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  const [rateLimit, setRateLimit] = useState<ApiError | null>(null);
  const waitSeconds = useCountdown(rateLimit?.retryAfterSeconds ?? 0, rateLimit ?? undefined);
  const latestSearch = useRef(search);
  const resolvedKey = useRef<string | null>(null);

  useEffect(() => {
    latestSearch.current = search;
  });

  const isQueryable = enabled && term.length >= ENTITY_SEARCH_MIN_LENGTH;
  // 검색을 쓸 수 없게 되면(검색어를 지우거나 한 글자로 줄임) 받아 둔 후보를 버리고 새 세대로 시작한다.
  if (!isQueryable && settled !== null) {
    setSettled(null);
    setEpoch((current) => current + 1);
  }

  // Korean IMEs can retain the last syllable until focus leaves the field.
  // Keep the debounce keyed by input, so compositionend cannot issue a duplicate.
  const composingPartial = paused && !/[가-힣]$/u.test(term);
  const isWaiting = composingPartial || settledInput.version !== typed.version;
  const isBlocked = rateLimit !== null && waitSeconds > 0;
  const key = `${epoch}:${typed.version}:${pageIndex}:${settledTerm}`;
  const canFetch = isQueryable && !isWaiting && !isBlocked;

  useEffect(() => {
    if (!canFetch || resolvedKey.current === key) return;
    const controller = new AbortController();
    latestSearch.current(settledTerm, controller.signal, pageIndex).then(
      (page) => {
        if (controller.signal.aborted) return;
        resolvedKey.current = key;
        setRateLimit(null);
        setSettled({ key, page });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        resolvedKey.current = key;
        if (error instanceof ApiError && error.status === 429) setRateLimit(error);
        setSettled({ key, error });
      },
    );
    return () => controller.abort();
  }, [canFetch, key, settledTerm, pageIndex]);

  function retry() {
    resolvedKey.current = null;
    setEpoch((current) => current + 1);
  }

  const current = settled !== null && settled.key === key && !isWaiting ? settled : null;
  const failure = current !== null && "error" in current ? current.error : undefined;
  const isRateLimited = failure instanceof ApiError && failure.status === 429;
  let status: EntitySearchStatus;
  if (!enabled || term === "") status = "idle";
  else if (term.length < ENTITY_SEARCH_MIN_LENGTH) status = "short";
  else if (isWaiting) status = "waiting";
  else if (current !== null && "error" in current)
    status = isRateLimited ? "rate-limited" : "error";
  else if (current !== null) status = "success";
  else if (isBlocked) status = "rate-limited";
  else status = "loading";

  const page = current !== null && "page" in current ? current.page : null;
  return {
    status,
    items: page?.items ?? [],
    hasMore: page?.hasMore ?? false,
    notice: page?.notice,
    error: failure ?? (status === "rate-limited" ? rateLimit : undefined),
    waitSeconds,
    rateLimitError: status === "rate-limited" ? rateLimit : null,
    retry,
    pageIndex,
    movePage(direction) {
      if (status !== "success" || (direction === 1 ? !page?.hasMore : pageIndex === 0)) return;
      setCursor({ version: typed.version, pageIndex: pageIndex + direction });
    },
  };
}
