"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useOptionalOfficeAccess } from "@/shared/session/office-access-context";
import {
  readConfirmedSessionPrincipal,
  readRememberedSessionPrincipal,
  subscribeConfirmedSessionPrincipal,
  subscribeTabPrincipalEpoch,
} from "@/shared/session/session-principal";

export type ListReturnValues = Record<string, string | number | boolean>;

/** 주소에는 뜻이 없는 번호만 남기고 검색어는 이 탭의 메모리에만 둔다. 새로고침하거나 탭을 닫으면 사라진다. */
const MEMORY_PARAM = "v";
const MAX_REMEMBERED = 50;
const MAX_VALUE_LENGTH = 100;
const privateValues = new Map<string, { owner: Owner; values: ListReturnValues }>();

/**
 * 목록 상태를 남긴 계정과 사무소. 주소에는 넣지 않고 방문 기록의 state에만 둔다. 다른 계정이나 다른 사무소로 이 방문
 * 기록에 돌아오면 주소에 남은 조건까지 쓰지 않는다. userId는 이 탭이 계정을 확인하기 전이면 null이다. 화면이 떠 있는
 * 동안 확인되면 그 계정으로 채우고, 확인하기 전에 떠난 기록은 누구 것인지 알 수 없으므로 되살리지 않는다.
 */
type Owner = { userId: number | null; officeId: number | null };
const OWNER_STATE_KEY = "sairoListOwner";

/** 남아 있던 기록을 지금 주체에게 되살려도 되는지. 어느 쪽이든 계정을 모르면 되살리지 않는다. */
function isOwnRecord(record: Owner, current: Owner): boolean {
  return (
    record.userId !== null &&
    record.userId === current.userId &&
    record.officeId === current.officeId
  );
}

/** 떠 있는 화면의 주체가 바뀌었는지. 아직 확인하지 못한 계정은 바뀐 것으로 보지 않고 확인을 기다린다. */
function isOtherOwner(a: Owner, b: Owner): boolean {
  return (
    a.officeId !== b.officeId || (a.userId !== null && b.userId !== null && a.userId !== b.userId)
  );
}

/** 현재 방문 기록에 상태를 남긴 주체. 공유받은 주소나 메뉴·링크로 새로 연 화면에는 표시가 없어 null이다. */
function readEntryOwner(): Owner | null {
  const owner = (window.history.state as Record<string, unknown> | null)?.[OWNER_STATE_KEY];
  if (typeof owner !== "object" || owner === null) return null;
  const { userId, officeId } = owner as Partial<Owner>;
  return {
    userId: typeof userId === "number" ? userId : null,
    officeId: typeof officeId === "number" ? officeId : null,
  };
}

const subscribeMember = (listener: () => void) =>
  subscribeConfirmedSessionPrincipal("member", listener);
const readConfirmedUserId = () => readConfirmedSessionPrincipal("member")?.userId ?? null;
const readRememberedUserId = () => readRememberedSessionPrincipal("member")?.userId ?? null;
const readNoUserId = () => null;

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
  params: URLSearchParams,
  remembered: ListReturnValues,
  defaults: T,
  privateKeys: readonly (keyof T & string)[],
): T {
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
  owner: Owner;
  /** 다른 계정이나 사무소가 남겼거나 누가 남겼는지 확인하지 못한 기록이라 처음 상태로 열었는지. 처음 저장할 때 주소에 남은 값을 모두 지운다. */
  isDiscarded: boolean;
  /** 마지막으로 본 주소의 검색 문자열 */
  seen: string;
  /** 이 화면이 직접 쓴 검색 문자열. 이 밖의 값으로 바뀌면 사용자가 메뉴나 링크로 이동한 것이다. */
  written: readonly string[];
};

type ListReturnOptions<T> = {
  path: string;
  defaults: T;
  privateKeys?: readonly (keyof T & string)[];
};

