import { http, HttpResponse } from "msw";
import { errorResponse, mockErrors } from "../error-responses";
import { isMockWorkFeatureOn } from "./work-features";

type Stored = { value: Record<string, unknown> | null; version: number; updatedAt: string };

let stored = new Map<string, Stored>();
let isWriteRestricted = false;

export function resetMockViewPreferences(): void {
  stored = new Map();
  isWriteRestricted = false;
}

/** 다른 기기에서 저장한 것처럼 값을 바꾸고 version을 올린다. */
export function saveMockViewPreference(key: string, value: Record<string, unknown> | null): Stored {
  const next = {
    value,
    version: (stored.get(key)?.version ?? 0) + 1,
    updatedAt: new Date().toISOString(),
  };
  stored.set(key, next);
  return next;
}

export function getMockViewPreference(key: string): Stored | undefined {
  return stored.get(key);
}

export function setMockViewPreferenceRestricted(isRestricted: boolean): void {
  isWriteRestricted = isRestricted;
}

function conflict(request: Request, key: string) {
  const version = stored.get(key)?.version ?? 0;
  const sent = Number(request.headers.get("If-Match") ?? "0");
  return sent === version ? null : mockErrors.versionConflict(version);
}

function restricted() {
  return errorResponse(403, "OFFICE_WRITE_RESTRICTED", "지금은 읽기만 할 수 있습니다.");
}

export const viewPreferenceHandlers = [
  http.get("/api/view-preferences/:key", ({ params }) => {
    if (!isMockWorkFeatureOn("viewPreferences")) return mockErrors.notFound();
    const key = String(params.key);
    return HttpResponse.json({
      key,
      ...(stored.get(key) ?? { value: null, version: 0, updatedAt: null }),
    });
  }),

  http.put("/api/view-preferences/:key", async ({ params, request }) => {
    if (!isMockWorkFeatureOn("viewPreferences")) return mockErrors.notFound();
    if (isWriteRestricted) return restricted();
    const key = String(params.key);
    const stale = conflict(request, key);
    if (stale) return stale;
    const body = (await request.json()) as { value: Record<string, unknown> };
    return HttpResponse.json({ key, ...saveMockViewPreference(key, body.value) });
  }),

  http.delete("/api/view-preferences/:key", ({ params, request }) => {
    if (!isMockWorkFeatureOn("viewPreferences")) return mockErrors.notFound();
    if (isWriteRestricted) return restricted();
    const key = String(params.key);
    if (!stored.has(key)) return mockErrors.notFound();
    const stale = conflict(request, key);
    if (stale) return stale;
    return HttpResponse.json({ key, ...saveMockViewPreference(key, null) });
  }),
];
