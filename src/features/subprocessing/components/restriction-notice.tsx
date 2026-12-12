import { useId } from "react";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import {
  ALLOWED_TASKS_TITLE,
  RESTRICTION_HEADLINE,
  RESTRICTION_REASON,
  allowedTaskLabels,
  describeRestrictionDates,
  isRestricted,
} from "../model/restriction";

/**
 * 서버가 restricted=true로 알려 준 경우에만 보이는 제한 안내. 제한 사실, 서버가 준 시행일, 제한 중에도 쓸 수 있는 업무를 보인다.
 * restricted가 아니면 제한이라는 말을 쓰지 않는다. 대표에게만 보여 주는 안내이므로 호출하는 쪽이 대표 여부를 가른다.
 */
export function RestrictionNotice({
  status,
  allowedTasks,
}: {
  status: SubprocessingStatus;
  /** 서버가 허용 업무 코드를 준 경우에만 넘긴다. 없으면 기본 목록을 쓴다. */
  allowedTasks?: readonly string[] | null;
}) {
  const headingId = useId();
  if (!isRestricted(status)) return null;
  const labels = allowedTaskLabels(allowedTasks);
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2 rounded-control bg-status-warning-bg px-4 py-3 text-caption text-status-warning-text"
      data-restricted="true"
    >
      <h3 id={headingId} className="font-bold">
        {RESTRICTION_HEADLINE}
      </h3>
      <p>{RESTRICTION_REASON}</p>
      {describeRestrictionDates(status).map((line) => (
        <p key={line}>{line}</p>
      ))}
      {labels.length > 0 ? (
        <>
          <p className="font-semibold">{ALLOWED_TASKS_TITLE}</p>
          <ul className="flex list-disc flex-col gap-0.5 pl-5">
            {labels.map((task) => (
              <li key={task}>{task}</li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
