import {
  ExportAllowedTablesResponseSchema,
  ExportCreateResponseSchema,
} from "@/lib/api/contracts/migration.schema";
import { apiFetch, withQuery } from "@/shared/api/client";
import { ExportDetailWireSchema, ExportListWireSchema } from "./export-options.api";
import type { ExportCreateWire } from "./export-options.api";

export function listExports(params: { page: number; size: number }) {
  return apiFetch(withQuery("/api/exports", params), { schema: ExportListWireSchema });
}

export function fetchAllowedExportTables() {
  return apiFetch("/api/exports/allowed-tables", { schema: ExportAllowedTablesResponseSchema });
}

export function createExport(request: ExportCreateWire) {
  return apiFetch("/api/exports", {
    method: "POST",
    body: request,
    schema: ExportCreateResponseSchema,
  });
}

export function fetchExport(exportId: number) {
  return apiFetch(`/api/exports/${exportId}`, { schema: ExportDetailWireSchema });
}

export function updateExportPolicy(allowedTables: string[]) {
  return apiFetch("/api/offices/current/export-policy", {
    method: "PUT",
    body: { allowedTables },
    schema: ExportAllowedTablesResponseSchema,
  });
}
