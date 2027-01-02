import { z } from "zod";
import { VisitOverlapSchema } from "@/lib/api/contracts/visit.schema";
import type { VisitOverlap } from "@/lib/api/contracts/visit.schema";
import { ApiError } from "@/shared/api/client";
import { addDays, toKstIso } from "./time";

export const DIRECT_RECORD_MAX_VISITS = 20;
export const DIRECT_RECORD_MAX_CUSTOMERS = 6;

const HOUR_MS = 3_600_000;
const PAST_LIMIT_MS = 24 * HOUR_MS;
const LENGTH_LIMIT_MS = 4 * HOUR_MS;

export const DIRECT_RECORD_COPY = {
  title: "직원이 직접 기록한 방문",
  unverified: "승인자 승인과 고객 동의는 사이로에서 확인하지 않았습니다.",
} as const;

export type VisitDraft = {
  propertyId: number;
  name: string;
  address: string;
  date: string;
  start: string;
  /** 비워 두면 서버가 시작 시각에서 30분 뒤로 저장한다. */
  end: string;
};

export type VisitTimeErrors = { start?: string; end?: string };

/** 끝난 시각이 시작 시각보다 이르면 자정을 넘긴 방문으로 본다. */
export function readVisitTime(
  draft: Pick<VisitDraft, "date" | "start" | "end">,
  now: number,
): { errors: VisitTimeErrors } | { visitedAt: string; endedAt?: string } {
  if (draft.date === "" || draft.start === "") {
    return { errors: { start: "방문한 날짜와 시작 시각을 입력해 주세요." } };
  }
  const visitedAt = toKstIso(draft.date, draft.start);
  const startMs = Date.parse(visitedAt);
  if (startMs > now) {
    return { errors: { start: "아직 오지 않은 시각입니다. 약속은 조율 만들기로 등록해 주세요." } };
  }
  if (startMs < now - PAST_LIMIT_MS) {
    return { errors: { start: "지금부터 24시간 안에 시작한 방문만 기록할 수 있습니다." } };
  }
  if (draft.end === "") return { visitedAt };
  const endDate = draft.end <= draft.start ? addDays(draft.date, 1) : draft.date;
  const endedAt = toKstIso(endDate, draft.end);
  if (Date.parse(endedAt) - startMs > LENGTH_LIMIT_MS) {
    return { errors: { end: "끝난 시각은 시작부터 4시간 안으로 입력해 주세요." } };
  }
  return { visitedAt, endedAt };
}

/** 이미 확정된 방문과 겹쳐 저장하지 않았다는 응답이면 겹친 방문을 돌려준다. 그 밖의 오류면 null이다. */
export function readOverlaps(error: unknown): VisitOverlap[] | null {
  if (!(error instanceof ApiError) || error.code !== "SCHEDULE_CONFLICT") return null;
  const parsed = z.array(VisitOverlapSchema).safeParse(error.details.overlaps);
  return parsed.success && parsed.data.length > 0 ? parsed.data : null;
}

const OVERLAP_KIND_LABEL: Record<string, string> = {
  MANAGER: "담당자",
  CUSTOMER: "고객",
  PROPERTY: "매물",
};

export function describeOverlapKinds(kinds: readonly string[]): string {
  const names = kinds.flatMap((kind) => OVERLAP_KIND_LABEL[kind] ?? []);
  return names.length > 0 ? `${names.join("·")}의 다른 방문` : "다른 방문";
}
