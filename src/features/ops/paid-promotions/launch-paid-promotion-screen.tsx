"use client";

import Link from "next/link";
import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { ApiError } from "@/shared/api/client";
import { DetailList } from "@/shared/components/feedback/page-parts";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { DataTable } from "@/shared/components/ui/data-table";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { TextField } from "@/shared/components/ui/text-field";
import { formatKrw, formatSeoulDateTime } from "@/shared/lib/format";
import { OpsScreen } from "../components/common/ops-screen";
import { describeOpsError } from "../model/ops-errors";
import { useHasOpsRole, useOpsSession } from "../model/ops-session";
import {
  REPRESENTATIVE_SOLE_LABEL,
  REPRESENTATIVE_SOLE_NOTICE,
  isRepresentativeSoleApproval,
  representativeRefusal,
  useCanRepresentativeDecide,
  useIsRepresentative,
} from "../model/representative";
import {
  CAPACITY_MAX,
  CAPACITY_MIN,
  DISCOUNT_MAX,
  DISCOUNT_MIN,
  FREE_MONTHS_MAX,
  FREE_MONTHS_NOTICE,
  canApplyFreeMonths,
  FREE_MONTHS_MIN,
  INTERNAL_DESCRIPTION_MAX,
  PAID_PLAN_CODES,
  PAID_PLAN_NAMES,
  PAID_POLICY_ACTIONS,
  PAID_POLICY_ACTION_HINTS,
  PAID_POLICY_ACTION_NAMES,
  PAID_PROGRAM_STATUS_LABELS,
  PUBLIC_DESCRIPTION_MAX,
  PUBLIC_TITLE_MAX,
  WITHDRAW_NOTE_MAX,
  draftFromPolicy,
  emptyPaidPolicyDraft,
  paidPlanName,
  paidRequestFromPolicy,
  toPaidPolicyRequest,
  usePaidIssuance,
  usePaidPolicies,
  usePaidPolicyActions,
  validWithdrawal,
} from "./launch-paid-promotion-api";
import type {
  ContractWithdrawal,
  PaidPolicyAction,
  PaidPolicyDraft,
  PaidPolicyView,
} from "./launch-paid-promotion-api";

const ROLES = ["OPS", "BILLING"] as const;

type Notice = { tone: "ok" | "error"; text: string };

function multiline(text: string | null | undefined) {
  if (text === null || text === undefined) return "없음";
  return <span className="whitespace-pre-line break-words">{text}</span>;
}

function optionalTime(value: string | null | undefined, empty: string) {
  return value ? formatSeoulDateTime(value) : empty;
}

function capacityText(value: number | null | undefined) {
  return value === null || value === undefined ? "상한 없음" : `${value.toLocaleString("ko-KR")}곳`;
}

function operatorText(id: number | null | undefined) {
  return id === null || id === undefined ? "기록 없음" : `운영자 ${id}`;
}

function terms(view: PaidPolicyView) {
  return [
    { label: "조치", value: PAID_POLICY_ACTION_NAMES[view.action], emphasis: true },
    { label: "프로그램 코드", value: view.programCode },
    { label: "적용 시작", value: formatSeoulDateTime(view.effectiveAt) },
    { label: "신청 시작", value: formatSeoulDateTime(view.applicationStartsAt) },
    { label: "신청 마감(이 시각 전까지)", value: formatSeoulDateTime(view.applicationEndsAt) },
    { label: "첫 결제 할인율", value: `${view.firstPaymentDiscountPercent}%` },
    { label: "첫 결제 뒤 무료", value: `${view.freeMonthsAfterFirstPayment}개월` },
    { label: "대상 요금제", value: view.eligiblePlanCodes.map(paidPlanName).join(", ") },
    { label: "정원", value: capacityText(view.capacity) },
    { label: "첫 결제 기한", value: optionalTime(view.firstPaymentDeadlineAt, "기한 없음") },
    { label: "특별 혜택 대상 제외", value: view.excludeSpecialTargets ? "제외" : "포함" },
    { label: "고객 공개", value: view.publicVisible ? "공개" : "비공개" },
    { label: "내부 근거 코드", value: view.evidenceReference },
    { label: "고객 공개 제목", value: view.publicTitle ?? "없음" },
    { label: "고객 공개 설명", value: multiline(view.publicDescription), wide: true },
    {
      label: "내부 설명 (고객에게 보이지 않음)",
      value: multiline(view.internalDescription),
      wide: true,
    },
  ];
}

