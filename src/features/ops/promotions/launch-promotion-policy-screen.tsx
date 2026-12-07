"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "@/shared/api/client";
import { DetailList } from "@/shared/components/feedback/page-parts";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { DataTable } from "@/shared/components/ui/data-table";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { SelectField } from "@/shared/components/ui/select-field";
import { TextAreaField } from "@/shared/components/ui/textarea-field";
import { TextField } from "@/shared/components/ui/text-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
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
  EMPTY_POLICY_DRAFT,
  FREE_MONTHS_MAX,
  FREE_MONTHS_MIN,
  INTERNAL_DESCRIPTION_MAX,
  POLICY_ACTIONS,
  POLICY_ACTION_NAMES,
  PUBLIC_DESCRIPTION_MAX,
  PUBLIC_TITLE_MAX,
  copyFieldsFromPolicy,
  requestFromPolicy,
  toPolicyRequest,
  useLaunchPromotionIssuance,
  useLaunchPromotionPolicies,
  useLaunchPromotionPolicyActions,
} from "./launch-promotion-policy-api";
import type { PolicyAction, PolicyDraft, PolicyView } from "./launch-promotion-policy-api";

const ROLES = ["OPS", "BILLING"] as const;

/** 승인하는 사람이 줄바꿈까지 그대로 확인하도록 줄을 살리고 긴 글이 칸을 넘지 않게 한다. */
function multiline(text: string | null | undefined) {
  if (text === null || text === undefined) return "없음";
  return <span className="whitespace-pre-line break-words">{text}</span>;
}

function terms(view: PolicyView) {
  return [
    { label: "조치", value: POLICY_ACTION_NAMES[view.action], emphasis: true },
    { label: "적용 시작", value: formatSeoulDateTime(view.effectiveAt) },
    { label: "가입 대상 시작일", value: view.joinedFrom },
    { label: "가입 대상 마감일", value: view.joinedThrough },
    { label: "무료 이용 기간", value: `가입일 기준 ${view.freeCalendarMonths}개월` },
    { label: "내부 근거 코드", value: view.evidenceReference },
    { label: "고객 공개 제목", value: view.publicTitle ?? "없음" },
    { label: "고객 공개 설명", value: multiline(view.publicDescription), wide: true },
    {
      label: "내부 설명 (고객에게 보이지 않음)",
      value: multiline(view.internalDescription),
      wide: true,
    },
    {
      label: "일반 혜택 정원",
      value:
        view.capacity === null || view.capacity === undefined ? "상한 없음" : `${view.capacity}곳`,
    },
  ];
}

/** 지금 적용 중인 정책이 멈춘 상태인지는 마지막으로 승인된 조치로만 알 수 있어 그 경우만 풀어 쓴다. */
function currentItems(view: PolicyView) {
  const state = view.action === "PAUSE" ? "일시 중지 중" : view.action === "END" ? "종료됨" : null;
  return state ? [{ label: "상태", value: state, emphasis: true }, ...terms(view)] : terms(view);
}

/** 서버가 조치마다 받아 주는 조건. 제안은 조건이 어긋나도 등록되지만 승인 단계에서 서버가 거절하고 제안을 철회할 수 없어서 미리 알려 준다. */
const ACTION_HINT: Record<PolicyAction, string> = {
  SCHEDULE:
    "적용 중인 정책이 없거나, 이전 정책이 종료됐거나, 이전 정책의 가입 마감일이 지난 뒤에만 새 정책을 예약할 수 있습니다.",
  PAUSE: "적용 중인 정책과 같은 가입 기간·무료 개월로만 일시 중지할 수 있습니다.",
  RESUME: "일시 중지된 정책과 같은 가입 기간·무료 개월로만 재개할 수 있습니다.",
  END: "적용 중인 정책과 같은 가입 기간·무료 개월로만 종료할 수 있습니다.",
  EXTEND:
    "적용 중인 정책에서 가입 대상 마감일만 이전보다 뒤로 미룰 수 있습니다. 시작일과 무료 개월은 그대로 둡니다.",
};

const APPROVAL_INVALIDATED_COPY =
  "승인하려는 내용이 저장된 제안과 일치하지 않거나, 이미 처리된 제안이거나, 제안한 운영자의 운영담당 권한이 더 이상 유효하지 않아 승인할 수 없습니다. 목록을 새로 확인해 주세요. 계속 승인되지 않으면 운영담당이 같은 내용으로 다시 제안해야 합니다.";

