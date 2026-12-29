import type { BadgeTone } from "@/shared/components/ui/badge";
import { countCodePoints } from "@/shared/lib/format";
import { htmlMarkupError } from "@/shared/lib/html-markup";
import type {
  ContactHours,
  ContactHoursRequest,
  ContactWindow,
  Inquiry,
  InquiryCreateRequest,
  InquiryFields,
  InquiryUpdateRequest,
} from "../api/inquiry.api";

export const INQUIRY_ROLES = ["DEMAND", "OWNER", "OCCUPANT"] as const;

export const INQUIRY_ROLE_LABEL: Record<string, string> = {
  DEMAND: "매물을 구하는 문의",
  OWNER: "집주인 문의",
  OCCUPANT: "세입자 문의",
};

export const INQUIRY_STATUSES = [
  "INQUIRY",
  "CONTACTED",
  "RECOMMENDED",
  "VISITED",
  "CONTRACTED",
  "ON_HOLD",
  "FAILED",
] as const;

export const INQUIRY_STATUS_LABEL: Record<string, string> = {
  INQUIRY: "문의 접수",
  CONTACTED: "연락함",
  RECOMMENDED: "매물 추천",
  VISITED: "방문함",
  CONTRACTED: "계약함",
  ON_HOLD: "보류",
  FAILED: "성사되지 않음",
};

export const INQUIRY_STATUS_TONE: Record<string, BadgeTone> = {
  INQUIRY: "blue",
  CONTACTED: "teal",
  RECOMMENDED: "violet",
  VISITED: "mint",
  CONTRACTED: "green",
  ON_HOLD: "amber",
  FAILED: "gray",
};

export const VISIT_METHODS = [
  { value: "CONTACT_FIRST", label: "연락하고 방문" },
  { value: "OCCUPANT_PRESENT", label: "거주자가 있을 때 방문" },
  { value: "STAFF_ACCOMPANIED", label: "직원이 동행해 방문" },
  { value: "ANYTIME", label: "약속 없이 방문 가능" },
] as const;

export function visitMethodLabel(value: string): string {
  return VISIT_METHODS.find((item) => item.value === value)?.label ?? "확인 필요";
}

const TITLE_MAX = 100;
const STATUS_NOTE_MAX = 200;
const HOURS_NOTE_MAX = 100;
export const MAX_WINDOWS = 14;

export type InquiryFormValues = {
  role: string;
  title: string;
  demandConditionId: string;
  propertyId: string;
  status: string;
  statusNote: string;
  visitMethod: string;
};
export type InquiryFormErrors = Partial<Record<"title" | "statusNote", string>>;

export function inquiryFormValues(inquiry: Inquiry | null): InquiryFormValues {
  return {
    role: inquiry?.role ?? "DEMAND",
    title: inquiry?.title ?? "",
    demandConditionId: inquiry?.demandConditionId ? String(inquiry.demandConditionId) : "",
    propertyId: inquiry?.propertyId ? String(inquiry.propertyId) : "",
    status: inquiry?.status ?? "INQUIRY",
    statusNote: inquiry?.statusNote ?? "",
    visitMethod: inquiry?.visitMethod ?? "",
  };
}

function textError(value: string, label: string, max: number): string | undefined {
  if (countCodePoints(value.trim()) > max) return `${label} ${max}자까지 입력할 수 있습니다.`;
  return htmlMarkupError(value) ?? undefined;
}

export function validateInquiry(values: InquiryFormValues): InquiryFormErrors {
  const title = textError(values.title, "제목은", TITLE_MAX);
  const statusNote = textError(values.statusNote, "메모는", STATUS_NOTE_MAX);
  return { ...(title ? { title } : {}), ...(statusNote ? { statusNote } : {}) };
}

function optionalText(value: string): string | null {
  return value.trim() === "" ? null : value.trim();
}

function toFields(values: InquiryFormValues, hasVisitMethod: boolean): InquiryFields {
  return {
    title: optionalText(values.title),
    demandConditionId:
      values.role === "DEMAND" && values.demandConditionId !== ""
        ? Number(values.demandConditionId)
        : null,
    propertyId: values.propertyId === "" ? null : Number(values.propertyId),
    status: values.status,
    statusNote: optionalText(values.statusNote),
    ...(hasVisitMethod ? { visitMethod: optionalText(values.visitMethod) } : {}),
  };
}