/** 제안자·승인자는 서버 응답 값 그대로 보인다. 대표 단독 승인은 두 값이 같은 승인 기록일 때만 그렇게 표시한다. */
function decisionItems(view: PaidPolicyView) {
  return [
    {
      label: "제안",
      value: `${operatorText(view.proposedByOperatorId)} · ${formatSeoulDateTime(view.proposedAt)}`,
    },
    {
      label: "승인",
      value: view.approvedAt
        ? `${operatorText(view.approvedByOperatorId)} · ${formatSeoulDateTime(view.approvedAt)}${
            isRepresentativeSoleApproval(view) ? ` (${REPRESENTATIVE_SOLE_LABEL})` : ""
          }`
        : "승인 전",
    },
  ];
}

const APPROVAL_INVALIDATED_COPY =
  "승인하려는 내용이 저장된 제안과 일치하지 않거나, 제안한 운영자의 운영담당 권한이 더 이상 유효하지 않아 승인할 수 없습니다. 목록을 새로 확인하고 필요하면 같은 내용으로 다시 제안해 주세요.";
const APPROVE_TRANSITION_COPY =
  "이미 처리된 제안이거나, 지금 적용 중인 정책과 조치 조건이 맞지 않거나, 같은 적용 시작 시각의 승인 개정이 이미 있어 승인할 수 없습니다. 목록을 새로 확인해 주세요.";

function describeApproveError(error: unknown, representative: boolean): string {
  if (error instanceof ApiError && error.code === "UNSUPPORTED_PROMOTION_FREE_MONTHS") {
    return FREE_MONTHS_NOTICE;
  }
  const refused = representativeRefusal(error, representative);
  if (refused) return refused;
  if (error instanceof ApiError && error.code === "APPROVAL_INVALIDATED") {
    return APPROVAL_INVALIDATED_COPY;
  }
  if (error instanceof ApiError && error.code === "INVALID_TRANSITION") {
    return APPROVE_TRANSITION_COPY;
  }
  return describeOpsError(error, "승인하지 못했습니다.");
}

function describeWithdrawError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return "해당 계약을 찾을 수 없습니다. 계약 번호를 확인해 주세요.";
    if (error.code === "INVALID_TRANSITION") {
      return "첫 할인 결제가 이미 승인된 계약은 철회할 수 없습니다.";
    }
    if (error.code === "PAYMENT_VERIFYING") {
      return "결제가 진행 중이거나 결과를 확인하는 중이라 지금은 철회할 수 없습니다. 확인이 끝난 뒤 다시 시도해 주세요.";
    }
  }
  return describeOpsError(error, "계약을 철회하지 못했습니다.");
}

function FieldGroup({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1 text-caption font-semibold text-ink">{legend}</legend>
      {children}
    </fieldset>
  );
}

