"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRef, useState } from "react";
import type {
  AccessApprovalHistoryResponse,
  VisitCoordinationDetailResponse,
} from "@/lib/api/contracts/visit.schema";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { ConfirmDialog } from "@/shared/components/ui/modal";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { issueApproverLink } from "../api/visit.api";
import { useAccessApprovals, useApproverLinkStatus, visitKeys } from "../hooks/visit-queries";
import {
  APPROVAL_ROLE_LABEL,
  APPROVER_TYPE_LABEL,
  LINK_VALIDITY_LABEL,
  LINK_VALIDITY_TONE,
  labelOf,
  linkValidity,
} from "../model/labels";
import { describeVisitError } from "../model/messages";
import { IssuedLinkDialog } from "./issued-link-dialog";
import type { IssuedLink } from "./issued-link-dialog";
import { LinkIssueGuidance } from "./link-legal-notices";
import { openStageDetails } from "./stage-anchor";

type Detail = VisitCoordinationDetailResponse;
type Candidate = Detail["candidateProperties"][number];
type Approval = AccessApprovalHistoryResponse["items"][number];

const LINK_VALIDITY_GROUP = { ACTIVE: "success", EXPIRED: "neutral", REVOKED: "danger" } as const;
const CLOSED_STATUSES = ["CANCELLED", "VISIT_COMPLETED", "VISIT_INCOMPLETE"];
/** 고객 링크를 새로 발급하거나 재발급할 수 있는 조율 상태. 고객 가능 시간 단계의 규칙과 같다. */
const CUSTOMER_LINK_ISSUABLE = [
  "TIME_COLLECTING",
  "COORDINATABLE",
  "FINAL_CONFIRMATION_REQUIRED",
  "RESCHEDULE_REQUIRED",
  "CONFIRMED",
];
export const CUSTOMER_TIME_ANCHOR = "stage-customer-time";

const ACTION_LINK_CLASS =
  "inline-flex min-h-10 shrink-0 items-center rounded-control border border-line bg-white px-4 py-2 text-caption font-semibold text-ink clickable-control";

