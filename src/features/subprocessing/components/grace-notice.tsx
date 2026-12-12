import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import { describeGraceLevel, describePostGracePolicy } from "../model/grace";
import type { GraceLevel } from "../model/grace";

/** 서버가 알려 준 종료일과 서울 기준 오늘 날짜로 이행 기간 안내 문장을 만든다. 없으면 null이다. */
export function describeGraceLines(
  status: SubprocessingStatus,
  today: string,
): { level: GraceLevel; lines: string[] } | null {
  const notice = describeGraceLevel(status.graceEndsOn, today);
  if (notice === null) return null;
  const level: GraceLevel = status.graceActive ? notice.level : "ended";
  const lines: string[] = [];
  if (level === "ended") {
    lines.push(`이행 기간이 ${notice.endsOn}에 끝났습니다.`);
  } else if (level === "final") {
    lines.push(
      notice.daysLeft === 0
        ? `이행 기간이 오늘(${notice.endsOn}) 끝납니다.`
        : `이행 기간이 내일(${notice.endsOn}) 끝납니다.`,
    );
  } else if (level === "soon") {
    lines.push(`이행 기간이 ${notice.daysLeft}일 뒤(${notice.endsOn}) 끝납니다.`);
  } else {
    lines.push(`이행 기간은 ${notice.endsOn}까지입니다.`);
  }
  // 서버가 이미 제한 중이라고 알려 주면 제한 안내가 더 정확하므로 종료 뒤 방침 설정값 문장은 붙이지 않는다.
  const policy = status.restricted ? null : describePostGracePolicy(status.postGracePolicy);
  if (policy !== null) lines.push(policy);
  return { level, lines };
}

/** 이행 기간 안내. 종료가 가까울수록(7일 전, 1일 전) 강조한다. */
export function GraceNotice({ status, today }: { status: SubprocessingStatus; today: string }) {
  const described = describeGraceLines(status, today);
  if (described === null) return null;
  const emphasized = described.level === "soon" || described.level === "final";
  const [headline, ...rest] = described.lines;
  return (
    <div
      className={
        emphasized
          ? "flex flex-col gap-1 rounded-control bg-status-warning-bg px-4 py-3 text-caption text-status-warning-text"
          : "flex flex-col gap-1 rounded-control bg-primary-soft px-4 py-3 text-caption text-ink-2"
      }
      data-grace-level={described.level}
    >
      <p className={emphasized ? "font-bold" : "font-semibold"}>{headline}</p>
      {rest.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}
