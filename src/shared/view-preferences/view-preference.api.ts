import { z } from "zod";
import { apiFetch } from "@/shared/api/client";

const viewPreferenceWire = z.object({
  value: z.record(z.string(), z.unknown()).nullable(),
  version: z.number(),
});
export type ViewPreference = z.infer<typeof viewPreferenceWire>;

function path(key: string): string {
  return `/api/view-preferences/${encodeURIComponent(key)}`;
}

/** 어느 화면에서나 부르는 보조 조회라 실패해도 로그인 만료 같은 전역 처리를 일으키지 않는다. */
export function fetchViewPreference(key: string, signal?: AbortSignal): Promise<ViewPreference> {
  return apiFetch(path(key), {
    schema: viewPreferenceWire,
    signal,
    cache: "no-store",
    retry: false,
    skipAuthEvents: true,
    skipStepUp: true,
  });
}

/** 한 번도 저장하지 않은 설정(version 0)은 If-Match 없이 만든다. */
export function saveViewPreference(
  key: string,
  value: Record<string, unknown>,
  version: number,
): Promise<ViewPreference> {
  return apiFetch(path(key), {
    method: "PUT",
    body: { value },
    headers: version > 0 ? { "If-Match": String(version) } : undefined,
    schema: viewPreferenceWire,
    retry: false,
  });
}

export function resetViewPreference(key: string, version: number): Promise<ViewPreference> {
  return apiFetch(path(key), {
    method: "DELETE",
    headers: { "If-Match": String(version) },
    schema: viewPreferenceWire,
    retry: false,
  });
}
