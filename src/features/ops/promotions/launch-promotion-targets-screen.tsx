"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { usePublicLaunchOffer } from "@/features/billing/hooks/billing-queries";
import { ApiError } from "@/shared/api/client";
import { DetailList, TextLink } from "@/shared/components/feedback/page-parts";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { TextField } from "@/shared/components/ui/text-field";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { OpsScreen } from "../components/common/ops-screen";
import { describeOpsError } from "../model/ops-errors";
import { useHasOpsRole } from "../model/ops-session";
import { useSpecialIssuance } from "../paid-promotions/special-issuance-api";
import {
  REPRESENTATIVE_SOLE_LABEL,
  REPRESENTATIVE_SOLE_NOTICE,
  representativeRefusal,
  useCanRepresentativeDecide,
  useIsRepresentative,
} from "../model/representative";
import {
  readLaunchPromotionTarget,
  submitLaunchPromotionTarget,
  targetIdentity,
  type LaunchPromotionTarget,
  type TargetIdentity,
  type TargetSubmission,
} from "./launch-promotion-targets-api";

const ROLES = ["OPS", "BILLING"] as const;
const OFFER_NAMES = { INTERVIEW: "인터뷰 사무소", OUTREACH: "별도 접촉 사무소" };
const EMPTY_IDENTITY: TargetIdentity = {
  registrationAuthority: "",
  realEstateLicenseNumber: "",
  offer: "INTERVIEW",
  evidenceReference: "",
};

