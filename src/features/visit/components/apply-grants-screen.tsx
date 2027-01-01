"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { OfficeRegionField } from "@/features/office/components/office-region-field";
import { OfficeSuggestField } from "@/features/office/components/office-suggest-field";
import { describeOfficeCandidate } from "@/features/office/model/candidate";
import type { OfficeSearchItem } from "@/lib/api/contracts/office.schema";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { GRANT_NOTICE_COPY } from "@/shared/legal/notice-copy";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { ReasonDialog } from "@/shared/components/feedback/page-parts";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Card } from "@/shared/components/ui/card";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import { Modal } from "@/shared/components/ui/modal";
import { PageHeader } from "@/shared/components/ui/page-header";
import { Checkbox } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { useResumableWrite } from "@/shared/hooks/use-resumable-write";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { withWriteReference } from "@/shared/lib/write-outcome";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { createOffer } from "../api/cobrokerage.api";
import type { CobrokerageOfferRequest } from "../api/cobrokerage.api";
import { createApplyGrant, revokeApplyGrant } from "../api/request.api";
import { useApplyGrants } from "../hooks/request-queries";
import { useAccessApprovals, visitKeys } from "../hooks/visit-queries";
import { OFFER_LIMIT_COPY, SHARE_ITEM_OPTIONS, describeOfferError } from "../model/cobrokerage";
import { GRANT_STATE_LABEL, GRANT_STATE_TONE, labelOf } from "../model/labels";
import { describeVisitError, fieldErrorMap } from "../model/messages";
import { GRANT_SCOPE_LABEL } from "../model/request-labels";
import { toKstIso } from "../model/time";
import { SentOffersSection, useSentOffers } from "./sent-offers-section";

type Grant = NonNullable<ReturnType<typeof useApplyGrants>["data"]>["items"][number];
type OfficeHit = OfficeSearchItem;