function ProposalForm({
  current,
  programCode,
}: {
  current: PaidPolicyView | null;
  programCode: string;
}) {
  const actions = usePaidPolicyActions();
  const canSoleDecide = useCanRepresentativeDecide(["BILLING"]);
  const [draft, setDraft] = useState<PaidPolicyDraft>(() => emptyPaidPolicyDraft(programCode));
  const [fieldError, setFieldError] = useState<string>();
  const [done, setDone] = useState<string | null>(null);

  function change(patch: Partial<PaidPolicyDraft>) {
    setDraft((prev) => ({ ...prev, ...patch }));
    setFieldError(undefined);
    setDone(null);
  }

  // 새 일정 예약 외의 조치는 지금 적용 중인 조건에서만 바꿀 수 있어 적용 중인 값을 먼저 채운다.
  function chooseAction(action: PaidPolicyAction) {
    if (action !== "SCHEDULE" && current) {
      const next = draftFromPolicy(current, action);
      setDraft({ ...next, effectiveDate: draft.effectiveDate, effectiveTime: draft.effectiveTime });
      setFieldError(undefined);
      setDone(null);
      return;
    }
    change({ action });
  }

  function togglePlan(code: (typeof PAID_PLAN_CODES)[number], checked: boolean) {
    change({
      plans: checked
        ? PAID_PLAN_CODES.filter((item) => item === code || draft.plans.includes(item))
        : draft.plans.filter((item) => item !== code),
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actions.propose.isPending) return;
    const parsed = toPaidPolicyRequest(draft);
    if (!parsed.ok) return setFieldError(parsed.message);
    setFieldError(undefined);
    setDone(null);
    try {
      const created = await actions.propose.mutateAsync(parsed.request);
      setDraft(emptyPaidPolicyDraft(programCode));
      setDone(
        canSoleDecide
          ? `${created.id}번 제안을 등록했습니다. 아래 기록에서 대표 단독 확정을 누르면 다른 운영자의 승인 없이 확정할 수 있습니다.`
          : `${created.id}번 제안을 등록했습니다. 다른 운영자(결제담당)의 승인 전에는 적용되지 않습니다.`,
      );
    } catch {
      // 사유는 아래 알림으로 보인다.
    }
  }

  const failure =
    actions.propose.error instanceof ApiError &&
    actions.propose.error.code === "UNSUPPORTED_PROMOTION_FREE_MONTHS"
      ? FREE_MONTHS_NOTICE
      : actions.propose.error
        ? describeOpsError(actions.propose.error, "정책 제안을 등록하지 못했습니다.")
        : fieldError;

  return (
    <Card
      title="정책 변경 제안"
      description={
        canSoleDecide
          ? "조건을 정해 제안합니다. 대표는 등록한 제안을 직접 확정할 수 있습니다. 제안 등록에는 5분 이내 재인증이 필요합니다."
          : "조건을 정해 제안하면 결제담당자가 같은 내용을 확인해 승인합니다. 제안 등록에는 5분 이내 재인증이 필요합니다."
      }
      tone="panel"
    >
      <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="조치"
            required
            value={draft.action}
            options={PAID_POLICY_ACTIONS.map((action) => ({
              value: action,
              label: PAID_POLICY_ACTION_NAMES[action],
            }))}
            onValueChange={(value) => chooseAction(value as PaidPolicyAction)}
          />
          <TextField
            label="프로그램 코드"
            size="form"
            required
            maxLength={40}
            hint="영문 대문자로 시작하는 대문자·숫자·밑줄 3~40자입니다."
            value={draft.programCode}
            onValueChange={(value) => change({ programCode: value })}
          />
          <DateTimeField
            label="적용 시작 날짜"
            kind="date"
            required
            value={draft.effectiveDate}
            onValueChange={(value) => change({ effectiveDate: value })}
          />
          <DateTimeField
            label="적용 시작 시각"
            kind="time"
            required
            value={draft.effectiveTime}
            onValueChange={(value) => change({ effectiveTime: value })}
          />
          <DateTimeField
            label="신청 시작 날짜"
            kind="date"
            required
            value={draft.startsDate}
            onValueChange={(value) => change({ startsDate: value })}
          />
          <DateTimeField
            label="신청 시작 시각"
            kind="time"
            required
            value={draft.startsTime}
            onValueChange={(value) => change({ startsTime: value })}
          />
          <DateTimeField
            label="신청 마감 날짜"
            kind="date"
            required
            value={draft.endsDate}
            onValueChange={(value) => change({ endsDate: value })}
          />
          <DateTimeField
            label="신청 마감 시각"
            kind="time"
            required
            value={draft.endsTime}
            onValueChange={(value) => change({ endsTime: value })}
          />
          <TextField
            label="첫 결제 할인율(%)"
            kind="number"
            size="form"
            required
            hint={`${DISCOUNT_MIN}~${DISCOUNT_MAX} 사이 정수입니다.`}
            value={draft.discountPercent}
            onValueChange={(value) => change({ discountPercent: value })}
          />
          <TextField
            label="첫 결제 뒤 무료 개월 수"
            kind="number"
            size="form"
            required
            hint={
              draft.action === "PAUSE" || draft.action === "END"
                ? `기존 정책의 값을 유지하세요 (${FREE_MONTHS_MIN}~${FREE_MONTHS_MAX}개월).`
                : FREE_MONTHS_NOTICE
            }
            value={draft.freeMonths}
            onValueChange={(value) => change({ freeMonths: value })}
          />
          <TextField
            label="정원"
            kind="number"
            size="form"
            hint={`${CAPACITY_MIN}~${CAPACITY_MAX} 사이입니다. 비우면 상한이 없습니다.`}
            value={draft.capacity}
            onValueChange={(value) => change({ capacity: value })}
          />
          <div aria-hidden="true" className="hidden sm:block" />
          <DateTimeField
            label="첫 결제 기한 날짜"
            kind="date"
            value={draft.deadlineDate}
            onValueChange={(value) => change({ deadlineDate: value })}
          />
          <DateTimeField
            label="첫 결제 기한 시각"
            kind="time"
            value={draft.deadlineTime}
            onValueChange={(value) => change({ deadlineTime: value })}
          />
        </div>
        <p className="text-caption text-ink-2">
          첫 결제 기한 날짜를 비우면 기한이 없습니다. 기한을 두면 신청 마감과 같거나 그 뒤여야
          합니다.
        </p>
        <FieldGroup legend="대상 요금제 (하나 이상)">
          <div className="flex flex-wrap gap-4">
            {PAID_PLAN_CODES.map((code) => (
              <Checkbox
                key={code}
                label={PAID_PLAN_NAMES[code]}
                checked={draft.plans.includes(code)}
                onCheckedChange={(checked) => togglePlan(code, checked)}
              />
            ))}
          </div>
        </FieldGroup>
        <FieldGroup legend="대상·공개 설정">
          <Checkbox
            label="특별 무료 혜택 대상 사무소는 신청할 수 없게 합니다"
            checked={draft.excludeSpecialTargets}
            onCheckedChange={(checked) => change({ excludeSpecialTargets: checked })}
          />
          <Checkbox
            label="고객 공개 화면에 이 프로모션을 보입니다"
            checked={draft.publicVisible}
            onCheckedChange={(checked) => change({ publicVisible: checked })}
          />
        </FieldGroup>
        <TextField
          label="내부 근거 코드"
          size="form"
          required
          hint="원문과 URL은 입력하지 않습니다. 영문·숫자로 시작하는 코드만 씁니다."
          maxLength={200}
          value={draft.evidenceReference}
          onValueChange={(value) => change({ evidenceReference: value })}
        />
        <TextField
          label="고객 공개 제목"
          size="form"
          hint={`비워 두면 제목 없이 공개합니다. 최대 ${PUBLIC_TITLE_MAX}자.`}
          maxLength={PUBLIC_TITLE_MAX}
          value={draft.publicTitle}
          onValueChange={(value) => change({ publicTitle: value })}
        />
        <TextAreaField
          label="고객 공개 설명"
          rows={3}
          hint={`최대 ${PUBLIC_DESCRIPTION_MAX}자.`}
          maxLength={PUBLIC_DESCRIPTION_MAX}
          value={draft.publicDescription}
          onValueChange={(value) => change({ publicDescription: value })}
        />
        <TextAreaField
          label="내부 설명"
          rows={3}
          hint={`운영자만 봅니다. 최대 ${INTERNAL_DESCRIPTION_MAX}자.`}
          maxLength={INTERNAL_DESCRIPTION_MAX}
          value={draft.internalDescription}
          onValueChange={(value) => change({ internalDescription: value })}
        />
        <p className="text-caption text-ink-2">
          날짜와 시각은 서울 시간입니다. {PAID_POLICY_ACTION_HINTS[draft.action]} 조건에 맞지 않는
          제안도 등록은 되지만 승인할 수 없고 철회할 수 없습니다. 실제 효력은 적용 시작 시각과 승인
          시각 중 늦은 때부터입니다.
        </p>
        {failure ? <FormAlert variant="notice">{failure}</FormAlert> : null}
        {done ? (
          <p role="status" className="text-caption text-ink-2">
            {done}
          </p>
        ) : null}
        <div>
          <Button type="submit" isLoading={actions.propose.isPending}>
            정책 변경 제안
          </Button>
        </div>
      </form>
    </Card>
  );
}

function IssuanceSummary({ policy }: { policy: PaidPolicyView }) {
  const issuance = usePaidIssuance(policy.id);
  if (issuance.isPending) {
    return <p className="text-caption text-ink-2">발급 현황을 불러오는 중입니다.</p>;
  }
  if (issuance.isError) {
    return (
      <p role="alert" className="text-caption text-danger">
        {describeOpsError(issuance.error, "발급 현황을 불러오지 못했습니다.")}
      </p>
    );
  }
  const value = issuance.data;
  return (
    <section aria-label="발급 현황" className="flex flex-col gap-2">
      <p className="text-caption font-semibold text-ink">
        발급 현황 ({value.policyId}번 개정 기준)
      </p>
      {value.unresolvedBenefitFailures > 0 ? (
        <FormAlert variant="notice">
          첫 결제는 됐지만 혜택 기록에 실패해 재대사를 기다리는 건이{" "}
          {value.unresolvedBenefitFailures}건 있습니다. 결제·환불·대사 화면에서 확인해 주세요.
        </FormAlert>
      ) : null}
      <DetailList
        layout="stacked"
        items={[
          { label: "정원", value: capacityText(value.capacity) },
          {
            label: "남은 정원",
            value:
              value.remainingCapacity === null || value.remainingCapacity === undefined
                ? "상한 없음"
                : `${value.remainingCapacity.toLocaleString("ko-KR")}곳`,
          },
          { label: "확정 계약", value: `${value.claimed}건` },
          { label: "첫 결제 완료", value: `${value.firstPaid}건` },
          { label: "첫 결제 대기", value: `${value.awaitingFirstPayment}건` },
          { label: "철회", value: `${value.withdrawn}건` },
          { label: "첫 결제 실제 결제액", value: formatKrw(value.firstPaymentRevenueWon) },
          { label: "첫 결제 할인액 합계", value: formatKrw(value.discountTotalWon) },
          { label: "무료 개월 정상가 합계", value: formatKrw(value.freeBenefitTotalWon) },
          { label: "정상가 갱신 결제액", value: formatKrw(value.normalRenewalRevenueWon) },
          {
            label: "요금제별 (확정 / 첫 결제)",
            value:
              value.plans.length === 0
                ? "없음"
                : value.plans
                    .map(
                      (plan) =>
                        `${paidPlanName(plan.planCode)} ${plan.claimed} / ${plan.firstPaid}`,
                    )
                    .join(", "),
            wide: true,
          },
        ]}
      />
    </section>
  );
}

function WithdrawCard() {
  const actions = usePaidPolicyActions();
  const [contractId, setContractId] = useState("");
  const [note, setNote] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const [confirming, setConfirming] = useState<{ contractId: string; note: string } | null>(null);
  const [result, setResult] = useState<ContractWithdrawal | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  function check() {
    const parsed = validWithdrawal(contractId, note);
    setResult(null);
    setFailure(null);
    if (!parsed.ok) return setFieldError(parsed.message);
    setFieldError(undefined);
    setConfirming({ contractId: parsed.contractId, note: parsed.note });
  }

  async function confirm() {
    const target = confirming;
    if (!target) return;
    setConfirming(null);
    try {
      const value = await actions.withdraw.mutateAsync(target);
      setResult(value);
      setContractId("");
      setNote("");
    } catch (error) {
      setFailure(describeWithdrawError(error));
    }
  }

  return (
    <Card
      title="계약 철회 (첫 결제 전)"
      description="첫 할인 결제가 승인되지 않았고 진행 중인 결제가 없는 계약만 운영자 결정으로 철회합니다. 철회하면 정원이 돌아오고 사무소는 기존 결제 경로로 돌아가며, 같은 사무소는 다시 신청할 수 없습니다. 5분 이내 재인증이 필요하고 감사 이력에 남습니다."
      tone="panel"
    >
      <div className="flex flex-col gap-4">
        <TextField
          label="계약 번호"
          size="form"
          required
          hint="대표 화면이나 고객 문의에서 확인한 계약 번호(UUID)를 입력합니다."
          maxLength={36}
          value={contractId}
          onValueChange={(value) => {
            setContractId(value);
            setFieldError(undefined);
          }}
        />
        <TextAreaField
          label="철회 사유"
          rows={3}
          required
          maxLength={WITHDRAW_NOTE_MAX}
          hint={`감사 이력에 남습니다. 최대 ${WITHDRAW_NOTE_MAX}자.`}
          value={note}
          onValueChange={(value) => {
            setNote(value);
            setFieldError(undefined);
          }}
        />
        {fieldError ? <FormAlert variant="notice">{fieldError}</FormAlert> : null}
        {failure ? (
          <p role="alert" className="text-caption text-danger">
            {failure}
          </p>
        ) : null}
        {result ? (
          <p role="status" className="text-caption text-ink-2">
            {result.newlyWithdrawn
              ? `사무소 ${result.officeId}의 계약을 철회했습니다. 철회 시각 ${formatSeoulDateTime(result.withdrawnAt)}.`
              : `이미 철회된 계약입니다. 철회 시각 ${formatSeoulDateTime(result.withdrawnAt)}.`}
          </p>
        ) : null}
        <div>
          <Button variant="outlined" isLoading={actions.withdraw.isPending} onClick={check}>
            계약 철회
          </Button>
        </div>
      </div>
      <ConfirmDialog
        isOpen={confirming !== null}
        title="계약 철회 확인"
        message={
          <span className="text-caption">
            계약 {confirming?.contractId}을 철회합니다. 미결제 청구서는 취소되고 되돌릴 수 없습니다.
          </span>
        }
        buttonSize="form"
        confirmLabel="계약 철회"
        onConfirm={() => void confirm()}
        onCancel={() => setConfirming(null)}
      />
    </Card>
  );
}

function PolicyBody() {
  const session = useOpsSession();
  const canPropose = useHasOpsRole(["OPS"]);
  const canApprove = useHasOpsRole(["BILLING"]);
  const representative = useIsRepresentative();
  const canSoleDecide = useCanRepresentativeDecide(["BILLING"]);
  const query = usePaidPolicies();
  const actions = usePaidPolicyActions();
  const [approving, setApproving] = useState<PaidPolicyView | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const data = query.data;
  const current = data?.current ?? null;
  const notOpen = query.isError && query.error instanceof ApiError && query.error.status === 404;
  const approvingOwn = approving !== null && approving.proposedByOperatorId === session.operatorId;

  async function confirmApprove() {
    const target = approving;
    if (!target) return;
    if (!canApplyFreeMonths(target.action, target.freeMonthsAfterFirstPayment)) {
      setApproving(null);
      setNotice({ tone: "error", text: FREE_MONTHS_NOTICE });
      return;
    }
    // 재인증이 필요하면 공통 재인증 대화상자가 열리므로 확인 창은 요청 전에 닫아 두 창이 겹치지 않게 한다.
    setApproving(null);
    setNotice(null);
    try {
      const approved = await actions.approve.mutateAsync({
        id: target.id,
        body: paidRequestFromPolicy(target),
      });
      const sole = isRepresentativeSoleApproval(approved);
      const later = Date.parse(approved.effectiveAt) > Date.now();
      setNotice({
        tone: "ok",
        text: `${approved.id}번 제안을 ${sole ? "대표 단독 확정" : "승인"}했습니다.${
          later ? " 적용 시작 시각부터 효력이 생깁니다." : ""
        }`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: describeApproveError(error, representative) });
    }
  }

  function statusBadge(row: PaidPolicyView) {
    if (row.status === "APPROVED") {
      return isRepresentativeSoleApproval(row) ? (
        <Badge tone="teal">승인 완료 · {REPRESENTATIVE_SOLE_LABEL}</Badge>
      ) : (
        <Badge tone="teal">승인 완료</Badge>
      );
    }
    // 대표가 본인 제안을 확정할 수 있으면 '다른 운영자 승인 대기'로 보이지 않게 한다.
    if (canSoleDecide && row.proposedByOperatorId === session.operatorId) {
      return <Badge tone="amber">확정 대기</Badge>;
    }
    return <Badge tone="gray">독립 승인 대기</Badge>;
  }

  function rowAction(row: PaidPolicyView) {
    if (row.status !== "PROPOSED") return null;
    if (!canApplyFreeMonths(row.action, row.freeMonthsAfterFirstPayment)) {
      return <span className="text-caption text-ink-2">{FREE_MONTHS_NOTICE}</span>;
    }
    const own = row.proposedByOperatorId === session.operatorId;
    if (row.proposedByOperatorId === null || row.proposedByOperatorId === undefined) {
      return (
        <span className="text-caption text-ink-2">제안자 기록이 없어 승인할 수 없습니다.</span>
      );
    }
    if (!canApprove) {
      return own ? (
        <span className="text-caption text-ink-2">결제담당의 승인이 필요합니다.</span>
      ) : null;
    }
    if (!own) {
      return (
        <Button
          variant="cancel"
          size="action"
          disabled={actions.approve.isPending}
          onClick={() => setApproving(row)}
          aria-label={`${row.id}번 제안 승인`}
        >
          승인
        </Button>
      );
    }
    if (canSoleDecide) {
      return (
        <Button
          size="action"
          disabled={actions.approve.isPending}
          onClick={() => setApproving(row)}
          aria-label={`${row.id}번 제안 ${REPRESENTATIVE_SOLE_LABEL}`}
        >
          {REPRESENTATIVE_SOLE_LABEL}
        </Button>
      );
    }
    return <span className="text-caption text-ink-2">다른 운영자의 승인이 필요합니다.</span>;
  }

  return (
    <>
      {notice ? (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          className={
            notice.tone === "error" ? "text-caption text-danger" : "text-caption text-ink-2"
          }
        >
          {notice.text}
        </p>
      ) : null}

      <Card
        title="지금 상태"
        description={
          query.isPending
            ? "정책을 불러오는 중입니다."
            : notOpen
              ? "출시 유료 프로모션 정책 기능이 아직 열려 있지 않습니다. 서버에 반영된 뒤에 사용할 수 있습니다."
              : query.isError
                ? "정책을 불러오지 못했습니다. 아래 기록에서 다시 시도해 주세요."
                : undefined
        }
        tone="panel"
      >
        {data ? (
          <div className="flex flex-col gap-4">
            <DetailList
              layout="stacked"
              items={[
                { label: "프로그램", value: data.programCode },
                {
                  label: "상태",
                  value: PAID_PROGRAM_STATUS_LABELS[data.currentStatus],
                  emphasis: true,
                },
                {
                  label: "남은 정원",
                  value:
                    data.remainingCapacity === null || data.remainingCapacity === undefined
                      ? "상한 없음"
                      : `${data.remainingCapacity.toLocaleString("ko-KR")}곳`,
                },
              ]}
            />
            {current ? (
              <>
                <p className="text-caption font-semibold text-ink">
                  지금 기준이 되는 개정 ({current.id}번)
                </p>
                <DetailList
                  layout="stacked"
                  items={[...terms(current), ...decisionItems(current)]}
                />
                <IssuanceSummary policy={current} />
              </>
            ) : (
              <p className="text-caption text-ink-2">승인되어 적용 중인 개정이 없습니다.</p>
            )}
          </div>
        ) : null}
      </Card>

      {representative ? (
        <p role="note" className="text-caption text-ink-2">
          {canSoleDecide
            ? REPRESENTATIVE_SOLE_NOTICE
            : "대표 단독 확정에는 결제담당 역할도 함께 필요합니다. 결제담당 역할이 없으면 다른 결제담당의 승인을 받아야 합니다."}
        </p>
      ) : null}

      {canPropose && data ? (
        <ProposalForm key={data.programCode} current={current} programCode={data.programCode} />
      ) : null}

      <DataTable<PaidPolicyView>
        caption="정책 개정 기록"
        rows={data?.revisions ?? []}
        totalCount={data?.revisions.length ?? 0}
        page={0}
        pageSize={100}
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        getRowId={(row) => String(row.id)}
        isLoading={query.isPending}
        errorMessage={
          notOpen
            ? "정책 기능이 아직 열려 있지 않아 기록이 없습니다."
            : query.isError
              ? describeOpsError(query.error, "정책 기록을 불러오지 못했습니다.")
              : undefined
        }
        onRetry={() => void query.refetch()}
        emptyMessage="정책 개정 기록이 없습니다."
        columns={[
          { key: "id", header: "번호", render: (row) => row.id },
          { key: "action", header: "조치", render: (row) => PAID_POLICY_ACTION_NAMES[row.action] },
          { key: "status", header: "상태", render: statusBadge },
          {
            key: "effectiveAt",
            header: "적용 시작",
            render: (row) => formatSeoulDateTime(row.effectiveAt),
          },
          {
            key: "window",
            header: "신청 기간",
            render: (row) =>
              `${formatSeoulDateTime(row.applicationStartsAt)} ~ ${formatSeoulDateTime(row.applicationEndsAt)}`,
          },
          {
            key: "benefit",
            header: "혜택",
            render: (row) =>
              `첫 결제 ${row.firstPaymentDiscountPercent}% 할인 · 무료 ${row.freeMonthsAfterFirstPayment}개월`,
          },
          {
            key: "plans",
            header: "요금제",
            render: (row) => row.eligiblePlanCodes.map(paidPlanName).join(", "),
          },
          { key: "capacity", header: "정원", render: (row) => capacityText(row.capacity) },
          {
            key: "people",
            header: "제안 / 승인",
            render: (row) =>
              `${operatorText(row.proposedByOperatorId)} / ${
                row.approvedAt ? operatorText(row.approvedByOperatorId) : "승인 전"
              }`,
          },
          { key: "actions", header: "관리", render: rowAction },
        ]}
      />

      {canApprove && data ? <WithdrawCard /> : null}

      <p className="text-caption text-ink-2">
        특별 무료 혜택의 신규 발급 중지·재개는{" "}
        <Link href="/ops/special-promotion-issuance" className="underline clickable-link">
          특별 혜택 발급 관리
        </Link>
        에서 처리합니다.
      </p>

      <ConfirmDialog
        isOpen={approving !== null}
        title={approvingOwn ? `${REPRESENTATIVE_SOLE_LABEL} 확인` : "정책 변경 승인 확인"}
        message={
          approving ? (
            <div className="flex flex-col gap-3 text-caption">
              <span>
                {approvingOwn
                  ? `본인이 제안한 내용을 아래와 똑같이 대표 단독으로 확정합니다. ${REPRESENTATIVE_SOLE_NOTICE}`
                  : "아래 내용과 똑같이 승인합니다. 승인 기록은 감사 이력에 남고, 승인에는 5분 이내 재인증이 필요합니다."}
              </span>
              <DetailList layout="stacked" items={terms(approving)} />
            </div>
          ) : null
        }
        buttonSize="form"
        confirmLabel={approvingOwn ? REPRESENTATIVE_SOLE_LABEL : "정책 승인"}
        onConfirm={() => void confirmApprove()}
        onCancel={() => setApproving(null)}
      />
    </>
  );
}

export function LaunchPaidPromotionScreen() {
  return (
    <OpsScreen
      title="출시 유료 프로모션 정책"
      description="첫 결제 할인과 이어지는 무료 개월의 신청 기간·조건을 제안하고 승인합니다. 계약 현황을 보고 첫 결제 전 계약을 철회합니다."
      descriptionSize="caption"
      roles={ROLES}
    >
      <PolicyBody />
    </OpsScreen>
  );
}
