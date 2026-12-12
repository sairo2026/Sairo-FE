const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

function toUtcDay(date: string): number | null {
  const match = DATE_PATTERN.exec(date);
  if (!match) return null;
  const [, year, month, day] = match;
  const value = Date.UTC(Number(year), Number(month) - 1, Number(day));
  return Number.isNaN(value) ? null : Math.round(value / DAY_MS);
}

/** 이행 기간 종료일까지 남은 날수. 둘 다 서울 기준 날짜(yyyy-MM-dd)이고 종료일 당일은 0이다. */
export function daysUntilSeoulDate(endsOn: string, today: string): number | null {
  const end = toUtcDay(endsOn);
  const now = toUtcDay(today);
  if (end === null || now === null) return null;
  return end - now;
}

export type GraceLevel = "normal" | "soon" | "final" | "ended";

export type GraceNotice = {
  level: GraceLevel;
  daysLeft: number;
  endsOn: string;
};

/** 종료 7일 전부터 강조(soon), 1일 전부터 마지막 안내(final)다. 종료일이 지나면 ended다. */
export function describeGraceLevel(
  endsOn: string | null | undefined,
  today: string,
): GraceNotice | null {
  if (!endsOn) return null;
  const daysLeft = daysUntilSeoulDate(endsOn, today);
  if (daysLeft === null) return null;
  const level: GraceLevel =
    daysLeft < 0 ? "ended" : daysLeft <= 1 ? "final" : daysLeft <= 7 ? "soon" : "normal";
  return { level, daysLeft, endsOn };
}

/** 종료 뒤 방침 설정값을 그대로 풀어 쓴다. 서버가 실제로 막는다는 뜻으로 쓰지 않는다. */
export function describePostGracePolicy(policy: string | null | undefined): string | null {
  switch (policy) {
    case "UNDECIDED":
      return "이행 기간이 끝난 뒤의 방침은 아직 정해지지 않았습니다.";
    case "RESTRICT_NEW_CUSTOMER_DATA_WRITES":
      return "이행 기간이 끝난 뒤의 방침 설정값은 새 고객 정보 입력 제한입니다. 실제 적용 시점과 범위는 서비스 안내를 따릅니다.";
    default:
      return null;
  }
}

/** 필수 동의가 없을 때 제한 상태에서도 쓸 수 있는 업무. 문서 17의 허용 목록이며 서버 제한 여부를 뜻하지 않는다. */
export const ALLOWED_TASKS = [
  "조회",
  "자료 내보내기",
  "권리 요청·정정·삭제",
  "링크 폐기·재발급",
  "방문 취소",
  "구독 결제 해지",
  "지원 문의",
  "기존 링크에 대한 고객·승인자 응답",
] as const;

/**
 * 필수 동의가 없을 때의 제한 안내 문장. 서버가 이행 기간 종료와 종료 후 방침(새 고객 정보 입력 제한)을
 * 모두 알려 준 경우에만 "제한됩니다"라고 쓰고, 그 밖에는 "제한될 수 있습니다"로 쓴다.
 */
export function describeRestriction(status: {
  graceEndsOn?: string | null;
  graceActive: boolean;
  postGracePolicy?: string | null;
}): string {
  const isPolicyInForce =
    Boolean(status.graceEndsOn) &&
    !status.graceActive &&
    status.postGracePolicy === "RESTRICT_NEW_CUSTOMER_DATA_WRITES";
  return isPolicyInForce
    ? "이행 기간이 끝났고 종료 후 방침이 새 고객 정보 입력 제한이므로, 필수 재위탁 동의가 없으면 새 고객 정보 처리가 제한됩니다."
    : "필수 재위탁 동의가 없으면 새 고객 정보 처리가 제한될 수 있습니다. 동의가 필요합니다.";
}
