import {
  ExportAllowedTablesResponseSchema,
  ExportCreateResponseSchema,
} from "@/lib/api/contracts/migration.schema";
import { apiFetch, withQuery } from "@/shared/api/client";
import { ExportDetailWireSchema, ExportListWireSchema } from "./export-options.api";
import type { ExportCreateWire } from "./export-options.api";

export function listExports(params: { page: number; size: number }) {
  return apiFetch(withQuery("/api/exports", params), {
    schema: ExportListWireSchema,
    cache: "no-store",
  });
}

export function fetchAllowedExportTables() {
  return apiFetch("/api/exports/allowed-tables", {
    schema: ExportAllowedTablesResponseSchema,
    cache: "no-store",
  });
}

export function createExport(request: ExportCreateWire) {
  return apiFetch("/api/exports", {
    method: "POST",
    body: request,
    schema: ExportCreateResponseSchema,
  });
}

/**
 * 정기 내보내기로 만든 파일만 받을 때 본인 확인을 요구한다. 상태를 되풀이해 읽는 조회가 갑자기
 * 본인 확인 창을 띄우지 않도록, 사용자가 받기를 눌렀을 때(withStepUp)만 본인 확인으로 잇는다.
 */
export function fetchExport(
  exportId: number,
  { signal, withStepUp = false }: { signal?: AbortSignal; withStepUp?: boolean } = {},
) {
  return apiFetch(`/api/exports/${exportId}`, {
    schema: ExportDetailWireSchema,
    cache: "no-store",
    signal,
    skipStepUp: !withStepUp,
  });
}

export function updateExportPolicy(allowedTables: string[]) {
  return apiFetch("/api/offices/current/export-policy", {
    method: "PUT",
    body: { allowedTables },
    schema: ExportAllowedTablesResponseSchema,
  });
}
