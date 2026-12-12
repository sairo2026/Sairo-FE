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
