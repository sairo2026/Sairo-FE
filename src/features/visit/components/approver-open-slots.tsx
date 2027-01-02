import { formatSeoulDateTime } from "@/shared/lib/format";
import type { CoordinationDetail } from "../api/coordination-wire";
import { knowsStaffCoordination } from "../model/staff-coordination";
import { formatVisitRange } from "../model/time";

type Candidate = CoordinationDetail["candidateProperties"][number];

const FIRST_SLOTS = 4;
const FINISHED = ["CANCELLED", "VISIT_COMPLETED", "VISIT_INCOMPLETE"];

function SlotList({ slots }: { slots: Candidate["approverTimeSlots"] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {slots.map((slot) => (
        <li
          key={slot.startsAt}
          className="rounded-control bg-primary-soft px-3 py-1 text-caption text-ink"
        >
          {formatVisitRange(slot.startsAt, slot.endsAt, true)}
        </li>
      ))}
    </ul>
  );
}

/**
 * 집주인·세입자가 방문을 받겠다고 연 시간. 고객을 연결하기 전에도 보여 준다.
 * 빈 목록을 늘 돌려주던 이전 서버에서는 '입력하지 않음'으로 잘못 읽히지 않게 아무것도 보이지 않는다.
 */
export function ApproverOpenSlots({
  detail,
  candidate,
}: {
  detail: CoordinationDetail;
  candidate: Candidate;
}) {
  if (candidate.crossOffice || FINISHED.includes(detail.status)) return null;
  const slots = candidate.approverTimeSlots;
  if (slots.length === 0) {
    if (!knowsStaffCoordination(detail)) return null;
    return (
      <span className="text-caption text-ink-2">
        {typeof candidate.approvalId !== "number"
          ? "승인자가 아직 등록되지 않았습니다."
          : "승인자가 시간을 아직 입력하지 않았거나 방문 가능 기간 안에 연 시간이 없습니다."}
      </span>
    );
  }
  const rest = slots.slice(FIRST_SLOTS);
  return (
    <div
      role="group"
      aria-label={`${candidate.propertyName} 승인자가 연 시간`}
      className="flex flex-col gap-2 pt-1"
    >
      <span className="text-caption text-ink-2">
        승인자가 연 시간 ·{" "}
        {candidate.approverRespondedAt
          ? `승인자가 ${formatSeoulDateTime(candidate.approverRespondedAt)}에 입력`
          : "직원이 대신 입력"}
      </span>
      <SlotList slots={slots.slice(0, FIRST_SLOTS)} />
      {rest.length > 0 ? (
        <details>
          <summary className="w-fit cursor-pointer text-caption font-semibold text-primary clickable-link">
            나머지 {rest.length}개 보기
          </summary>
          <div className="pt-2">
            <SlotList slots={rest} />
          </div>
        </details>
      ) : null}
      <span className="text-caption text-ink-2">
        다른 방문과 겹치는지는 아직 확인하지 않은 시간입니다. 실제로 신청할 수 있는 시간은 신청할 때
        다시 확인합니다.
      </span>
    </div>
  );
}
