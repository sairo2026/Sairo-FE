import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import { isRequiredWithdrawn } from "../model/consent-model";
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
  // 필수 동의를 철회한 사무소는 이행 기간에도 새 고객 정보 처리가 제한되므로 업무를 막지 않는다는 문장을 쓰지 않는다.
  if (status.graceActive && !isRequiredWithdrawn(status)) {
    lines.push("이행 기간에는 필수 동의가 없어도 일반 업무를 막지 않습니다.");
  }
  const policy = describePostGracePolicy(status.postGracePolicy);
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
