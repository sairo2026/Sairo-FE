import { http, HttpResponse } from "msw";
import { mockErrors } from "../error-responses";

/**
 * 기능 묶음이 배포된 서버의 응답. 화면이 있는 기능만 켠다.
 * openTasks와 handoverPreview는 꺼 두어 기존 시험이 꺼진 서버의 화면을 그대로 지키게 하고, 필요한 시험에서만 켠다.
 */
const DEPLOYED: Record<string, boolean> = {
  quickRecords: true,
  unclassifiedProperty: true,
  calendarRange: true,
  customerTimeline: true,
  inquiryStatus: true,
  recommendationReasons: true,
  propertyFieldSearch: true,
  contactDetails: true,
  matchExclusion: true,
  coverPhoto: true,
  propertyBuildingName: true,
  exportSummary: true,
  exportSchedule: true,
};

/** 모의 서버의 동작만 바꾸는 이름. 실제 서버는 이 기능을 내려 주지 않으므로 응답에도 넣지 않는다. */
const NOT_ANNOUNCED = ["exportSummary", "exportSchedule"];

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

export function hasMockWorkFeature(name: string): boolean {
  return features?.[name] === true;
}

/** 연락 정보를 받지 않는 서버는 그 항목이 null로만 와도 모르는 항목으로 거절한다. */
export function unknownContactDetail(body: object, field: string) {
  return field in body && !hasMockWorkFeature("contactDetails")
    ? mockErrors.validation([{ field, message: "허용되지 않은 필드입니다." }])
    : null;
}

export const workFeatureHandlers = [
  http.get("/api/work/features", () =>
    features === null
      ? mockErrors.notFound()
      : HttpResponse.json(
          Object.fromEntries(
            Object.entries(features).filter(([name]) => !NOT_ANNOUNCED.includes(name)),
          ),
        ),
  ),
];
