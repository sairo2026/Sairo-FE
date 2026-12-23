import { useId } from "react";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import type { NotOpenState } from "../model/consent-model";
import { SUBPROCESSING_COPY as COPY } from "../model/copy";
import { ALLOWED_TASKS_TITLE, allowedTaskLabels } from "../model/restriction";

/**
 * 재위탁 동의를 아직 받을 수 없는데 서버가 제한 중이라고 알린 사무소에 보이는 안내.
 * 동의 버튼과 동의 화면 링크는 두지 않는다. 날짜나 이행 기간 문장도 쓰지 않는다.
 */
export function NotOpenNotice({
  state,
  status,
}: {
  state: NotOpenState;
  status: SubprocessingStatus;
}) {
  const headingId = useId();
  const labels = allowedTaskLabels(status.allowedTasks);
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2 rounded-control bg-status-warning-bg px-4 py-3 text-caption text-status-warning-text"
      data-not-open={state}
    >
      <h3 id={headingId} className="font-bold">
        {state === "FEATURE_OFF" ? COPY.featureOffHeadline : COPY.awaitingHeadline}
      </h3>
      <p>{state === "FEATURE_OFF" ? COPY.featureOffBody : COPY.awaitingBody}</p>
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
