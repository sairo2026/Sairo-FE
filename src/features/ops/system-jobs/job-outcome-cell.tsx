import { OpsStatusBadge } from "../components/common/ops-status-badge";
import { JOB_STATUS, jobOutcome, skipReasonLabel } from "./system-jobs-model";
import type { SystemJobRun } from "./system-jobs-model";

/** 결과 구분을 배지로 보이고, 건너뛴 실행은 서버가 남긴 사유를 함께 보인다. */
export function JobOutcomeCell({ run }: { run: SystemJobRun }) {
  const outcome = jobOutcome(run);
  if (outcome !== "SKIPPED") return <OpsStatusBadge status={outcome} map={JOB_STATUS} />;
  return (
    <div className="flex flex-col gap-1">
      <OpsStatusBadge status={outcome} map={JOB_STATUS} />
      <span className="text-caption text-ink-2">사유: {skipReasonLabel(run.errorCode)}</span>
    </div>
  );
}