function ApproverLinkRow({
  propertyId,
  approval,
  isReadOnly,
  canRegisterNew,
}: {
  propertyId: number;
  approval: Approval;
  isReadOnly: boolean;
  /** 사용할 수 있는 다른 승인자가 있을 때만 이 행에서 새 출입승인 등록으로 안내한다. 없으면 위쪽 지정 안내가 대신한다. */
  canRegisterNew: boolean;
}) {
  const queryClient = useQueryClient();
  const status = useApproverLinkStatus(propertyId, approval.approvalId, true);
  const [issued, setIssued] = useState<IssuedLink | null>(null);
  const [isConfirmingReissue, setIsConfirmingReissue] = useState(false);
  const [error, setError] = useState<string>();
  const name = approval.approverName ?? "이름 없음";
  const [now] = useState(() => new Date().getTime());
  // 출입승인 기간이 끝나면 서버가 링크 발급을 거절하므로 발급 버튼 대신 새로 등록하라고 안내한다.
  const isApprovalExpired = Date.parse(approval.validUntil) <= now;
  const hasLink = status.data?.hasActiveLink === true;
  const linkExpiresAt = status.data?.expiresAt;
  const isLinkExpired =
    hasLink && typeof linkExpiresAt === "string" && Date.parse(linkExpiresAt) <= now;
  // 확인 창의 버튼은 같은 순간의 두 번째 클릭을 거를 수 없어 진행 중 여부를 따로 기억한다.
  const inFlight = useRef(false);
  function requestIssue() {
    if (inFlight.current) return;
    inFlight.current = true;
    issue.mutate();
  }

  const issue = useMutation({
    mutationFn: () => issueApproverLink(propertyId, approval.approvalId),
    onSettled: () => {
      inFlight.current = false;
    },
    onSuccess: async (result) => {
      setError(undefined);
      setIsConfirmingReissue(false);
      setIssued({ publicUrl: result.publicUrl, expiresAt: result.expiresAt });
      await queryClient.invalidateQueries({
        queryKey: visitKeys.approverLink(propertyId, approval.approvalId),
      });
    },
    onError: (caught) => {
      setIsConfirmingReissue(false);
      setError(describeVisitError(caught, "링크를 발급하지 못했습니다."));
    },
  });

  return (
    <li className="flex flex-col gap-2 border-t border-line pt-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body font-semibold text-ink">{name}</span>
        <Badge tone="blue">{labelOf(APPROVER_TYPE_LABEL, approval.approverType)}</Badge>
        <Badge tone={approval.approvalRole === "PRIMARY" ? "green" : "gray"}>
          {labelOf(APPROVAL_ROLE_LABEL, approval.approvalRole)}
        </Badge>
        {isApprovalExpired ? <Badge tone="red">기간 만료</Badge> : null}
      </div>
      <p className="text-caption text-ink-2">
        승인 기간 {formatSeoulDateTime(approval.validFrom)} ~{" "}
        {formatSeoulDateTime(approval.validUntil)}
      </p>
      {isApprovalExpired ? (
        <div className="flex flex-col gap-2">
          <p className="text-caption text-ink-2">
            승인 기간이 끝나 이 화면에서는 링크를 만들 수 없습니다. 출입승인을 새로 등록해 주세요.
          </p>
          {canRegisterNew ? (
            <div>
              <Link
                href={`/properties/${propertyId}/access-approvals`}
                className={ACTION_LINK_CLASS}
              >
                출입승인 새로 등록하러 가기
              </Link>
            </div>
          ) : null}
        </div>
      ) : status.isError ? (
        <p role="alert" className="text-caption text-danger">
          링크 상태를 불러오지 못했습니다.
        </p>
      ) : status.isPending ? (
        <p className="text-caption text-ink-2">링크 상태를 불러오는 중입니다.</p>
      ) : hasLink ? (
        <p className="text-caption text-ink-2">
          {isLinkExpired ? "만료된 링크" : "활성 링크"} · 만료{" "}
          {status.data.expiresAt ? formatSeoulDateTime(status.data.expiresAt) : "-"} · 마지막 접속{" "}
          {status.data.lastAccessedAt ? formatSeoulDateTime(status.data.lastAccessedAt) : "없음"}
        </p>
      ) : (
        <p className="text-caption text-ink-2">아직 발급한 링크가 없습니다.</p>
      )}
      {approval.approvalRole === "CO_APPROVER" ? (
        <p className="text-caption text-ink-2">공동 승인자 링크는 읽기 전용입니다.</p>
      ) : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      {isApprovalExpired ? null : (
        <div>
          <Button
            size="sm"
            variant="outlined"
            guardDoubleClick
            isLoading={issue.isPending}
            disabled={isReadOnly || status.isPending || status.isError}
            aria-label={`${name} ${hasLink ? "승인자 링크 재발급" : "승인자 링크 발급"}`}
            onClick={() => (hasLink ? setIsConfirmingReissue(true) : requestIssue())}
          >
            {hasLink ? "승인자 링크 재발급" : "승인자 링크 발급"}
          </Button>
        </div>
      )}
      <IssuedLinkDialog
        title={`승인자 링크 · ${name}`}
        link={issued}
        notice={`${name} 승인자에게 전달하는 링크입니다. 고객 링크가 아닙니다. 이 링크는 지금만 볼 수 있으니 복사해 승인자에게 직접 전달해 주세요. 사이로가 대신 보내 주지 않습니다.`}
        guidance={<LinkIssueGuidance />}
        onClose={() => setIssued(null)}
      />
      <ConfirmDialog
        isOpen={isConfirmingReissue}
        title="승인자 링크를 재발급하시겠습니까?"
        message="재발급하면 이전에 전달한 승인자 링크는 즉시 사용할 수 없게 됩니다. 새 링크를 승인자에게 다시 전달해 주세요."
        confirmLabel="재발급"
        isPending={issue.isPending}
        onConfirm={requestIssue}
        onCancel={() => setIsConfirmingReissue(false)}
      />
    </li>
  );
}

function CandidateApprovers({
  candidate,
  isReadOnly,
}: {
  candidate: Candidate;
  isReadOnly: boolean;
}) {
  const approvals = useAccessApprovals(candidate.propertyId);
  const [now] = useState(() => new Date().getTime());
  // 철회된 승인은 목록에서 뺀다. 기간이 끝난 승인은 보여 주되 지정된 승인자로는 세지 않는다.
  const active = (approvals.data?.items ?? []).filter((item) => item.revokedAt === null);
  const usableCount = active.filter((item) => Date.parse(item.validUntil) > now).length;
  return (
    <li className="flex flex-col gap-3 rounded-control border border-line p-4">
      <span className="text-body font-semibold text-ink">{candidate.propertyName}</span>
      {approvals.isError ? (
        <p role="alert" className="text-caption text-danger">
          승인자 목록을 불러오지 못했습니다. 잠시 뒤 다시 확인해 주세요.
        </p>
      ) : approvals.isPending ? (
        <p className="text-caption text-ink-2">승인자를 불러오는 중입니다.</p>
      ) : (
        <>
          {usableCount === 0 ? (
            <div className="flex flex-col gap-2">
              <p className="text-caption text-ink-2">
                이 매물에는 지정된 승인자가 없습니다. 승인자를 먼저 지정해야 승인자 링크를 만들 수
                있습니다.
              </p>
              <div>
                <Link
                  href={`/properties/${candidate.propertyId}/access-approvals`}
                  className={ACTION_LINK_CLASS}
                >
                  승인자 지정하러 가기
                </Link>
              </div>
            </div>
          ) : null}
          {active.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {active.map((approval) => (
                <ApproverLinkRow
                  key={approval.approvalId}
                  propertyId={candidate.propertyId}
                  approval={approval}
                  isReadOnly={isReadOnly}
                  canRegisterNew={usableCount > 0}
                />
              ))}
            </ul>
          ) : null}
        </>
      )}
    </li>
  );
}