function AddGrantModal({
  propertyId,
  approvalId,
  isOffer,
  onClose,
  onAdded,
}: {
  propertyId: number;
  approvalId: number;
  /** 상대 사무소가 수락해야 허용이 생기는 제안 방식인지. */
  isOffer: boolean;
  onClose: () => void;
  onAdded: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [region, setRegion] = useState("");
  const [picked, setPicked] = useState<OfficeHit | null>(null);
  const [membershipId, setMembershipId] = useState("");
  const [expiresDate, setExpiresDate] = useState("");
  const [expiresTime, setExpiresTime] = useState("");
  const [shareItems, setShareItems] = useState<string[]>([]);
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const grantRequest = () => ({
    granteeOfficeId: picked?.officeId ?? 0,
    granteeMembershipId: membershipId.trim() === "" ? null : Number(membershipId),
    expiresAt: expiresDate === "" ? null : toKstIso(expiresDate, expiresTime || "23:59"),
  });
  const offer = useResumableWrite<CobrokerageOfferRequest, unknown>({
    send: (body, key, signal) => createOffer(propertyId, approvalId, body, key, signal),
    onSaved: () => {
      void queryClient.invalidateQueries({ queryKey: visitKeys.all });
      onAdded();
    },
    onSessionChange: onClose,
    onFailed: (caught, isUnknown) => {
      setFieldErrors(isUnknown ? {} : fieldErrorMap(caught));
      setFormError(
        isUnknown
          ? withWriteReference(
              "제안을 보냈는지 아직 확인하지 못했습니다. ‘결과 다시 확인’을 누르면 두 번 보내지 않습니다.",
              caught,
            )
          : describeOfferError(caught, "제안을 보내지 못했습니다."),
      );
    },
  });
  const create = useMutation({
    mutationFn: () => createApplyGrant(propertyId, approvalId, grantRequest()),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: visitKeys.all });
      onAdded();
    },
    onError: (caught) => {
      setFieldErrors(fieldErrorMap(caught));
      setFormError(describeVisitError(caught, "허용을 추가하지 못했습니다."));
    },
  });

  const isSaving = create.isPending || offer.isSending;

  function submit() {
    if (offer.isUnknown) {
      offer.recheck();
      return;
    }
    const nextErrors: Record<string, string> = {};
    if (!picked || picked.officeId <= 0)
      nextErrors.office = "허용할 사무소를 입력해 후보에서 선택해 주세요.";
    if (membershipId.trim() !== "" && !/^[1-9]\d*$/.test(membershipId.trim())) {
      nextErrors.membership = "중개사 번호는 숫자로 입력해 주세요.";
    }
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    setFormError(undefined);
    if (isOffer) offer.submit({ ...grantRequest(), shareItems });
    else create.mutate();
  }

  return (
    <Modal
      isOpen
      title={isOffer ? "공동중개 제안" : "신청 허용 추가"}
      size="form"
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={isSaving}>
            취소
          </Button>
          <Button guardDoubleClick={isOffer} isLoading={isSaving} onClick={submit}>
            {offer.isUnknown ? "결과 다시 확인" : isOffer ? "제안 보내기" : "허용 추가"}
          </Button>
        </>
      }
    >
      <fieldset
        disabled={offer.isSending || offer.isUnknown}
        className="flex min-w-0 flex-col gap-4"
      >
        <p className="text-caption text-ink-2">
          {isOffer
            ? `상대 사무소가 수락해야 방문 신청 허용이 생깁니다. ${OFFER_LIMIT_COPY}`
            : "허용은 방문 신청 권한만 줍니다. 승인자 연락처와 조건 값, 링크 발급, 재허용, 매물 수정은 허용에 포함되지 않습니다."}
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <OfficeSuggestField
            label="사무소명"
            value={name}
            onValueChange={(next) => {
              setName(next);
              // 입력이 바뀌면 이전에 고른 사무소로 허용되지 않도록 선택을 푼다.
              setPicked(null);
            }}
            region={region}
            onSelect={(office) => {
              setName(office.name);
              setPicked(office);
              setFieldErrors((current) => ({ ...current, office: "" }));
            }}
            placeholder="사무소명 일부를 입력하면 후보가 나타납니다."
            // 이름 자동완성이 받는 길이(공백 정리 후 50자)까지만 입력받는다.
            maxLength={50}
          />
          <OfficeRegionField
            mode="region"
            label="지역 (선택)"
            value={region}
            onValueChange={(next) => {
              setRegion(next);
              setPicked(null);
            }}
            placeholder="종로구"
            hint="지역을 함께 입력하면 같은 이름의 사무소를 줄일 수 있습니다."
            maxLength={50}
          />
        </div>
        {picked ? (
          <div
            aria-label="허용할 사무소"
            role="group"
            className="flex flex-col gap-1 rounded-control border border-primary bg-primary-soft px-4 py-3"
          >
            <span className="text-caption text-ink-2">허용할 사무소</span>
            <span className="text-body font-semibold text-ink">{picked.name}</span>
            <span className="text-caption text-ink-2">{describeOfficeCandidate(picked)}</span>
          </div>
        ) : null}
        {fieldErrors.office ? (
          <p role="alert" className="text-caption text-danger">
            {fieldErrors.office}
          </p>
        ) : null}
        <TextField
          label="특정 중개사 구성원 번호 (선택)"
          kind="number"
          value={membershipId}
          hint="비우면 사무소 전체에 허용합니다."
          onValueChange={setMembershipId}
          error={fieldErrors.membership || fieldErrors.granteeMembershipId}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <DateTimeField
            label="허용 만료일 (선택)"
            kind="date"
            value={expiresDate}
            onValueChange={setExpiresDate}
            error={fieldErrors.expiresAt}
          />
          <DateTimeField
            label="만료 시각"
            kind="time"
            value={expiresTime}
            onValueChange={setExpiresTime}
          />
        </div>
        {isOffer ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-caption font-semibold text-ink">
              수락하면 함께 보여 줄 정보 (선택)
            </legend>
            {SHARE_ITEM_OPTIONS.map((item) => (
              <Checkbox
                key={item.value}
                label={item.label}
                checked={shareItems.includes(item.value)}
                onCheckedChange={(checked) =>
                  setShareItems((current) =>
                    checked
                      ? [...current, item.value]
                      : current.filter((value) => value !== item.value),
                  )
                }
              />
            ))}
            <p className="text-caption text-ink-2">
              고객과 소유자, 승인자 정보는 공유하지 않습니다. 수락 전에는 시·군·구까지만 보입니다.
            </p>
          </fieldset>
        ) : null}
      </fieldset>
      {formError ? (
        <div className="pt-4">
          <FormAlert>{formError}</FormAlert>
        </div>
      ) : null}
    </Modal>
  );
}

function GrantRow({ grant, onRevoke }: { grant: Grant; onRevoke: (grant: Grant) => void }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-3">
      <div className="flex flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2 text-body font-semibold text-ink">
          {grant.granteeOfficeName}
          <Badge tone={GRANT_STATE_TONE[grant.state]}>
            {labelOf(GRANT_STATE_LABEL, grant.state)}
          </Badge>
        </span>
        <span className="text-caption text-ink-2">
          {labelOf(GRANT_SCOPE_LABEL, grant.scope)}
          {grant.granteeMemberName ? ` · ${grant.granteeMemberName}` : ""} · 허용{" "}
          {formatSeoulDateTime(grant.grantedAt)}
          {grant.expiresAt ? ` · 만료 ${formatSeoulDateTime(grant.expiresAt)}` : " · 만료 없음"}
        </span>
        <span className="text-caption text-ink-2">
          이 허용으로 들어온 신청 대기 {grant.openRequestCount}건
          {grant.revokeReason ? ` · 회수 사유 ${grant.revokeReason}` : ""}
        </span>
      </div>
      {grant.state === "ACTIVE" ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`${grant.granteeOfficeName} 허용 회수`}
          onClick={() => onRevoke(grant)}
        >
          회수
        </Button>
      ) : null}
    </li>
  );
}