function PolicyForm({ current }: { current: PolicyView | null }) {
  const actions = useLaunchPromotionPolicyActions();
  const canSoleDecide = useCanRepresentativeDecide(["BILLING"]);
  const issuance = useLaunchPromotionIssuance(current?.id);
  const [draft, setDraft] = useState<PolicyDraft>(EMPTY_POLICY_DRAFT);
  const [fieldError, setFieldError] = useState<string>();
  const [done, setDone] = useState<string | null>(null);

  function change(patch: Partial<PolicyDraft>) {
    setDraft((prev) => ({ ...prev, ...patch }));
    setFieldError(undefined);
    setDone(null);
  }

  // 중지·재개·종료·연장은 지금 적용 중인 조건에서만 바꿀 수 있어 적용 중인 값을 먼저 채운다.
  function chooseAction(action: PolicyAction) {
    if (action !== "SCHEDULE" && current) {
      change({
        action,
        joinedFrom: current.joinedFrom,
        joinedThrough: current.joinedThrough,
        freeCalendarMonths: String(current.freeCalendarMonths),
        ...copyFieldsFromPolicy(current),
      });
      return;
    }
    change({ action });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actions.propose.isPending) return;
    const parsed = toPolicyRequest(draft);
    if (!parsed.ok) return setFieldError(parsed.message);
    setFieldError(undefined);
    setDone(null);
    try {
      const created = await actions.propose.mutateAsync(parsed.request);
      setDraft(EMPTY_POLICY_DRAFT);
      setDone(
        canSoleDecide
          ? `${created.id}번 제안을 등록했습니다. 아래 기록에서 대표 단독 확정을 누르면 다른 담당자의 승인 없이 확정할 수 있습니다.`
          : `${created.id}번 제안을 등록했습니다. 다른 담당자의 승인 전에는 적용되지 않습니다.`,
      );
    } catch {
      // 사유는 아래 알림으로 보인다.
    }
  }

  const failure = actions.propose.error
    ? describeOpsError(actions.propose.error, "정책 제안을 등록하지 못했습니다.")
    : fieldError;

  return (
    <Card
      title="정책 변경 제안"
      description="조건을 정해 제안하면 결제담당자가 같은 내용을 확인해 승인합니다. 제안 등록에는 5분 이내 재인증이 필요합니다."
      tone="panel"
    >
      <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="조치"
            required
            value={draft.action}
            options={POLICY_ACTIONS.map((action) => ({
              value: action,
              label: POLICY_ACTION_NAMES[action],
            }))}
            onValueChange={(value) => chooseAction(value as PolicyAction)}
          />
          <TextField
            label="무료 이용 개월 수"
            kind="number"
            size="form"
            required
            hint={`${FREE_MONTHS_MIN}~${FREE_MONTHS_MAX} 사이, 가입일 기준으로 셉니다.`}
            value={draft.freeCalendarMonths}
            onValueChange={(value) => change({ freeCalendarMonths: value })}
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
            label="가입 대상 시작일"
            kind="date"
            required
            value={draft.joinedFrom}
            onValueChange={(value) => change({ joinedFrom: value })}
          />
          <DateTimeField
            label="가입 대상 마감일"
            kind="date"
            required
            value={draft.joinedThrough}
            onValueChange={(value) => change({ joinedThrough: value })}
          />
        </div>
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
          hint={`고객에게 공개되는 제목입니다. 비워 두면 공개하지 않습니다. 승인된 뒤에는 바꿀 수 없습니다. 최대 ${PUBLIC_TITLE_MAX}자.`}
          maxLength={PUBLIC_TITLE_MAX}
          value={draft.publicTitle}
          onValueChange={(value) => change({ publicTitle: value })}
        />
        <TextAreaField
          label="고객 공개 설명"
          rows={3}
          hint={`고객에게 공개되는 설명입니다. 비워 두면 공개하지 않습니다. 최대 ${PUBLIC_DESCRIPTION_MAX}자.`}
          maxLength={PUBLIC_DESCRIPTION_MAX}
          value={draft.publicDescription}
          onValueChange={(value) => change({ publicDescription: value })}
        />
        <TextAreaField
          label="내부 설명"
          rows={3}
          hint={`운영자만 봅니다. 고객 응답에는 나가지 않습니다. 최대 ${INTERNAL_DESCRIPTION_MAX}자.`}
          maxLength={INTERNAL_DESCRIPTION_MAX}
          value={draft.internalDescription}
          onValueChange={(value) => change({ internalDescription: value })}
        />
        <TextField
          label="일반 혜택 정원"
          kind="number"
          size="form"
          hint={`이 개정 하나를 근거로 일반 혜택에 기록할 수 있는 사무소 수의 상한입니다(${CAPACITY_MIN}~${CAPACITY_MAX}). 개정마다 따로 세고, 비우면 상한이 없습니다. 이미 기록된 사무소의 혜택은 줄이지 않습니다.`}
          value={draft.capacity}
          onValueChange={(value) => change({ capacity: value })}
        />
        {draft.capacity.trim() !== "" &&
        (draft.action === "RESUME" || draft.action === "EXTEND") ? (
          <p role="note" className="text-caption text-ink-2">
            정원은 개정마다 새로 셉니다. 이전 개정에서 이미 받은 사무소는 이 개정의 정원에 포함되지
            않습니다.
            {issuance.data && current && current.action !== "PAUSE" && current.action !== "END"
              ? ` 지금 적용 중인 ${current.id}번 개정(${POLICY_ACTION_NAMES[current.action]})에는 ${issuance.data.recorded}곳이 기록되어 있습니다.`
              : ""}{" "}
            지금 정원을 그대로 두면 이 개정에서 그만큼 더 받을 수 있게 되니, 필요하면 이미 받은
            사무소 수를 고려해 바꿔 주세요.
          </p>
        ) : null}
        <p className="text-caption text-ink-2">
          날짜와 시각은 서울 시간입니다. {ACTION_HINT[draft.action]} 조건에 맞지 않는 제안도 등록은
          되지만 승인할 수 없고 철회할 수 없습니다.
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

/** 승인된 개정 하나 기준으로 일반 혜택에 기록된 사무소 수. 조회에 실패해도 정책 화면은 그대로 쓴다. */
function IssuanceSummary({ policy }: { policy: PolicyView }) {
  const issuance = useLaunchPromotionIssuance(policy.id);
  // 서버는 시작 예약·재개·연장 개정에서만 일반 혜택을 기록하므로 중지·종료 상태에서는 남은 정원이 의미가 없다.
  const closed = policy.action === "PAUSE" || policy.action === "END";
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
      <p className="text-caption font-semibold text-ink">발급 현황 (이 개정 기준, 일반 혜택만)</p>
      {closed ? (
        <p role="note" className="text-caption text-ink-2">
          지금 적용 중인 개정이 {POLICY_ACTION_NAMES[policy.action]} 조치라서 이 개정으로는 새 일반
          혜택이 기록되지 않습니다. 아래는 이 개정 기준의 기존 기록입니다.
        </p>
      ) : null}
      <DetailList
        layout="stacked"
        items={[
          {
            label: "정원",
            value:
              value.capacity === null || value.capacity === undefined
                ? "상한 없음"
                : `${value.capacity}곳`,
          },
          ...(closed
            ? []
            : [
                {
                  label: "남은 정원",
                  value:
                    value.remainingCapacity === null || value.remainingCapacity === undefined
                      ? "해당 없음"
                      : `${value.remainingCapacity}곳`,
                },
              ]),
          { label: "기록된 사무소", value: `${value.recorded}곳` },
          { label: "활성화된 사무소", value: `${value.activated}곳` },
          { label: "무료 이용권 발급", value: `${value.trialsIssued}곳` },
        ]}
      />
    </section>
  );
}

