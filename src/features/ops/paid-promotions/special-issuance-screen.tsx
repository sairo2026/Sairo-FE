"use client";

import Link from "next/link";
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
import { INTERNAL_DESCRIPTION_MAX } from "./launch-paid-promotion-api";
import {
  ISSUANCE_ACTIONS,
  ISSUANCE_ACTION_NAMES,
  emptyIssuanceDraft,
  issuanceRequestFromRevision,
  toIssuanceRequest,
  useSpecialIssuance,
  useSpecialIssuanceActions,
} from "./special-issuance-api";
import type { IssuanceAction, IssuanceDraft, IssuanceRevision } from "./special-issuance-api";

const ROLES = ["OPS", "BILLING"] as const;

function operatorText(id: number | null | undefined) {
  return id === null || id === undefined ? "기록 없음" : `운영자 ${id}`;
}

function describeApproveError(error: unknown, representative: boolean): string {
  const refused = representativeRefusal(error, representative);
  if (refused) return refused;
  if (error instanceof ApiError && error.code === "APPROVAL_INVALIDATED") {
    return "승인하려는 내용이 저장된 제안과 다르거나 제안한 운영자의 운영담당 권한이 더 이상 유효하지 않아 승인할 수 없습니다. 목록을 새로 확인해 주세요.";
  }
  if (error instanceof ApiError && error.code === "INVALID_TRANSITION") {
    return "이미 처리된 제안이거나 적용 시점의 발급 상태가 이미 같은 방향(중지 중에 중지, 진행 중에 재개)이라 승인할 수 없습니다.";
  }
  return describeOpsError(error, "승인하지 못했습니다.");
}

function ProposalForm({ paused }: { paused: boolean }) {
  const actions = useSpecialIssuanceActions();
  const canSoleDecide = useCanRepresentativeDecide(["BILLING"]);
  const [draft, setDraft] = useState<IssuanceDraft>(() => emptyIssuanceDraft(paused));
  const [fieldError, setFieldError] = useState<string>();
  const [done, setDone] = useState<string | null>(null);

  function change(patch: Partial<IssuanceDraft>) {
    setDraft((prev) => ({ ...prev, ...patch }));
    setFieldError(undefined);
    setDone(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actions.propose.isPending) return;
    const parsed = toIssuanceRequest(draft);
    if (!parsed.ok) return setFieldError(parsed.message);
    setFieldError(undefined);
    try {
      const created = await actions.propose.mutateAsync(parsed.request);
      setDraft(emptyIssuanceDraft(paused));
      setDone(
        canSoleDecide
          ? `${created.id}번 제안을 등록했습니다. 아래 기록에서 대표 단독 확정을 누르면 바로 확정할 수 있습니다.`
          : `${created.id}번 제안을 등록했습니다. 다른 운영자(결제담당)의 승인 전에는 적용되지 않습니다.`,
      );
    } catch {
      // 사유는 아래 알림으로 보인다.
    }
  }

  const failure = actions.propose.error
    ? describeOpsError(actions.propose.error, "제안을 등록하지 못했습니다.")
    : fieldError;

  return (
    <Card
      title="중지·재개 제안"
      description="제안 등록에는 5분 이내 재인증이 필요합니다."
      tone="panel"
    >
      <form onSubmit={(event) => void submit(event)} noValidate className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="조치"
            required
            value={draft.action}
            options={ISSUANCE_ACTIONS.map((action) => ({
              value: action,
              label: ISSUANCE_ACTION_NAMES[action],
            }))}
            onValueChange={(value) => change({ action: value as IssuanceAction })}
          />
          <div aria-hidden="true" className="hidden sm:block" />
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
        <TextAreaField
          label="내부 설명"
          rows={3}
          hint={`운영자만 봅니다. 최대 ${INTERNAL_DESCRIPTION_MAX}자.`}
          maxLength={INTERNAL_DESCRIPTION_MAX}
          value={draft.internalDescription}
          onValueChange={(value) => change({ internalDescription: value })}
        />
        <p className="text-caption text-ink-2">
          날짜와 시각은 서울 시간입니다. 적용 시점에 이미 같은 상태(중지 중에 중지, 진행 중에
          재개)이면 승인되지 않습니다.
        </p>
        {failure ? <FormAlert variant="notice">{failure}</FormAlert> : null}
        {done ? (
          <p role="status" className="text-caption text-ink-2">
            {done}
          </p>
        ) : null}
        <div>
          <Button type="submit" isLoading={actions.propose.isPending}>
            제안 등록
          </Button>
        </div>
      </form>
    </Card>
  );
}