export function ApplyGrantsScreen({
  propertyId,
  approvalId,
}: {
  propertyId: number;
  approvalId: number;
}) {
  const { role, isReadOnly } = useOfficeAccess();
  const queryClient = useQueryClient();
  const grants = useApplyGrants(propertyId, approvalId);
  const approvals = useAccessApprovals(propertyId);
  const offers = useSentOffers(propertyId, approvalId, 0, role !== "DEPUTY");
  const isOffer = offers.data?.enabled === true;
  const [isAdding, setIsAdding] = useState(false);
  const [target, setTarget] = useState<Grant | null>(null);
  const [notice, setNotice] = useState<string>();
  const [revokeError, setRevokeError] = useState<string>();

  const revoke = useMutation({
    mutationFn: (reason: string) =>
      revokeApplyGrant(propertyId, approvalId, target?.grantId ?? 0, { reason }),
    onSuccess: async (result) => {
      setTarget(null);
      setRevokeError(undefined);
      setNotice(
        `허용을 회수했습니다. 신청 대기 ${result.closedRequestIds.length}건은 기간 만료로 종결되었고 확정된 방문 ${result.keptScheduleItemIds.length}건은 유지됩니다.`,
      );
      await queryClient.invalidateQueries({ queryKey: visitKeys.all });
    },
    onError: (caught) => setRevokeError(describeVisitError(caught, "허용을 회수하지 못했습니다.")),
  });

  if (role === "DEPUTY") {
    return (
      <EmptyState
        title="이 화면은 이 계정에는 제공되지 않습니다."
        description="신청 허용은 대표 또는 권한이 있는 직원이 관리합니다."
      />
    );
  }
  const approval = approvals.data?.items.find((item) => item.approvalId === approvalId);
  const isPrimary = approval ? approval.approvalRole === "PRIMARY" : true;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="신청 허용 관리"
        description="다른 사무소가 이 출입승인의 매물에 방문 신청을 낼 수 있도록 허용하거나 회수합니다."
        actions={
          <div className="flex gap-2">
            <Link
              href={`/properties/${propertyId}/access-approvals`}
              className="inline-flex h-12 items-center rounded-control border border-line bg-white px-6 text-body font-medium text-ink-2 clickable-control"
            >
              출입승인
            </Link>
            <Button
              disabled={isReadOnly || !isPrimary || offers.isError}
              isLoading={isAdding && offers.isPending}
              onClick={() => setIsAdding(true)}
            >
              {isOffer ? "공동중개 제안" : "허용 추가"}
            </Button>
          </div>
        }
      />
      <SentOffersSection propertyId={propertyId} approvalId={approvalId} isReadOnly={isReadOnly} />
      <Card>
        <div className="flex flex-col gap-4">
          <FormNotice>
            {[
              "허용은 대표 승인자 출입승인에서만 할 수 있고 새 출입승인을 등록하면 허용이 옮겨지지 않습니다.",
              "허용으로 주는 권한은 방문 신청뿐이며 승인자 연락처, 조건 값, 링크 발급, 재허용, 매물 수정은 포함되지 않습니다.",
              GRANT_NOTICE_COPY.scope,
            ].join(" ")}
          </FormNotice>
          {!isPrimary ? (
            <FormAlert>공동 승인자 출입승인에는 신청을 허용할 수 없습니다.</FormAlert>
          ) : null}
          {notice ? <FormNotice variant="inline">{notice}</FormNotice> : null}
          <QueryGate query={grants} loadingLabel="허용 목록을 불러오는 중입니다.">
            {(data) =>
              data.items.length === 0 ? (
                <EmptyState title="허용한 사무소가 없습니다." />
              ) : (
                <ul className="flex flex-col">
                  {data.items.map((item) => (
                    <GrantRow
                      key={item.grantId}
                      grant={item}
                      onRevoke={(grant) => {
                        setRevokeError(undefined);
                        setTarget(grant);
                      }}
                    />
                  ))}
                </ul>
              )
            }
          </QueryGate>
        </div>
      </Card>
      {isAdding && offers.data ? (
        <AddGrantModal
          propertyId={propertyId}
          approvalId={approvalId}
          isOffer={isOffer}
          onClose={() => setIsAdding(false)}
          onAdded={() => {
            setIsAdding(false);
            setNotice(
              isOffer
                ? "공동중개를 제안했습니다. 상대 사무소가 수락하면 허용 목록에 나타납니다."
                : "신청 허용을 추가했습니다.",
            );
          }}
        />
      ) : null}
      <ReasonDialog
        isOpen={target !== null}
        title="신청 허용 회수"
        description={
          target
            ? `${target.granteeOfficeName}의 허용을 회수합니다. 이 허용으로 들어온 신청 대기 ${target.openRequestCount}건이 기간 만료로 종결되고, 확정된 방문은 유지됩니다.`
            : undefined
        }
        label="회수 사유"
        confirmLabel="회수"
        isPending={revoke.isPending}
        error={revokeError}
        validate={(value) => (value.trim() === "" ? "회수 사유를 입력해 주세요." : undefined)}
        onConfirm={(reason) => revoke.mutate(reason)}
        onClose={() => setTarget(null)}
      />
    </div>
  );
}
