"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/shared/api/client";
import { useOptionalOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { useWorkFeature } from "@/shared/session/work-features";
import { applyLayoutChange, DEFAULT_ITEM_LAYOUT, parseItemLayout } from "./item-layout";
import type { LayoutChange } from "./item-layout";
import {
  clearLocalPreference,
  readLocalPreference,
  writeLocalPreference,
} from "./local-preference";
import {
  fetchViewPreference,
  resetViewPreference,
  saveViewPreference,
} from "./view-preference.api";
import type { ViewPreference } from "./view-preference.api";

const FRESH_MS = 60_000;
const MAX_ATTEMPTS = 3;

/** synced는 다른 기기에도 적용되고, device는 이 기기에만 남는다. changed는 다른 기기의 새 설정을 불러왔을 뿐 바꾸지 않았다. */
export type SaveResult = "synced" | "device" | "changed";

function hasCode(error: unknown, code: string): boolean {
  return error instanceof ApiError && error.code === code;
}

/** 서버 값이 그대로일 때만 이 기기에 남긴 값을 쓴다. 다른 기기가 새로 저장했으면 그 값을 따른다. */
async function loadPreference(viewKey: string, signal?: AbortSignal): Promise<ViewPreference> {
  const epoch = readTabPrincipalEpoch("member");
  const latest = await fetchViewPreference(viewKey, signal);
  // 기다리는 사이 계정이 바뀌었으면 새 계정의 기기 저장소를 읽거나 지우지 않는다.
  if (readTabPrincipalEpoch("member") !== epoch) return latest;
  const local = readLocalPreference(viewKey);
  if (local === null) return latest;
  if (local.version === latest.version) return local;
  clearLocalPreference(viewKey);
  return latest;
}

/** 열이나 메뉴 하나의 개인 설정. 기능이 꺼져 있거나 읽지 못하면 원래 배치를 쓴다. */
export function useItemLayout(viewKey: string) {
  const queryClient = useQueryClient();
  const officeId = useOptionalOfficeAccess()?.context.officeId ?? null;
  const isSupported = useWorkFeature("viewPreferences").status === "on";
  const epoch = readTabPrincipalEpoch("member");
  const queryKey = ["office", "view-preference", officeId, epoch, viewKey];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => loadPreference(viewKey, signal),
    enabled: isSupported,
    staleTime: FRESH_MS,
    refetchOnWindowFocus: true,
    retry: false,
  });

  /** 누른 사람의 설정만 저장한다. 기다리는 사이 계정이나 사무소가 바뀌었으면 다음 요청을 보내지 않는다. */
  function assertSamePrincipal(): void {
    if (readTabPrincipalEpoch("member") !== epoch) throw new Error("view preference owner changed");
  }

  async function readBase(): Promise<ViewPreference> {
    await queryClient.cancelQueries({ queryKey });
    return queryClient.getQueryData<ViewPreference>(queryKey) ?? loadPreference(viewKey);
  }

  function keepOnDevice(value: ViewPreference["value"], version: number): SaveResult {
    const kept = { value: value ?? {}, version };
    // 기다리는 사이 계정이 바뀌었으면 새 계정의 기기 저장소에 쓰지 않는다.
    if (readTabPrincipalEpoch("member") === epoch) writeLocalPreference(viewKey, kept);
    queryClient.setQueryData(queryKey, kept);
    return "device";
  }

  function keepSynced(saved: ViewPreference): SaveResult {
    if (readTabPrincipalEpoch("member") === epoch) clearLocalPreference(viewKey);
    queryClient.setQueryData(queryKey, saved);
    return "synced";
  }

  /** 다른 기기가 먼저 저장했으면 최신 값을 다시 읽고 이번에 바꾼 것만 얹어 다시 저장한다. */
  async function save(change: LayoutChange): Promise<SaveResult> {
    let base = await readBase();
    for (let attempt = 1; ; attempt += 1) {
      assertSamePrincipal();
      const value = { ...base.value, ...applyLayoutChange(parseItemLayout(base.value), change) };
      try {
        return keepSynced(await saveViewPreference(viewKey, value, base.version));
      } catch (error) {
        if (hasCode(error, "OFFICE_WRITE_RESTRICTED")) return keepOnDevice(value, base.version);
        if (!hasCode(error, "VERSION_CONFLICT") || attempt >= MAX_ATTEMPTS) throw error;
        assertSamePrincipal();
        base = await fetchViewPreference(viewKey);
      }
    }
  }

  /** 창을 열 때 본 설정(shownVersion)만 지운다. 그사이 다른 기기가 저장했으면 지우지 않고 그 설정을 보여 준다. */
  async function reset(shownVersion: number | null): Promise<SaveResult> {
    const base = await readBase();
    assertSamePrincipal();
    const { version } = base;
    if (version !== shownVersion) {
      queryClient.setQueryData(queryKey, base);
      return "changed";
    }
    if (version === 0) return keepSynced({ value: null, version: 0 });
    try {
      return keepSynced(await resetViewPreference(viewKey, version));
    } catch (error) {
      if (hasCode(error, "OFFICE_WRITE_RESTRICTED")) return keepOnDevice(null, version);
      if (error instanceof ApiError && error.status === 404) {
        return keepSynced({ value: null, version: 0 });
      }
      if (!hasCode(error, "VERSION_CONFLICT")) throw error;
      assertSamePrincipal();
      queryClient.setQueryData(queryKey, await loadPreference(viewKey));
      return "changed";
    }
  }

  const layout =
    isSupported && query.data ? parseItemLayout(query.data.value) : DEFAULT_ITEM_LAYOUT;
  // 저장한 설정을 읽지 못했으면(조회 중, 실패) 기본 배치와 비교하게 되므로 설정 단추를 내지 않는다.
  return {
    isSupported,
    isReady: isSupported && query.data !== undefined,
    layout,
    version: query.data?.version ?? null,
    save,
    reset,
  };
}
