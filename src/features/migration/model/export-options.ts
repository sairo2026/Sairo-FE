import { formatSeoulDate } from "@/shared/lib/format";
import { EXPORT_TABLES } from "./labels";

export const EXPORT_OPTION_COPY = {
  overviewTitle: "내보내기 현황",
  lastCompleted: "마지막으로 내보낸 날",
  neverCompleted: "아직 내보낸 자료가 없습니다",
  inProgress: "만드는 중",
  inProgressCount: (count: number) => (count > 0 ? `${count}건` : "없음"),
  receivers: "파일을 받을 수 있는 사람",
  receiversOwner: "대표와 그 내보내기를 만든 직원. 전체 자료는 대표만 받을 수 있습니다.",
  receiversStaff: "본인과 대표",
  identity: "본인 확인",
  identityOwner:
    "전체 자료를 만들거나 다시 만들 때 필요합니다. 직접 만든 파일을 받을 때는 필요하지 않습니다.",
  identityOwnerWithSchedule:
    "전체 자료를 만들거나 다시 만들 때, 정기 내보내기를 예약하거나 바꿀 때, 정기 파일을 받을 때 필요합니다. 직접 만든 파일을 받을 때는 필요하지 않습니다.",
  retention: "파일 보관",
  retentionValue: "만든 뒤 24시간. 지나면 삭제되어 새로 만들어야 합니다.",
  checkFailed:
    "기간 선택과 취소 기능을 쓸 수 있는지 확인하지 못했습니다. 기본 내보내기는 그대로 쓸 수 있습니다.",
  checkAgain: "다시 확인",
  periodLegend: "등록일 기간 (선택)",
  periodFrom: "시작일",
  periodTo: "종료일",
  periodHint:
    "비워 두면 모든 기간을 내보냅니다. 상담이나 계약 당사자처럼 딸린 자료는 고객이나 계약의 등록일을 따릅니다.",
  periodOrder: "종료일은 시작일과 같거나 그 뒤여야 합니다.",
  lastMonth: "지난달",
  lastQuarter: "지난 분기",
  allPeriod: "모든 기간",
  createUnknown:
    "내보내기가 만들어졌는지 확인하지 못했습니다. 다시 만들기 전에 아래 최근 내보내기를 확인해 주세요.",
  cancel: "만들기 취소",
  cancelled: "내보내기를 취소했습니다. 만들어진 파일은 없습니다.",
  cancelTooLate: "이미 끝난 내보내기라 취소하지 않았습니다. 위의 상태를 확인해 주세요.",
  cancelUnknown: "취소됐는지 확인하지 못했습니다. 위의 상태를 확인해 주세요.",
  retry: "같은 조건으로 다시 만들기",
  retryUnavailable: "지금은 다시 만들 수 없는 상태입니다. 위의 상태를 확인해 주세요.",
  retryUnknown:
    "다시 만들기가 시작됐는지 확인하지 못했습니다. 한 번 더 눌러도 새 파일은 하나만 만들어집니다.",
  failed: (reason: string | null | undefined) => reason || "내보내기를 만들지 못했습니다.",
  openStatus: "상태 보기",
  eventsOpen: "처리 기록 보기",
  eventsClose: "처리 기록 닫기",
  eventsTitle: "처리 기록",
  eventsEmpty: "남은 처리 기록이 없습니다.",
  systemActor: "자동 처리",
  unknownActor: "이름을 확인할 수 없는 구성원",
} as const;

const EVENT_LABEL: Record<string, string> = {
  REQUESTED: "내보내기 요청",
  SCHEDULED: "정기 실행 시작",
  RETRIED: "다시 만들기 요청",
  COMPLETED: "파일 만들기 완료",
  FAILED: "파일 만들기 실패",
  PERMISSION_REVOKED: "권한이 바뀌어 멈춤",
  CANCELLED: "취소",
  DOWNLOAD_ISSUED: "내려받기 주소 발급",
  FILE_DELETED: "보관 기간이 끝나 파일 삭제",
};

export function exportEventLabel(action: string): string {
  return EVENT_LABEL[action] ?? "그 밖의 처리";
}

export type ExportPeriod = { from: string; to: string };

export const ALL_PERIOD: ExportPeriod = { from: "", to: "" };

function monthRange(year: number, firstMonth: number, months: number): ExportPeriod {
  const from = new Date(Date.UTC(year, firstMonth, 1));
  const to = new Date(Date.UTC(year, firstMonth + months, 0));
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

/** 서울 날짜로 지난달 1일부터 말일까지. */
export function lastMonthPeriod(now: Date): ExportPeriod {
  const [year = 0, month = 1] = formatSeoulDate(now).split("-").map(Number);
  return monthRange(year, month - 2, 1);
}

/** 서울 날짜로 지난 분기 첫날부터 마지막 날까지. */
export function lastQuarterPeriod(now: Date): ExportPeriod {
  const [year = 0, month = 1] = formatSeoulDate(now).split("-").map(Number);
  return monthRange(year, Math.floor((month - 1) / 3) * 3 - 3, 3);
}

export function isPeriodReversed({ from, to }: ExportPeriod): boolean {
  return from !== "" && to !== "" && from > to;
}

type Conditions = { tables?: string[] | null; from?: string | null; to?: string | null };

/** "고객, 매물". 표가 없으면(전체 내보내기) null이다. */
export function exportTablesText(item: Conditions): string | null {
  if (!item.tables || item.tables.length === 0) return null;
  return item.tables
    .map((code) => EXPORT_TABLES.find((table) => table.code === code)?.label ?? "그 밖의 표")
    .join(", ");
}

/** "등록일 2026-10-01 ~ 2026-12-31". 기간을 정하지 않았으면 null이다. */
export function exportPeriodText(item: Conditions): string | null {
  if (!item.from && !item.to) return null;
  if (!item.to) return `등록일 ${item.from}부터`;
  if (!item.from) return `등록일 ${item.to}까지`;
  return `등록일 ${item.from} ~ ${item.to}`;
}

/** 서버가 내려받기 주소를 열어 두는 가장 긴 시간 */
const LINK_LIFETIME_MS = 10 * 60_000;

/**
 * 내려받기 주소를 받은 때부터 쓸 수 있는 시간(ms). 주소와 파일 보관 가운데 먼저 끝나는 쪽을 따른다.
 * 서버는 상세를 읽을 때마다 새 주소를 주고 보관이 끝난 파일에는 주소 대신 만료(410)로 답한다. 그래서 방금
 * 받은 주소가 이미 만료됐거나 10분보다 길어 보이면 PC 시계가 어긋난 것이다. 이때는 서버가 준 두 시각의
 * 차이만 쓰고, 시계가 빠르다는 이유로 받을 수 있는 파일을 막지 않는다.
 */
export function downloadLinkLifetime(
  item: { expiresAt?: string | null; fileExpiresAt: string | null },
  receivedAt: number,
): number {
  const link = item.expiresAt ? new Date(item.expiresAt).getTime() : null;
  const file = item.fileExpiresAt ? new Date(item.fileExpiresAt).getTime() : null;
  const cutByFile = link !== null && file !== null ? Math.max(0, link - file) : 0;
  const longest = Math.max(0, LINK_LIFETIME_MS - cutByFile);
  const endsAt = link === null ? file : link - cutByFile;
  if (endsAt === null) return longest;
  const life = endsAt - receivedAt;
  return life > 0 && life <= longest ? life : longest;
}
