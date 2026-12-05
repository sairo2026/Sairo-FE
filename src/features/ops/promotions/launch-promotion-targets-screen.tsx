"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { usePublicLaunchOffer } from "@/features/billing/hooks/billing-queries";
import { ApiError } from "@/shared/api/client";
import { DetailList } from "@/shared/components/feedback/page-parts";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { TextField } from "@/shared/components/ui/text-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { OpsScreen } from "../components/common/ops-screen";
import { describeOpsError } from "../model/ops-errors";
import { useHasOpsRole } from "../model/ops-session";
import {
  readLaunchPromotionTarget,
  submitLaunchPromotionTarget,
  targetIdentity,
  type LaunchPromotionTarget,
  type TargetIdentity,
} from "./launch-promotion-targets-api";

const ROLES = ["OPS", "BILLING"] as const;
const OFFER_NAMES = { INTERVIEW: "인터뷰 사무소 · 6개월", OUTREACH: "별도 접촉 사무소 · 3개월" };
const EMPTY_IDENTITY: TargetIdentity = {
  registrationAuthority: "",
  realEstateLicenseNumber: "",
  offer: "INTERVIEW",
  evidenceReference: "",
};

function TargetForm() {
  const availability = usePublicLaunchOffer();
  const canPropose = useHasOpsRole(["OPS"]);
  const canApprove = useHasOpsRole(["BILLING"]);
  const [number, setNumber] = useState("");
  const [identity, setIdentity] = useState(EMPTY_IDENTITY);
  const [target, setTarget] = useState<LaunchPromotionTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const lookup = useMutation({ mutationFn: readLaunchPromotionTarget, onSuccess: setTarget });
  const submit = useMutation({
    mutationFn: ({ body, id }: { body: TargetIdentity; id?: number }) =>
      submitLaunchPromotionTarget(body, id),
    onSuccess: (result) => {
      setIdentity(EMPTY_IDENTITY);
      setNumber(String(result.id));
      setTarget(result);
    },
  });
  const busy = lookup.isPending || submit.isPending;
  const targetId = Number(number);
  const validId = Number.isSafeInteger(targetId) && targetId > 0;
  const canApproveTarget = canApprove && target?.status === "PROPOSED";

  function submitIdentity(approve: boolean) {
    lookup.reset();
    submit.reset();
    const parsed = targetIdentity.safeParse(identity);
    if (!parsed.success) {
      setError("등록 관청, 개설등록번호 및 영문·숫자로 시작하는 내부 근거 코드를 확인해 주세요.");
      return;
    }
    setError(null);
    if (approve && (!target || target.status !== "PROPOSED" || target.id !== targetId)) return;
    submit.mutate({ body: parsed.data, id: approve ? target?.id : undefined });
  }

  if (availability.isPending) {
    return (
      <p role="status" className="text-caption text-ink-2">
        출시 혜택 기능을 확인하는 중입니다.
      </p>
    );
  }
  if (!availability.data) {
    return (
      <Card
        title="특별 대상 등록 준비"
        description="현재 특별 대상 관리 서버가 연결되어 있지 않습니다."
        tone="panel"
      >
        <Button variant="neutral" size="action" onClick={() => void availability.refetch()}>
          다시 확인
        </Button>
      </Card>
    );
  }

  const caught = submit.error ?? lookup.error;
  const generalPromotion = availability.data.plannedGeneralPromotion;
  const failure =
    caught instanceof ApiError && caught.code === "APPROVAL_INVALIDATED"
      ? "입력한 사무소 정보와 근거 코드가 제안 기록과 일치하는지 확인해 주세요."
      : caught
        ? describeOpsError(caught)
        : error;

  return (
    <>
      <Card
        title="일반 출시 혜택"
        description={!generalPromotion ? "현재 공개 승인된 일반 출시 혜택이 없습니다." : undefined}
        tone="panel"
      >
        {generalPromotion ? (
          <DetailList
            layout="stacked"
            items={[
              {
                label: "가입 대상 시작일",
                value: generalPromotion.joinedFrom,
              },
              {
                label: "가입 대상 마감일",
                value: generalPromotion.joinedThrough,
                emphasis: true,
              },
              {
                label: "무료 이용 기간",
                value: `가입일 기준 ${generalPromotion.freeCalendarMonths}개월`,
              },
            ]}
          />
        ) : null}
      </Card>
      {failure ? <FormAlert variant="notice">{failure}</FormAlert> : null}
      <Card title="제안 상태 조회" tone="panel">
        <div className="flex flex-col items-start gap-4">
          <TextField
            label="제안 번호"
            kind="number"
            size="form"
            className="w-full"
            hint={!validId ? "제안 번호를 입력하면 조회할 수 있습니다." : undefined}
            value={number}
            disabled={busy}
            onValueChange={(value) => {
              setNumber(value);
              setTarget(null);
            }}
          />
          <Button
            variant="neutral"
            size="action"
            disabled={!validId || busy}
            onClick={() => {
              setError(null);
              submit.reset();
              lookup.mutate(targetId);
            }}
          >
            조회
          </Button>
          {target ? (
            <DetailList
              layout="stacked"
              items={[
                { label: "제안 번호", value: target.id },
                { label: "혜택", value: OFFER_NAMES[target.offer] },
                { label: "정책 버전", value: target.policyVersion },
                {
                  label: "상태",
                  value: target.status === "APPROVED" ? "승인 완료" : "독립 승인 대기",
                  emphasis: true,
                },
                { label: "제안 시각", value: formatSeoulDateTime(target.proposedAt) },
                {
                  label: "승인 시각",
                  value: target.approvedAt ? formatSeoulDateTime(target.approvedAt) : null,
                },
              ]}
            />
          ) : null}
        </div>
      </Card>
      {canPropose || canApproveTarget ? (
        <Card
          title="정식 식별 정보 확인"
          description="확인한 사무소 정보와 내부 근거 코드를 입력합니다."
          tone="panel"
        >
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label="등록 관청"
                size="form"
                required
                value={identity.registrationAuthority}
                maxLength={100}
                onValueChange={(registrationAuthority) =>
                  setIdentity({ ...identity, registrationAuthority })
                }
              />
              <TextField
                label="개설등록번호"
                size="form"
                required
                value={identity.realEstateLicenseNumber}
                maxLength={30}
                onValueChange={(realEstateLicenseNumber) =>
                  setIdentity({ ...identity, realEstateLicenseNumber })
                }
              />
            </div>
            <label className="flex flex-col gap-2 text-caption font-semibold text-ink">
              <span>
                혜택 유형
                <span aria-hidden="true" className="ml-1 text-status-error">
                  *
                </span>
              </span>
              <select
                className="min-h-12 rounded-control border border-control bg-white px-4 text-body font-normal"
                required
                value={identity.offer}
                onChange={(event) =>
                  setIdentity({
                    ...identity,
                    offer: event.target.value === "OUTREACH" ? "OUTREACH" : "INTERVIEW",
                  })
                }
              >
                <option value="INTERVIEW">{OFFER_NAMES.INTERVIEW}</option>
                <option value="OUTREACH">{OFFER_NAMES.OUTREACH}</option>
              </select>
            </label>
            <TextField
              label="내부 근거 코드"
              size="form"
              required
              hint="원문과 URL은 입력하지 않습니다."
              value={identity.evidenceReference}
              maxLength={200}
              onValueChange={(evidenceReference) => setIdentity({ ...identity, evidenceReference })}
            />
            <div className="flex flex-wrap gap-2">
              {canPropose ? (
                <Button
                  variant={canApproveTarget ? "outlined" : "submit"}
                  size={canApproveTarget ? "action" : "form"}
                  disabled={busy}
                  onClick={() => submitIdentity(false)}
                >
                  특별 대상 제안
                </Button>
              ) : null}
              {canApproveTarget ? (
                <Button size="form" disabled={busy} onClick={() => setConfirming(true)}>
                  별도 승인
                </Button>
              ) : null}
            </div>
          </div>
        </Card>
      ) : null}
      <ConfirmDialog
        isOpen={confirming}
        title="특별 대상 승인 확인"
        message={
          <span className="text-caption">
            다른 운영자가 제안한 기록만 승인할 수 있습니다. 승인 기록은 감사 로그에 남습니다.
          </span>
        }
        buttonSize="form"
        confirmLabel="특별 대상 승인"
        onConfirm={() => {
          setConfirming(false);
          submitIdentity(true);
        }}
        onCancel={() => setConfirming(false)}
      />
    </>
  );
}

export function LaunchPromotionTargetsScreen() {
  return (
    <OpsScreen
      title="출시 프로모션 특별 대상"
      description="정식 사무소 식별 근거를 확인하고 다른 담당자의 승인을 기록합니다."
      descriptionSize="caption"
      roles={ROLES}
    >
      <TargetForm />
    </OpsScreen>
  );
}