function TargetForm() {
  const availability = usePublicLaunchOffer();
  const issuance = useSpecialIssuance();
  const isOperations = useHasOpsRole(["OPS"]);
  const issuancePaused = issuance.data?.paused === true;
  const legacyIssuance = issuance.error instanceof ApiError && issuance.error.status === 404;
  const canPropose =
    isOperations && ((issuance.isSuccess && !issuance.data.paused) || legacyIssuance);
  const canApprove = useHasOpsRole(["BILLING"]);
  // 이 화면의 응답에는 제안자가 없어 본인 제안인지 알 수 없다. 대표면 승인 버튼에서 대표 단독 확정도 가능하다고 알리고 판단은 서버에 맡긴다.
  const representative = useIsRepresentative();
  const canSoleDecide = useCanRepresentativeDecide(["BILLING"]);
  const [number, setNumber] = useState("");
  const [identity, setIdentity] = useState(EMPTY_IDENTITY);
  const [target, setTarget] = useState<LaunchPromotionTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"approve" | "reconfirm" | null>(null);

  const lookup = useMutation({ mutationFn: readLaunchPromotionTarget, onSuccess: setTarget });
  const submit = useMutation({
    mutationFn: ({
      body,
      submission,
      id,
    }: {
      body: TargetIdentity;
      submission: TargetSubmission;
      id?: number;
    }) => submitLaunchPromotionTarget(body, submission, id),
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
  // 이전 제안자의 운영담당 역할이 회수된 제안은 다른 운영담당이 같은 내용을 다시 확인해 새 제안자가 된다. 서버가 가능한 경우만 받는다.
  const canReconfirmTarget =
    isOperations && target?.status === "PROPOSED" && target.id === targetId;

  function submitIdentity(submission: TargetSubmission) {
    if (submission === "propose" && !canPropose) return;
    lookup.reset();
    submit.reset();
    const parsed = targetIdentity.safeParse(identity);
    if (!parsed.success) {
      setError("등록 관청, 개설등록번호 및 영문·숫자로 시작하는 내부 근거 코드를 확인해 주세요.");
      return;
    }
    setError(null);
    if (
      submission !== "propose" &&
      (!target || target.status !== "PROPOSED" || target.id !== targetId)
    ) {
      return;
    }
    submit.mutate({
      body: parsed.data,
      submission,
      id: submission === "propose" ? undefined : target?.id,
    });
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
    (submit.error ? representativeRefusal(submit.error, representative) : null) ??
    (caught instanceof ApiError && caught.code === "APPROVAL_INVALIDATED"
      ? "입력한 사무소 정보와 근거 코드가 제안 기록과 일치하는지 확인해 주세요."
      : caught instanceof ApiError &&
          caught.status === 404 &&
          submit.error === caught &&
          submit.variables?.submission === "reconfirm"
        ? "대상이 없거나 서버가 아직 제안 재확인을 지원하지 않습니다. 서버에 반영된 뒤에 다시 시도해 주세요."
        : caught
          ? describeOpsError(caught)
          : error);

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
      {issuancePaused ? (
        <FormAlert variant="notice">
          특별 무료 혜택의 신규 제안이 일시 중지되었습니다. 기존 제안의 조회와 처리는 계속할 수
          있습니다. <TextLink href="/ops/special-promotion-issuance">발급 상태 확인</TextLink>
        </FormAlert>
      ) : issuance.isError && !legacyIssuance && isOperations ? (
        <FormAlert variant="notice">
          신규 제안 가능 여부를 확인하지 못했습니다.{" "}
          <button
            className="font-semibold underline"
            type="button"
            onClick={() => void issuance.refetch()}
          >
            발급 상태 다시 확인
          </button>
        </FormAlert>
      ) : null}
      {failure ? <FormAlert variant="notice">{failure}</FormAlert> : null}
      {submit.isSuccess && submit.variables.submission === "reconfirm" ? (
        <p role="status" className="text-caption text-ink-2">
          제안을 재확인했습니다. 이제 다른 결제담당자가 별도 승인할 수 있습니다.
        </p>
      ) : null}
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
                  value:
                    target.status === "APPROVED"
                      ? "승인 완료"
                      : canSoleDecide
                        ? "승인 대기 (대표 단독 확정 가능)"
                        : "독립 승인 대기",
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
      {canPropose || canApproveTarget || canReconfirmTarget ? (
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
                  variant={canApproveTarget || canReconfirmTarget ? "outlined" : "submit"}
                  size={canApproveTarget || canReconfirmTarget ? "action" : "form"}
                  disabled={busy}
                  onClick={() => submitIdentity("propose")}
                >
                  특별 대상 제안
                </Button>
              ) : null}
              {canReconfirmTarget ? (
                <Button
                  variant="outlined"
                  size="action"
                  disabled={busy}
                  onClick={() => setConfirming("reconfirm")}
                >
                  제안 재확인
                </Button>
              ) : null}
              {canApproveTarget ? (
                <Button size="form" disabled={busy} onClick={() => setConfirming("approve")}>
                  {canSoleDecide ? `승인·${REPRESENTATIVE_SOLE_LABEL}` : "별도 승인"}
                </Button>
              ) : null}
            </div>
          </div>
        </Card>
      ) : null}
      <ConfirmDialog
        isOpen={confirming !== null}
        title={confirming === "reconfirm" ? "제안 재확인" : "특별 대상 승인 확인"}
        message={
          <span className="text-caption">
            {confirming === "reconfirm"
              ? "이전 제안자의 운영담당 역할이 회수되어 승인할 수 없는 제안만 다시 확인할 수 있습니다. 확인한 내용이 제안 기록과 같아야 하고, 재확인한 운영자가 새 제안자가 됩니다. 재확인 기록은 감사 로그에 남습니다."
              : canSoleDecide
                ? `다른 운영자가 제안한 기록은 일반 승인으로, 본인이 제안한 기록은 대표 단독 확정으로 처리됩니다. ${REPRESENTATIVE_SOLE_NOTICE}`
                : "다른 운영자가 제안한 기록만 승인할 수 있습니다. 승인 기록은 감사 로그에 남습니다."}
          </span>
        }
        buttonSize="form"
        confirmLabel={confirming === "reconfirm" ? "제안 재확인" : "특별 대상 승인"}
        onConfirm={() => {
          const mode = confirming;
          setConfirming(null);
          if (mode) submitIdentity(mode);
        }}
        onCancel={() => setConfirming(null)}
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
