import { http, HttpResponse } from "msw";
import { mockErrors } from "../error-responses";

/** 기능 묶음이 배포된 서버의 응답. 화면이 있는 기능만 켠다. */
const DEPLOYED: Record<string, boolean> = {
  quickRecords: true,
  unclassifiedProperty: true,
  calendarRange: true,
  coverPhoto: true,
  propertyBuildingName: true,
};

let features: Record<string, boolean> | null = DEPLOYED;

/** null이면 기능 묶음이 없는 이전 서버처럼 404로 답한다. 꺼진 기능과 이전 서버를 보는 시험에서만 쓴다. */
export function setMockWorkFeatures(next: Record<string, boolean> | null): void {
  features = next;
}

export function isMockWorkFeatureOn(name: string): boolean {
  return features?.[name] === true;
}

export function resetMockWorkFeatures(): void {
  features = DEPLOYED;
}

export const workFeatureHandlers = [
  http.get("/api/work/features", () =>
    features === null ? mockErrors.notFound() : HttpResponse.json(features),
  ),
];
