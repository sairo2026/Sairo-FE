import { z } from "zod";
import { apiFetch } from "@/shared/api/client";

const schema = z.object({ allowed: z.boolean() });
const base = "/api/import-permissions";

export function fetchImportPermission(member: "me" | number, signal?: AbortSignal) {
  return apiFetch(`${base}/${member}`, {
    schema,
    cache: "no-store",
    retry: false,
    timeoutMs: 5000,
    signal,
  });
}

export function setImportPermission(membershipId: number, allowed: boolean) {
  return apiFetch(`${base}/${membershipId}`, {
    method: "PUT",
    body: { allowed },
    schema,
    retry: false,
  });
}