function ApproverBlock({ detail, isReadOnly }: { detail: Detail; isReadOnly: boolean }) {
  const own = detail.candidateProperties.filter((candidate) => !candidate.crossOffice);
  const crossOffice = detail.candidateProperties.filter((candidate) => candidate.crossOffice);
  return (
    <section
      aria-labelledby="link-delivery-approver"
      className="flex flex-col gap-3 rounded-card-flat bg-surface p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id="link-delivery-approver" className="text-h4 font-semibold text-ink">
          승인자에게 보내기
        </h3>
        <p className="text-caption text-ink-2">
          매물 출입을 승인하는 세입자·소유자 등에게 보내는 링크입니다. 매물마다 지정한 승인자에게
          각각 따로 보냅니다.
        </p>
      </div>
      {own.length === 0 ? (
        <p className="text-caption text-ink-2">
          이 사무소 소유의 후보 매물이 없어 보낼 승인자 링크가 없습니다.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {own.map((candidate) => (
            <CandidateApprovers
              key={candidate.candidatePropertyId}
              candidate={candidate}
              isReadOnly={isReadOnly}
            />
          ))}
        </ul>
      )}
      {crossOffice.length > 0 ? (
        <p className="text-caption text-ink-2">
          다른 사무소 매물({crossOffice.map((item) => item.propertyName).join(", ")})은 해당 매물을
          등록한 사무소가 승인자 링크를 전달합니다.
        </p>
      ) : null}
    </section>
  );
}