function createView<T extends ListReturnValues>(
  key: number,
  search: string,
  current: Owner,
  confirmedUserId: number | null,
  { path, defaults, privateKeys = [] }: ListReturnOptions<T>,
): View<T> {
  // 링크로 옮겨 오는 중이면 방문 기록이 아직 이전 화면의 것이므로, 주소가 이 목록의 것일 때만 표시를 읽는다.
  const isCurrentEntry =
    typeof window !== "undefined" &&
    window.location.pathname === path &&
    new URLSearchParams(window.location.search).toString() === search;
  const entryOwner = isCurrentEntry ? readEntryOwner() : null;
  const isDiscarded = entryOwner !== null && !isOwnRecord(entryOwner, current);
  const params = new URLSearchParams(isDiscarded ? "" : search);
  const memoryId = params.get(MEMORY_PARAM);
  const memory = memoryId ? privateValues.get(memoryId) : undefined;
  const isOwnMemory = memory !== undefined && isOwnRecord(memory.owner, current);
  return {
    key,
    restored: restore(params, isOwnMemory ? memory.values : {}, defaults, privateKeys),
    memoryId: memoryId && isOwnMemory ? memoryId : createMemoryId(),
    owner: {
      userId: confirmedUserId ?? (isDiscarded ? null : (entryOwner?.userId ?? null)),
      officeId: current.officeId,
    },
    isDiscarded,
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
 * - 상태를 남긴 계정·사무소가 지금 주체와 다르거나 누구였는지 확인하지 못했으면 검색어·위치·쪽·조건을 모두 처음 상태로 열고 `isDiscarded`를
 *   true로 돌려준다. 화면이 주소에서 따로 읽는 값이 있으면 이때 함께 버린다. 표시가 없는 주소(공유받은 주소, 메뉴와
 *   링크)는 누구 것인지 알 수 없으므로 조건을 그대로 연다. 볼 수 있는 자료인지는 서버가 가린다.
 * - 조건이 바뀔 때마다 effect에서 `save`를 부른다. 주소의 값은 사용자가 고칠 수 있으므로 화면에서 허용 값인지 확인한다.
 *
 * `useSearchParams`를 쓰므로 페이지에서 `<Suspense>`로 감싼다.
 */
export function useListReturnState<T extends ListReturnValues>({
  path,
  defaults,
  privateKeys = [],
}: ListReturnOptions<T>): {
  key: number;
  restored: T;
  isDiscarded: boolean;
  save: (values: T) => void;
} {
  const search = useSearchParams().toString();
  const officeId = useOptionalOfficeAccess()?.context.officeId ?? null;
  const confirmedUserId = useSyncExternalStore(subscribeMember, readConfirmedUserId, readNoUserId);
  const rememberedUserId = useSyncExternalStore(
    subscribeMember,
    readRememberedUserId,
    readNoUserId,
  );
  // 기억한 계정은 이전 상태를 가릴 때만 쓰고, 상태의 주인으로는 이 탭이 확인한 계정만 남긴다.
  const current: Owner = { userId: confirmedUserId ?? rememberedUserId, officeId };
  const [view, setView] = useState(() =>
    createView(0, search, current, confirmedUserId, { path, defaults, privateKeys }),
  );
  if (isOtherOwner(view.owner, current)) {
    // 목록을 연 뒤에 주체가 바뀌었거나 뒤늦게 확인됐다. 이전 주체의 조건으로 더 조회하지 않는다.
    setView({
      key: view.key + 1,
      restored: defaults,
      memoryId: createMemoryId(),
      owner: { userId: confirmedUserId, officeId },
      isDiscarded: true,
      seen: search,
      written: [search],
    });
  } else if (view.owner.userId === null && confirmedUserId !== null) {
    setView({ ...view, owner: { userId: confirmedUserId, officeId } });
  } else if (view.seen !== search) {
    setView(
      view.written.includes(search)
        ? {
            ...view,
            seen: search,
            // 마지막에 쓴 주소까지 반영됐으면 그 전에 쓴 주소는 더 기다리지 않는다.
            written: view.written.at(-1) === search ? [search] : view.written,
          }
        : createView(view.key + 1, search, current, confirmedUserId, {
            path,
            defaults,
            privateKeys,
          }),
    );
  }

  // 화면에 남은 검색어도 함께 비운다.
  useEffect(
    () =>
      subscribeTabPrincipalEpoch("member", () =>
        setView((latest) =>
          createView(latest.key + 1, latest.seen, latest.owner, latest.owner.userId, {
            path,
            defaults,
            privateKeys,
          }),
        ),
      ),
    [path, defaults, privateKeys],
  );

  const { memoryId, isDiscarded } = view;
  const { userId: ownerUserId, officeId: ownerOfficeId } = view.owner;
  const save = useCallback(
    (values: T) => {
      // 이미 다른 화면으로 옮겨 가는 중이면 그 화면의 주소를 건드리지 않는다.
      if (window.location.pathname !== path) return;
      const owner: Owner = { userId: ownerUserId, officeId: ownerOfficeId };
      const before = new URLSearchParams(window.location.search).toString();
      const next = new URLSearchParams(isDiscarded ? "" : before);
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
        privateValues.set(memoryId, { owner, values: hidden });
        next.set(MEMORY_PARAM, memoryId);
        const oldest = privateValues.keys().next().value;
        if (privateValues.size > MAX_REMEMBERED && oldest) privateValues.delete(oldest);
      }
      const query = next.toString();
      if (query === before) {
        const marked = readEntryOwner();
        const isMarked =
          marked !== null && marked.userId === owner.userId && marked.officeId === owner.officeId;
        // 남긴 조건이 없는 주소에는 표시할 것도 없다.
        if (query === "" || isMarked) return;
      } else setView((latest) => ({ ...latest, written: [...latest.written, query] }));
      window.history.replaceState(
        { [OWNER_STATE_KEY]: owner },
        "",
        `${path}${query ? `?${query}` : ""}${window.location.hash}`,
      );
    },
    [path, defaults, privateKeys, memoryId, isDiscarded, ownerUserId, ownerOfficeId],
  );
  return { key: view.key, restored: view.restored, isDiscarded, save };
}
