"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { subscribeTabPrincipalEpoch } from "@/shared/session/session-principal";

export type ListReturnValues = Record<string, string | number | boolean>;

/** 주소에는 뜻이 없는 번호만 남기고 검색어는 이 탭의 메모리에만 둔다. 새로고침하거나 탭을 닫으면 사라진다. */
const MEMORY_PARAM = "v";
const MAX_REMEMBERED = 50;
const MAX_VALUE_LENGTH = 100;
const privateValues = new Map<string, ListReturnValues>();

// 로그아웃하거나 계정이 바뀌면 이전 계정이 찾던 고객 이름·전화·주소를 남기지 않는다.
subscribeTabPrincipalEpoch("member", () => privateValues.clear());

function readParam(raw: string | null, fallback: string | number | boolean) {
  if (raw === null || raw.length > MAX_VALUE_LENGTH) return fallback;
  if (typeof fallback === "boolean") return raw === "1";
  if (typeof fallback === "number") {
    return /^\d{1,9}$/.test(raw) && Number(raw) > 0 ? Number(raw) : fallback;
  }
  return raw;
}

function restore<T extends ListReturnValues>(
  search: string,
  defaults: T,
  privateKeys: readonly (keyof T & string)[],
): T {
  const params = new URLSearchParams(search);
  const remembered = privateValues.get(params.get(MEMORY_PARAM) ?? "") ?? {};
  return Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => [
      key,
      privateKeys.includes(key)
        ? (remembered[key] ?? fallback)
        : readParam(params.get(key), fallback),
    ]),
  ) as T;
}

function createMemoryId(): string {
  return Math.random().toString(36).slice(2, 10);
}

type View<T> = {
  key: number;
  restored: T;
  memoryId: string;
  /** 마지막으로 본 주소의 검색 문자열 */
  seen: string;
  /** 이 화면이 직접 쓴 검색 문자열. 이 밖의 값으로 바뀌면 사용자가 메뉴나 링크로 이동한 것이다. */
  written: readonly string[];
};

function createView<T extends ListReturnValues>(
  key: number,
  search: string,
  defaults: T,
  privateKeys: readonly (keyof T & string)[],
): View<T> {
  const memoryId = new URLSearchParams(search).get(MEMORY_PARAM);
  return {
    key,
    restored: restore(search, defaults, privateKeys),
    memoryId: memoryId && privateValues.has(memoryId) ? memoryId : createMemoryId(),
    seen: search,
    written: [search],
  };
}

/**
 * 목록의 조건·정렬·쪽을 현재 방문 기록에 남겨, 상세를 보고 뒤로 가면 그대로 되살린다.
 *
 * - `defaults`: 항목별 기본값. 기본값과 다른 항목만 주소에 쓴다. 렌더마다 바뀌지 않는 상수여야 한다.
 * - `privateKeys`: 고객 이름·전화·주소처럼 주소와 방문 기록에 남으면 안 되는 항목. 이 탭의 메모리에만 두고
 *   로그아웃·계정 전환 때 지운다.
 * - 돌려준 `key`를 목록 화면의 React key로 쓰고 `restored`를 처음 값으로 쓴다. 메뉴를 다시 눌러 조건 없는
 *   주소로 오면 key가 바뀌어 처음 상태로 다시 그린다.
 * - 조건이 바뀔 때마다 effect에서 `save`를 부른다. 주소의 값은 사용자가 고칠 수 있으므로 화면에서 허용 값인지 확인한다.
 *
 * `useSearchParams`를 쓰므로 페이지에서 `<Suspense>`로 감싼다.
 */
export function useListReturnState<T extends ListReturnValues>({
  path,
  defaults,
  privateKeys = [],
}: {
  path: string;
  defaults: T;
  privateKeys?: readonly (keyof T & string)[];
}): { key: number; restored: T; save: (values: T) => void } {
  const search = useSearchParams().toString();
  const [view, setView] = useState(() => createView(0, search, defaults, privateKeys));
  if (view.seen !== search) {
    setView(
      view.written.includes(search)
        ? {
            ...view,
            seen: search,
            // 마지막에 쓴 주소까지 반영됐으면 그 전에 쓴 주소는 더 기다리지 않는다.
            written: view.written.at(-1) === search ? [search] : view.written,
          }
        : createView(view.key + 1, search, defaults, privateKeys),
    );
  }

  // 화면에 남은 검색어도 함께 비운다.
  useEffect(
    () =>
      subscribeTabPrincipalEpoch("member", () =>
        setView((current) => createView(current.key + 1, current.seen, defaults, privateKeys)),
      ),
    [defaults, privateKeys],
  );

  const { memoryId } = view;
  const save = useCallback(
    (values: T) => {
      // 이미 다른 화면으로 옮겨 가는 중이면 그 화면의 주소를 건드리지 않는다.
      if (window.location.pathname !== path) return;
      const current = new URLSearchParams(window.location.search);
      const next = new URLSearchParams(current);
      const hidden: ListReturnValues = {};
      next.delete(MEMORY_PARAM);
      for (const [key, value] of Object.entries(values)) {
        const isDefault = value === defaults[key];
        if (privateKeys.includes(key)) {
          if (!isDefault) hidden[key] = value;
          next.delete(key);
        } else if (isDefault) next.delete(key);
        else next.set(key, typeof value === "boolean" ? (value ? "1" : "0") : String(value));
      }
      privateValues.delete(memoryId);
      if (Object.keys(hidden).length > 0) {
        privateValues.set(memoryId, hidden);
        next.set(MEMORY_PARAM, memoryId);
        const oldest = privateValues.keys().next().value;
        if (privateValues.size > MAX_REMEMBERED && oldest) privateValues.delete(oldest);
      }
      const query = next.toString();
      if (query === current.toString()) return;
      setView((latest) => ({ ...latest, written: [...latest.written, query] }));
      window.history.replaceState(
        null,
        "",
        `${path}${query ? `?${query}` : ""}${window.location.hash}`,
      );
    },
    [path, defaults, privateKeys, memoryId],
  );
  return { key: view.key, restored: view.restored, save };
}
