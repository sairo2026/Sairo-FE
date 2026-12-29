import { http, HttpResponse } from "msw";
import { mockErrors } from "../error-responses";

/**
 * 기능 묶음이 배포된 서버의 응답. 화면이 있는 기능만 켠다.
 * openTasks와 handoverPreview는 꺼 두어 기존 시험이 꺼진 서버의 화면을 그대로 지키게 하고, 필요한 시험에서만 켠다.
 */
const DEPLOYED: Record<string, boolean> = { quickRecords: true, calendarRange: true };

let features: Record<string, boolean> | null = DEPLOYED;

/** null이면 기능 묶음이 없는 이전 서버처럼 404로 답한다. 꺼진 기능과 이전 서버를 보는 시험에서만 쓴다. */
export function setMockWorkFeatures(next: Record<string, boolean> | null): void {
  features = next;
}

export function resetMockWorkFeatures(): void {
  features = DEPLOYED;
}

export const workFeatureHandlers = [
  http.get("/api/work/features", () =>
    features === null ? mockErrors.notFound() : HttpResponse.json(features),
  ),
];
