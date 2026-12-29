import { http, HttpResponse } from "msw";
import { mockErrors } from "../error-responses";

/** 기능 묶음이 배포된 서버의 응답. 화면이 있는 기능만 켠다. */
const DEPLOYED: Record<string, boolean> = {
  quickRecords: true,
  calendarRange: true,
  customerTimeline: true,
  inquiryStatus: true,
  recommendationReasons: true,
  propertyFieldSearch: true,
  contactDetails: true,
  matchExclusion: true,
};

/** 서버의 기능 목록에는 나오지 않고 응답에 붙는 값으로만 알 수 있는 기능. */
const UNLISTED = new Set(["matchExclusion"]);

let features: Record<string, boolean> | null = DEPLOYED;

/** null이면 기능 묶음이 없는 이전 서버처럼 404로 답한다. 꺼진 기능과 이전 서버를 보는 시험에서만 쓴다. */
export function setMockWorkFeatures(next: Record<string, boolean> | null): void {
  features = next;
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
          Object.fromEntries(Object.entries(features).filter(([name]) => !UNLISTED.has(name))),
        ),
  ),
];