function IssuanceBody() {
  const session = useOpsSession();
  const canPropose = useHasOpsRole(["OPS"]);
  const canApprove = useHasOpsRole(["BILLING"]);
  const representative = useIsRepresentative();
  const canSoleDecide = useCanRepresentativeDecide(["BILLING"]);
  const query = useSpecialIssuance();
  const actions = useSpecialIssuanceActions();
  const [approving, setApproving] = useState<IssuanceRevision | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const data = query.data;
  const notOpen = query.isError && query.error instanceof ApiError && query.error.status === 404;
  const approvingOwn = approving !== null && approving.proposedByOperatorId === session.operatorId;

  async function confirmApprove() {
    const target = approving;
    if (!target) return;
    setApproving(null);
    setNotice(null);
    try {
      const approved = await actions.approve.mutateAsync({
        id: target.id,
        body: issuanceRequestFromRevision(target),
      });
      setNotice({
        tone: "ok",
        text: `${approved.id}번 제안을 ${isRepresentativeSoleApproval(approved) ? "대표 단독 확정" : "승인"}했습니다.`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: describeApproveError(error, representative) });
    }
  }

  function statusBadge(row: IssuanceRevision) {
    if (row.approvedAt) {
      if (row.proposedByOperatorId === null || row.proposedByOperatorId === undefined) {
        return <Badge tone="teal">적용됨 · 시스템 기록</Badge>;
      }
      return isRepresentativeSoleApproval(row) ? (
        <Badge tone="teal">승인 완료 · {REPRESENTATIVE_SOLE_LABEL}</Badge>
      ) : (
        <Badge tone="teal">승인 완료</Badge>
      );
    }
    if (canSoleDecide && row.proposedByOperatorId === session.operatorId) {
      return <Badge tone="amber">확정 대기</Badge>;
    }
    return <Badge tone="gray">독립 승인 대기</Badge>;
  }

  function rowAction(row: IssuanceRevision) {
    if (row.approvedAt) return null;
    if (row.proposedByOperatorId === null || row.proposedByOperatorId === undefined) {
      return (
        <span className="text-caption text-ink-2">제안자 기록이 없어 승인할 수 없습니다.</span>
      );
    }
    const own = row.proposedByOperatorId === session.operatorId;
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
            ? "상태를 불러오는 중입니다."
            : notOpen
              ? "특별 혜택 발급 관리 기능이 아직 열려 있지 않습니다."
              : query.isError
                ? describeOpsError(query.error, "상태를 불러오지 못했습니다.")
                : undefined
        }
        tone="panel"
      >
        {data ? (
          <DetailList
            layout="stacked"
            items={[
              { label: "프로그램", value: data.programCode },
              {
                label: "신규 특별 대상 제안",
                value: data.paused ? "중지 중" : "받는 중",
                emphasis: true,
              },
            ]}
          />
        ) : null}
        {data?.paused ? (
          <p className="mt-3 text-caption text-ink-2">
            중지 중에는{" "}
            <Link href="/ops/launch-promotion-targets" className="underline clickable-link">
              출시 프로모션 특별 대상
            </Link>
            의 새 제안이 서버에서 거절됩니다. 이미 승인된 대상의 혜택은 그대로 유지됩니다.
          </p>
        ) : null}
      </Card>

      {representative ? (
        <p role="note" className="text-caption text-ink-2">
          {canSoleDecide
            ? REPRESENTATIVE_SOLE_NOTICE
            : "대표 단독 확정에는 결제담당 역할도 함께 필요합니다. 결제담당 역할이 없으면 다른 결제담당의 승인을 받아야 합니다."}
        </p>
      ) : null}

      {canPropose && data ? <ProposalForm key={String(data.paused)} paused={data.paused} /> : null}

      <DataTable<IssuanceRevision>
        caption="중지·재개 기록"
        rows={data?.revisions ?? []}
        totalCount={data?.revisions.length ?? 0}
        page={0}
        pageSize={100}
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        getRowId={(row) => String(row.id)}
        isLoading={query.isPending}
        errorMessage={
          query.isError ? describeOpsError(query.error, "기록을 불러오지 못했습니다.") : undefined
        }
        onRetry={() => void query.refetch()}
        emptyMessage="중지·재개 기록이 없습니다."
        columns={[
          { key: "id", header: "번호", render: (row) => row.id },
          { key: "action", header: "조치", render: (row) => ISSUANCE_ACTION_NAMES[row.action] },
          { key: "status", header: "상태", render: statusBadge },
          {
            key: "effectiveAt",
            header: "적용 시작",
            render: (row) => formatSeoulDateTime(row.effectiveAt),
          },
          { key: "evidence", header: "근거 코드", render: (row) => row.evidenceReference },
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

      <ConfirmDialog
        isOpen={approving !== null}
        title={approvingOwn ? `${REPRESENTATIVE_SOLE_LABEL} 확인` : "중지·재개 승인 확인"}
        message={
          approving ? (
            <div className="flex flex-col gap-3 text-caption">
              <span>
                {approvingOwn
                  ? `본인이 제안한 내용을 대표 단독으로 확정합니다. ${REPRESENTATIVE_SOLE_NOTICE}`
                  : "아래 내용과 똑같이 승인합니다. 승인에는 5분 이내 재인증이 필요하고 감사 이력에 남습니다."}
              </span>
              <DetailList
                layout="stacked"
                items={[
                  { label: "조치", value: ISSUANCE_ACTION_NAMES[approving.action], emphasis: true },
                  { label: "적용 시작", value: formatSeoulDateTime(approving.effectiveAt) },
                  { label: "내부 근거 코드", value: approving.evidenceReference },
                  {
                    label: "내부 설명",
                    value: approving.internalDescription ?? "없음",
                    wide: true,
                  },
                ]}
              />
            </div>
          ) : null
        }
        buttonSize="form"
        confirmLabel={approvingOwn ? REPRESENTATIVE_SOLE_LABEL : "승인"}
        onConfirm={() => void confirmApprove()}
        onCancel={() => setApproving(null)}
      />
    </>
  );
}

export function SpecialIssuanceScreen() {
  return (
    <OpsScreen
      title="특별 혜택 발급 관리"
      description="특별 무료 혜택의 신규 대상 제안을 중지하거나 재개합니다. 운영담당이 제안하고 결제담당이 승인합니다."
      descriptionSize="caption"
      roles={ROLES}
    >
      <IssuanceBody />
    </OpsScreen>
  );
}
