import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/shared/api/client";
import { opsKeys, opsPath } from "../api/ops-api";
import {
  FileRetentionItemSchema,
  FileRetentionListSchema,
  FileRetentionSummarySchema,
} from "./file-retention-model";
import type { FileRetentionItem } from "./file-retention-model";

const SCOPE = "file-retention";
const BASE = "/api/ops/file-retention";

export function useFileRetentionSummary() {
  return useQuery({
    queryKey: opsKeys.scope(SCOPE, "summary"),
    queryFn: () => apiFetch(`${BASE}/summary`, { schema: FileRetentionSummarySchema }),
  });
}

export function useFileRetentionList(params: {
  page: number;
  size: number;
  targetType: string;
  state: string;
}) {
  return useQuery({
    queryKey: opsKeys.scope(SCOPE, "list", params),
    queryFn: () => apiFetch(opsPath(BASE, params), { schema: FileRetentionListSchema }),
  });
}

/** 서버가 한 번에 돌려주는 최대 건수. */
const LOOKUP_PAGE_SIZE = 100;

/** 하나만 읽는 API가 없어 상태별 목록에서 찾는다. 그 상태의 목록에 없으면 null이다. */
async function findInState(
  item: FileRetentionItem,
  state: "HELD" | "PENDING",
): Promise<FileRetentionItem | null> {
  for (let page = 0; ; page += 1) {
    const path = opsPath(BASE, {
      targetType: item.targetType,
      state,
      page,
      size: LOOKUP_PAGE_SIZE,
    });
    const result = await apiFetch(path, { schema: FileRetentionListSchema });
    const found = result.items.find((candidate) => candidate.id === item.id);
    if (found) return found;
    if (result.items.length === 0 || (page + 1) * result.size >= result.totalElements) return null;
  }
}

/** 지금 보류 중이면 서버의 최신 내용을, 아니면 null을 돌려준다. */
export function fetchHeldItem(item: FileRetentionItem): Promise<FileRetentionItem | null> {
  return findInState(item, "HELD");
}

/** 아직 삭제되지 않은 대상의 최신 내용. 삭제됐으면 null이다. */
export async function fetchCurrentItem(item: FileRetentionItem): Promise<FileRetentionItem | null> {
  return (await findInState(item, "HELD")) ?? findInState(item, "PENDING");
}

/** 창을 열 때 본 값을 그대로 돌려보낸다. 이 값을 아직 주지 않는 서버에는 보내지 않는다. */
function seenVersion(item: FileRetentionItem): { holdVersion?: number } {
  return typeof item.holdVersion === "number" ? { holdVersion: item.holdVersion } : {};
}

export function useFileRetentionActions() {
  const client = useQueryClient();
  // 결과를 모르는 실패도 있으므로 성공 여부와 관계없이 서버의 현재 상태를 다시 읽는다.
  const refresh = () => void client.invalidateQueries({ queryKey: opsKeys.scope(SCOPE) });
  return {
    hold: useMutation({
      mutationFn: (input: { item: FileRetentionItem; reason: string; days: number }) =>
        apiFetch(`${BASE}/${input.item.id}/hold`, {
          method: "POST",
          body: { reason: input.reason, days: input.days, ...seenVersion(input.item) },
          schema: FileRetentionItemSchema,
          // 재인증 창은 이 화면이 직접 띄운다. 공통 처리와 겹쳐 두 번 묻지 않게 한다.
          skipStepUp: true,
        }),
      onSettled: refresh,
    }),
    release: useMutation({
      // 서버가 해제 사유를 저장하지 않으므로 받지도 보내지도 않는다.
      mutationFn: ({ item }: { item: FileRetentionItem }) =>
        apiFetch(`${BASE}/${item.id}/release`, {
          method: "POST",
          body: seenVersion(item),
          schema: FileRetentionItemSchema,
          skipStepUp: true,
        }),
      onSettled: refresh,
    }),
  };
}
