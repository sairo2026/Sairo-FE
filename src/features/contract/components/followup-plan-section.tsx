"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { currentYearMonth } from "@/features/settlement/model/metrics";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import type { BadgeTone } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { formatSeoulDate } from "@/shared/lib/format";
import { fetchFollowupPlan } from "../api/followup-plan.api";
import type { FollowupPlan } from "../api/followup-plan.api";
import { contractExtraKeys } from "../hooks/contract-queries";
import { describeContractError } from "../model/messages";

type PlanItem = FollowupPlan["items"][number];

const KIND_LABEL: Record<string, string> = {
  INTERIM: "중도금",
  BALANCE: "잔금",
  MOVE_IN: "입주",
  LEASE_EXPIRY: "임대 만기",
};
const STATE: Record<string, { label: string; tone: BadgeTone }> = {
  UPCOMING: { label: "예정", tone: "blue" },
  OVERDUE: { label: "날짜 지남", tone: "red" },
  DONE: { label: "완료", tone: "green" },
  UNDATED: { label: "날짜 미정", tone: "gray" },
};
const TASK_STATUS: Record<string, string> = {
  TODO: "업무 미완료",
  DONE: "업무 완료",
  CANCELLED: "업무 취소",
};

function kindLabel(item: PlanItem): string {
  const label = KIND_LABEL[item.kind] ?? "계약 일정";
  return item.kind === "INTERIM" && item.sequenceNo ? `${label} ${item.sequenceNo}회차` : label;
}

function dayText(item: PlanItem): string {
  if (!item.dueDate) return "날짜가 정해지지 않았습니다";
  const date = formatSeoulDate(item.dueDate);
  if (item.state === "DONE" || typeof item.daysLeft !== "number") return date;
  if (item.daysLeft === 0) return `${date} · 오늘`;
  return item.daysLeft > 0
    ? `${date} · ${item.daysLeft}일 남음`
    : `${date} · ${-item.daysLeft}일 지남`;
}

function SettlementMonth({ label, month }: { label: string; month: string }) {
  const text = `${month.replace("-", "년 ")}월`;
  // 월말결산은 이번 달까지만 열 수 있어 뒤의 달은 글자로만 알린다.
  return (
    <span>
      {label}{" "}
      {month <= currentYearMonth() ? (
        <Link
          href={`/settlements?month=${month}`}
          className="font-semibold text-primary clickable-link"
        >
          {text} 월말결산
        </Link>
      ) : (
        `${text} 월말결산`
      )}
    </span>
  );
}

/** 중도금·잔금·입주·임대 만기 날짜를 한자리에서 본다. 날짜는 계약과 대금 예정표에서 고치고 여기서는 바꾸지 않는다. */
export function FollowupPlanSection({ contractId }: { contractId: number }) {
  const query = useQuery({
    queryKey: contractExtraKeys.followupPlan(contractId),
    queryFn: ({ signal }) => fetchFollowupPlan(contractId, signal),
  });
  if (query.isPending || query.data === null) return null;
  if (!query.data) {
    return (
      <div className="flex flex-col items-start gap-2">
        <FormAlert>
          {describeContractError(query.error, "계약 일정을 불러오지 못했습니다.")}
        </FormAlert>
        <Button variant="neutral" size="sm" onClick={() => void query.refetch()}>
          계약 일정 다시 불러오기
        </Button>
      </div>
    );
  }
  const plan = query.data;
  if (plan.items.length === 0) return null;
  const months = plan.settlementMonths;
  return (
    <section aria-labelledby="followup-plan-title" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="followup-plan-title" className="text-h3 font-semibold text-ink">
          계약 일정
        </h2>
        <p className="text-caption text-ink-2">
          업무를 돕는 안내이며 법으로 정한 기한이 아닙니다. 날짜는 계약 내용과 대금 예정표에서
          바꿉니다.
        </p>
      </div>
      {plan.balanceDateMismatch ? (
        <FormAlert>
          계약의 잔금일과 대금 예정표의 잔금일이 다릅니다. 어느 날짜가 맞는지 확인해 주세요.
        </FormAlert>
      ) : null}
      <ul aria-label="계약 일정 목록" className="flex flex-col">
        {plan.items.map((item) => {
          const state = STATE[item.state];
          return (
            <li
              key={`${item.kind}-${item.sequenceNo ?? 0}`}
              className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <span className="text-body font-semibold text-ink">{kindLabel(item)}</span>
                <span className="text-caption text-ink-2">
                  {dayText(item)}
                  {item.taskStatus && TASK_STATUS[item.taskStatus]
                    ? ` · ${TASK_STATUS[item.taskStatus]}`
                    : ""}
                </span>
              </div>
              {state ? (
                <Badge tone={state.tone} statusGroup={null}>
                  {state.label}
                </Badge>
              ) : null}
            </li>
          );
        })}
      </ul>
      {plan.extendedTasksEnabled ? (
        <p className="text-caption text-ink-2">
          다가오는 중도금과 입주 날짜도{" "}
          <Link href="/tasks" className="font-semibold text-primary clickable-link">
            업무 목록
          </Link>
          에 할 일로 만들어지고 담당자에게 알림이 갑니다.
        </p>
      ) : null}
      {months?.agreedFee || months?.leaseMaturity ? (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-ink-2">
          {months.agreedFee ? <SettlementMonth label="약정 보수" month={months.agreedFee} /> : null}
          {months.leaseMaturity ? (
            <SettlementMonth label="임대 만기" month={months.leaseMaturity} />
          ) : null}
        </p>
      ) : null}
    </section>
  );
}
