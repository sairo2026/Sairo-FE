import { http, HttpResponse } from "msw";
import { mockErrors } from "../error-responses";

let features: Record<string, boolean> | null = null;

/** null이면 기능 묶음이 없는 이전 서버처럼 404로 답한다. 기본값이다. */
export function setMockWorkFeatures(next: Record<string, boolean> | null): void {
  features = next;
}

export const workFeatureHandlers = [
  http.get("/api/work/features", () =>
    features === null ? mockErrors.notFound() : HttpResponse.json(features),
  ),
];