export function toInquiryCreate(
  values: InquiryFormValues,
  hasVisitMethod: boolean,
): InquiryCreateRequest {
  return { role: values.role, ...toFields(values, hasVisitMethod) };
}

/** 고친 항목만 보낸다. 고친 것이 없으면 null이다. */
export function toInquiryUpdate(
  values: InquiryFormValues,
  base: Inquiry,
  hasVisitMethod: boolean,
): InquiryUpdateRequest | null {
  const next = toFields(values, hasVisitMethod);
  const changed = Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => value !== (base[key as keyof InquiryFields] ?? null),
    ),
  ) as InquiryUpdateRequest;
  return Object.keys(changed).length === 0 ? null : changed;
}

/** 보낸 값이 서버에 그대로 들어 있는지. 응답을 받지 못한 수정이 저장됐는지 다시 읽어 확인할 때 쓴다. */
export function hasInquiryValues(latest: Inquiry, sent: InquiryUpdateRequest): boolean {
  return Object.entries(sent).every(
    ([key, value]) => (latest[key as keyof InquiryFields] ?? null) === value,
  );
}

export const WEEKDAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;
export const WEEKDAY_LABEL: Record<string, string> = {
  MON: "월",
  TUE: "화",
  WED: "수",
  THU: "목",
  FRI: "금",
  SAT: "토",
  SUN: "일",
};

const HALF_HOURS = 48;

/** 30분 간격의 시각. 하루의 끝은 24:00이다. */
export const TIME_OPTIONS = Array.from({ length: HALF_HOURS + 1 }, (_, index) => {
  const hour = String(Math.floor(index / 2)).padStart(2, "0");
  return `${hour}:${index % 2 === 0 ? "00" : "30"}`;
});

function dayOrder(day: string): number {
  return (WEEKDAYS as readonly string[]).indexOf(day);
}

export function sortWindows(windows: readonly ContactWindow[]): ContactWindow[] {
  return [...windows].sort(
    (a, b) =>
      dayOrder(a.day) - dayOrder(b.day) || a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
  );
}

export function windowLabel(window: ContactWindow): string {
  return `${WEEKDAY_LABEL[window.day] ?? "요일 확인 필요"} ${window.from}~${window.to}`;
}

/** 같은 시간대의 요일을 묶어 "월·화 10:00~18:00"처럼 보여 준다. */
export function summarizeWindows(windows: readonly ContactWindow[]): string[] {
  const groups = new Map<string, string[]>();
  for (const window of sortWindows(windows)) {
    const time = `${window.from}~${window.to}`;
    const days = groups.get(time) ?? [];
    days.push(WEEKDAY_LABEL[window.day] ?? "요일 확인 필요");
    groups.set(time, days);
  }
  return [...groups].map(([time, days]) => `${days.join("·")} ${time}`);
}

/** 고른 요일마다 같은 시간대를 더한다. 이미 있는 시간대는 다시 넣지 않는다. */
export function addWindows(
  windows: readonly ContactWindow[],
  days: readonly string[],
  from: string,
  to: string,
): { windows: ContactWindow[] } | { error: string } {
  if (days.length === 0) return { error: "요일을 하나 이상 골라 주세요." };
  if (from >= to) return { error: "끝나는 시각을 시작 시각보다 늦게 골라 주세요." };
  const added = days
    .filter((day) => !windows.some((w) => w.day === day && w.from === from && w.to === to))
    .map((day) => ({ day, from, to }));
  if (added.length === 0) return { error: "이미 넣은 시간입니다." };
  if (windows.length + added.length > MAX_WINDOWS) {
    return { error: `연락 가능 시간은 ${MAX_WINDOWS}개까지 넣을 수 있습니다.` };
  }
  return { windows: sortWindows([...windows, ...added]) };
}

export function validateHoursNote(note: string): string | undefined {
  return textError(note, "메모는", HOURS_NOTE_MAX);
}

export function toHoursRequest(windows: readonly ContactWindow[], note: string) {
  return { windows: sortWindows(windows), note: optionalText(note) } satisfies ContactHoursRequest;
}

export function hasSameHours(latest: ContactHours, sent: ContactHoursRequest): boolean {
  return (
    (latest.note ?? null) === sent.note &&
    JSON.stringify(sortWindows(latest.windows).map(windowLabel)) ===
      JSON.stringify(sent.windows.map(windowLabel))
  );
}
