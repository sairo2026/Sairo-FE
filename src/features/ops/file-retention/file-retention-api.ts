import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/shared/api/client";
import { opsKeys, opsPath } from "../api/ops-api";
import {
  FileRetentionItemSchema,
  FileRetentionListSchema,
  FileRetentionSummarySchema,
} from "./file-retention-model";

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

export function useFileRetentionActions() {
  const client = useQueryClient();
  // 결과를 모르는 실패도 있으므로 성공 여부와 관계없이 서버의 현재 상태를 다시 읽는다.
  const refresh = () => void client.invalidateQueries({ queryKey: opsKeys.scope(SCOPE) });
  return {
    hold: useMutation({
      mutationFn: ({ id, ...body }: { id: number; reason: string; days: number }) =>
        apiFetch(`${BASE}/${id}/hold`, { method: "POST", body, schema: FileRetentionItemSchema }),
      onSettled: refresh,
    }),
    release: useMutation({
      mutationFn: (id: number) =>
        apiFetch(`${BASE}/${id}/release`, { method: "POST", schema: FileRetentionItemSchema }),
      onSettled: refresh,
    }),
  };
}