function PolicyBody() {
  const session = useOpsSession();
  const canPropose = useHasOpsRole(["OPS"]);
  const canApprove = useHasOpsRole(["BILLING"]);
  const representative = useIsRepresentative();
  const canSoleDecide = useCanRepresentativeDecide(["BILLING"]);
  const query = useLaunchPromotionPolicies();
  const actions = useLaunchPromotionPolicyActions();
  const [approving, setApproving] = useState<PolicyView | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const data = query.data;
  const current = data?.current ?? null;
  const approvingOwn = approving !== null && approving.proposedByOperatorId === session.operatorId;

  async function confirmApprove() {
    const target = approving;
    if (!target) return;
    // 재인증이 필요하면 공통 재인증 대화상자가 열리므로 확인 창은 요청 전에 닫아 두 창이 겹치지 않게 한다.
    setApproving(null);
    setNotice(null);
    try {
      const approved = await actions.approve.mutateAsync({
        id: target.id,
        body: requestFromPolicy(target),
      });
      setNotice({
        tone: "ok",
        text: isRepresentativeSoleApproval(approved)
          ? `${target.id}번 제안을 대표 단독 확정했습니다.`
          : `${target.id}번 제안을 승인했습니다.`,
      });
    } catch (error) {
      setNotice({
        tone: "error",
        text:
          representativeRefusal(error, representative) ??
          (error instanceof ApiError && error.code === "APPROVAL_INVALIDATED"
            ? APPROVAL_INVALIDATED_COPY
            : describeOpsError(error, "승인하지 못했습니다.")),
      });
    }
  }

  function rowAction(row: PolicyView) {
    if (!canApprove || row.status !== "PROPOSED") return null;
    if (row.proposedByOperatorId !== session.operatorId) {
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
    // 본인 제안: 대표면 대표 단독 확정, 아니면 기존대로 다른 운영자의 승인이 필요하다.
    return canSoleDecide ? (
      <Button
        size="action"
        disabled={actions.approve.isPending}
        onClick={() => setApproving(row)}
        aria-label={`${row.id}번 제안 ${REPRESENTATIVE_SOLE_LABEL}`}
      >
        {REPRESENTATIVE_SOLE_LABEL}
      </Button>
    ) : (
      <span className="text-caption text-ink-2">다른 운영자의 승인이 필요합니다.</span>
    );
  }

  // 서버가 이 기능을 아직 열지 않았으면(404) 오류가 아니라 준비 전임을 알리고 제안 폼도 열지 않는다.
  const notOpen = query.isError && query.error instanceof ApiError && query.error.status === 404;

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
        title="지금 적용 중인 정책"
        description={
          query.isPending
            ? "정책을 불러오는 중입니다."
            : notOpen
              ? "출시 프로모션 정책 기능이 아직 열려 있지 않습니다. 서버에 반영된 뒤에 사용할 수 있습니다."
              : query.isError
                ? "정책을 불러오지 못했습니다. 아래 기록에서 다시 시도해 주세요."
                : current
                  ? undefined
                  : "승인되어 적용 중인 일반 출시 혜택 정책이 없습니다."
        }
        tone="panel"
      >
        {current ? (
          <div className="flex flex-col gap-4">
            <DetailList layout="stacked" items={currentItems(current)} />
            <IssuanceSummary policy={current} />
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

      {canPropose && data ? <PolicyForm current={current} /> : null}

      <DataTable<PolicyView>
        caption="정책 변경 기록"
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
        emptyMessage="정책 변경 기록이 없습니다."
        columns={[
          { key: "id", header: "번호", render: (row) => row.id },
          { key: "action", header: "조치", render: (row) => POLICY_ACTION_NAMES[row.action] },
          {
            key: "status",
            header: "상태",
            render: (row) =>
              row.status === "APPROVED" ? (
                <Badge tone="teal">
                  {isRepresentativeSoleApproval(row)
                    ? `승인 완료 · ${REPRESENTATIVE_SOLE_LABEL}`
                    : "승인 완료"}
                </Badge>
              ) : canSoleDecide && row.proposedByOperatorId === session.operatorId ? (
                <Badge tone="amber">확정 대기</Badge>
              ) : (
                <Badge tone="gray">독립 승인 대기</Badge>
              ),
          },
          {
            key: "effectiveAt",
            header: "적용 시작",
            render: (row) => formatSeoulDateTime(row.effectiveAt),
          },
          {
            key: "joined",
            header: "가입 대상",
            render: (row) => `${row.joinedFrom} ~ ${row.joinedThrough}`,
          },
          {
            key: "months",
            header: "무료 기간",
            render: (row) => `${row.freeCalendarMonths}개월`,
          },
          { key: "evidenceReference", header: "근거 코드", render: (row) => row.evidenceReference },
          {
            key: "capacity",
            header: "정원",
            render: (row) =>
              row.capacity === null || row.capacity === undefined
                ? "상한 없음"
                : `${row.capacity}곳`,
          },
          {
            key: "actions",
            header: "관리",
            render: rowAction,
          },
        ]}
      />

      <ConfirmDialog
        isOpen={approving !== null}
        title={approvingOwn ? `${REPRESENTATIVE_SOLE_LABEL} 확인` : "정책 변경 승인 확인"}
        message={
          approving ? (
            <div className="flex flex-col gap-3 text-caption">
              <span>
                {approvingOwn
                  ? `본인이 제안한 내용을 아래와 똑같이 대표 단독으로 확정합니다. ${REPRESENTATIVE_SOLE_NOTICE}`
                  : "아래 내용과 똑같이 승인합니다. 다른 운영자가 제안한 기록만 승인할 수 있고, 승인 기록은 감사 로그에 남습니다. 승인에는 5분 이내 재인증이 필요합니다."}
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

export function LaunchPromotionPolicyScreen() {
  return (
    <OpsScreen
      title="출시 프로모션 정책"
      description="일반 출시 혜택의 시작·중지·재개·종료·가입 마감 연장을 제안하고 다른 담당자가 승인합니다."
      descriptionSize="caption"
      roles={ROLES}
    >
      <PolicyBody />
    </OpsScreen>
  );
}