function CustomerBlock({ detail }: { detail: Detail }) {
  const [now] = useState(() => new Date().getTime());
  const link = detail.customerLink;
  const validity = link ? linkValidity(link, now) : null;
  const canIssue = CUSTOMER_LINK_ISSUABLE.includes(detail.status);
  // 확정된 방문은 살아 있는 고객 링크가 있으면 재발급할 수 없다. 고객 가능 시간 단계의 규칙과 같다.
  const hasLiveLink = link !== null && !link.revokedAt && Date.parse(link.expiresAt) > now;
  const holdsLiveLink = detail.status === "CONFIRMED" && hasLiveLink;
  return (
    <section
      aria-labelledby="link-delivery-customer"
      className="flex flex-col gap-3 rounded-card-flat bg-surface p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id="link-delivery-customer" className="text-h4 font-semibold text-ink">
          고객에게 보내기
        </h3>
        <p className="text-caption text-ink-2">
          매물을 방문하려는 고객에게 보내는 링크입니다. 고객이 방문 가능한 시간을 직접 입력합니다.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {link && validity ? (
          <>
            <Badge tone={LINK_VALIDITY_TONE[validity]} statusGroup={LINK_VALIDITY_GROUP[validity]}>
              {LINK_VALIDITY_LABEL[validity]}
            </Badge>
            <span className="text-caption text-ink-2">
              만료 {formatSeoulDateTime(link.expiresAt)}
            </span>
          </>
        ) : (
          <span className="text-caption text-ink-2">아직 고객 링크를 발급하지 않았습니다.</span>
        )}
      </div>
      {holdsLiveLink ? (
        <p className="text-caption text-ink-2">
          방문이 확정되어 지금 쓸 수 있는 고객 링크가 있습니다. 새 링크는 이 링크가 만료되거나
          폐기된 뒤에 발급할 수 있습니다.
        </p>
      ) : canIssue ? (
        <div className="flex flex-col gap-2">
          <p className="text-caption text-ink-2">
            고객 링크는 ‘고객 가능 시간’ 단계에서 발급하고 복사합니다.
          </p>
          <div>
            <a
              href={`#${CUSTOMER_TIME_ANCHOR}`}
              className={ACTION_LINK_CLASS}
              onClick={() => openStageDetails(CUSTOMER_TIME_ANCHOR)}
            >
              고객 링크 발급하러 가기
            </a>
          </div>
        </div>
      ) : (
        <p className="text-caption text-ink-2">
          지금은 방문 신청을 받는 단계라 고객 링크를 새로 보낼 수 없습니다.
        </p>
      )}
    </section>
  );
}

/**
 * 방문 조율 링크를 누구에게 어떻게 보내는지 한곳에서 안내한다.
 * 승인자 링크와 고객 링크는 받는 사람과 목적이 달라 따로 나눠 보여 준다.
 * 발급과 복사는 기존 발급 기능을 그대로 쓰며 사이로가 링크를 대신 발송하지는 않는다.
 */
export function LinkDeliverySection({
  detail,
  isReadOnly,
}: {
  detail: Detail;
  isReadOnly: boolean;
}) {
  if (CLOSED_STATUSES.includes(detail.status)) return null;
  return (
    <section
      aria-labelledby="link-delivery-title"
      className="flex min-w-0 flex-col gap-4 rounded-card-flat border border-line bg-white p-6"
    >
      <div className="flex flex-col gap-1">
        <h2 id="link-delivery-title" className="text-h3 font-semibold text-ink">
          링크 전달
        </h2>
        <p className="text-caption text-ink-2">
          승인자와 고객은 서로 다른 링크를 받습니다. 링크를 복사한 뒤 문자나 메신저로 직접 전달해
          주세요. 사이로가 대신 보내 주지는 않습니다.
        </p>
      </div>
      <ApproverBlock detail={detail} isReadOnly={isReadOnly} />
      <CustomerBlock detail={detail} />
    </section>
  );
}
