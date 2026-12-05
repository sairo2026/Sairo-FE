"use client";

import { useCustomerIntake } from "@/shared/components/feedback/launch-availability";

import Link from "next/link";
import { useState } from "react";
import type { ContractDetailResponse } from "@/lib/api/contracts/contract.schema";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { DetailList, MutedNote } from "@/shared/components/feedback/page-parts";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Tabs } from "@/shared/components/ui/tabs";
import { cn } from "@/shared/lib/cn";
import { daysUntil } from "@/features/property/model/format";
import { PageHeader } from "@/shared/components/ui/page-header";
import { formatKrw, formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useContract, useContractProperty, useRevisions } from "../hooks/contract-queries";
import {
  CONTRACT_STATUS_LABEL,
  CONTRACT_STATUS_TONE,
  DEAL_TYPE_LABEL,
  DOCUMENT_TYPE_LABEL,
  LEASE_STATUS_LABEL,
  LEASE_STATUS_TONE,
  SETTLEMENT_STATUS_LABEL,
  SETTLEMENT_STATUS_TONE,
  isLease,
  labelOf,
} from "../model/labels";
import {
  CorrectionDialog,
  DuplicateDialog,
  SettlementStatusDialog,
  StatusDialog,
  canRenew,
} from "./contract-dialogs";
import { ContractSubNav } from "./contract-sub-screen";
import { RevisionSection, StatusHistorySection, revisionNumberMap } from "./contract-history";

type Dialog = "status" | "settlement" | "correction" | "duplicate" | null;

function PartyList({
  title,
  parties,
}: {
  title: string;
  parties: ContractDetailResponse["sellerLandlordParties"];
}) {
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-surface p-4">
      <h3 className="text-caption font-semibold text-ink-2">{title}</h3>
      {parties.length === 0 ? (
        <MutedNote>입력된 당사자가 없습니다.</MutedNote>
      ) : (
        <ul className="flex flex-col gap-1">
          {parties.map((party) => (
            <li key={party.partyId} className="text-body text-ink">
              {party.sequenceNo}. {party.name}
              {party.phone ? ` · ${party.phone}` : ""}
              {party.customerId ? (
                <Link
                  href={`/customers/${party.customerId}`}
                  className="ml-2 text-caption font-semibold text-primary hover:underline"
                >
                  고객 보기
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TrackCard({
  title,
  badge,
  note,
  warning,
}: {
  title: string;
  badge: React.ReactNode;
  note?: string;
  warning?: boolean;
}) {
  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-card-flat border bg-white p-5",
        warning ? "border-status-warning-text" : "border-line",
      )}
    >
      <span className="text-caption font-semibold text-ink-2">{title}</span>
      <span>{badge}</span>
      {note ? <span className="text-caption text-muted">{note}</span> : null}
    </li>
  );
}

function DetailBody({ detail }: { detail: ContractDetailResponse }) {
  const { role, isReadOnly } = useOfficeAccess();
  const intake = useCustomerIntake();
  const [dialog, setDialog] = useState<Dialog>(null);
  const property = useContractProperty(detail.propertyId);
  const revisions = useRevisions(detail.contractId, detail.contractStatus !== "DRAFT");
  const revisionNumbers = revisionNumberMap(revisions.data?.items ?? []);
  const isDraft = detail.contractStatus === "DRAFT";
  const lease = isLease(detail.dealType);
  const [historyTab, setHistoryTab] = useState("status");
  const close = () => setDialog(null);
  const maturity = lease && detail.leasePeriodStatus === "MATURITY_CONFIRMATION_NEEDED";
  const leaseDays = daysUntil(detail.leaseEndDate, new Date());
  const balanceDays = daysUntil(detail.balanceDueDate, new Date());
  const hasMaturityTask = !isDraft && detail.contractStatus === "SIGNED" && maturity;
  const hasBalanceTask =
    !isDraft &&
    detail.contractStatus === "SIGNED" &&
    detail.settlementStatus === "UNDECIDED" &&
    balanceDays !== null &&
    balanceDays <= 0;
  const followups = detail.openFollowupTaskCount;
  const todoCount = Number(hasMaturityTask) + Number(hasBalanceTask) + Number(followups > 0);
  const base = `/contracts/${detail.contractId}`;
  const leaseEndNote =
    detail.leaseEndDate && leaseDays !== null && leaseDays <= 0
      ? `${formatSeoulDate(detail.leaseEndDate)} 종료 · ${leaseDays === 0 ? "오늘" : `${-leaseDays}일 지남`}`
      : undefined;
  const actionClass =
    "inline-flex h-10 items-center justify-center rounded-control border border-line px-4 text-body font-semibold text-ink clickable-control";
  const cardClass = "min-w-0 rounded-card-flat border border-line bg-white p-4 sm:p-6";

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        breadcrumb={[{ label: "계약 관리", href: "/contracts" }, { label: "계약 상세" }]}
        title={property.data?.name ?? `계약 ${detail.contractId}`}
        description={`${labelOf(DEAL_TYPE_LABEL, detail.dealType)} 계약${property.data?.address ? ` · ${property.data.address}` : ""}`}
        actions={
          <>
            <Link
              href={`/properties/${detail.propertyId}`}
              className="inline-flex h-12 items-center rounded-control border border-line px-5 text-body font-medium text-ink-2 clickable-control"
            >
              매물 보기
            </Link>
            {isDraft && intake.allowed ? (
              <Link
                href={`/contracts/${detail.contractId}/edit`}
                className="inline-flex h-12 items-center rounded-control bg-primary px-6 text-body font-bold text-white hover:bg-primary-hover"
              >
                초안 수정
              </Link>
            ) : null}
            {canRenew(detail) && !hasMaturityTask && intake.allowed ? (
              <Link
                href={`/contracts/${detail.contractId}/renew`}
                className="inline-flex h-12 items-center rounded-control border border-primary bg-primary-soft px-5 text-body font-semibold text-primary hover:bg-primary-line"
              >
                재계약
              </Link>
            ) : null}
          </>
        }
      />
      <ContractSubNav
        contractId={detail.contractId}
        openFollowupTaskCount={detail.openFollowupTaskCount}
      />
      {intake.notice ? <FormNotice>{intake.notice}</FormNotice> : null}
      {detail.duplicateExcluded ? (
        <FormNotice>
          중복 제외된 계약입니다. 제외 시각{" "}
          {detail.duplicateExcludedAt ? formatSeoulDateTime(detail.duplicateExcludedAt) : "-"}, 중복
          대상{" "}
          {detail.duplicateOfContractId ? (
            <Link
              href={`/contracts/${detail.duplicateOfContractId}`}
              className="font-semibold underline clickable-link"
            >
              계약 {detail.duplicateOfContractId}
            </Link>
          ) : (
            "-"
          )}
          , 사유 {detail.duplicateExclusionReason ?? "-"}
        </FormNotice>
      ) : null}
      <ul aria-label="계약 세 가지 상태" className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <TrackCard
          title="계약 상태"
          badge={
            <Badge size="large" tone={CONTRACT_STATUS_TONE[detail.contractStatus] ?? "gray"}>
              {labelOf(CONTRACT_STATUS_LABEL, detail.contractStatus)}
            </Badge>
          }
          note={detail.signedDate ? `체결일 ${formatSeoulDate(detail.signedDate)}` : undefined}
        />
        <TrackCard
          title="임대기간"
          warning={maturity}
          badge={
            lease && detail.leasePeriodStatus ? (
              <Badge
                size="large"
                tone={LEASE_STATUS_TONE[detail.leasePeriodStatus] ?? "gray"}
                statusGroup={maturity ? "warning" : undefined}
              >
                {maturity ? "만기 지남" : labelOf(LEASE_STATUS_LABEL, detail.leasePeriodStatus)}
              </Badge>
            ) : (
              <Badge size="large" tone="gray" statusGroup="neutral">
                {lease ? "체결 전" : "해당 없음"}
              </Badge>
            )
          }
          note={
            maturity && leaseEndNote
              ? leaseEndNote
              : lease
                ? "날짜에 따라 자동으로 계산되며 계약 상태를 바꾸지 않습니다."
                : "매매는 임대기간 상태가 없습니다."
          }
        />
        <TrackCard
          title="잔금 상태"
          badge={
            <Badge size="large" tone={SETTLEMENT_STATUS_TONE[detail.settlementStatus] ?? "gray"}>
              {labelOf(SETTLEMENT_STATUS_LABEL, detail.settlementStatus)}
            </Badge>
          }
          note={
            detail.balanceDueDate ? `예정일 ${formatSeoulDate(detail.balanceDueDate)}` : undefined
          }
        />
      </ul>
      <div className="grid min-w-0 items-start gap-6 min-[1200px]:grid-cols-[minmax(0,2.044fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          {todoCount > 0 ? (
            <section aria-labelledby="contract-todo" className={cn(cardClass, "border-primary")}>
              <h2 id="contract-todo" className="text-h3 font-semibold text-ink">
                지금 할 일 <span className="text-primary">{todoCount}건</span>
              </h2>
              <ul className="mt-4 flex flex-col gap-4">
                {hasMaturityTask ? (
                  <li className="flex flex-col gap-2 rounded-xl bg-surface p-4">
                    <h3 className="font-semibold text-ink">임대 만기가 지났습니다</h3>
                    <p className="text-caption text-ink-2">
                      {leaseEndNote ? `${leaseEndNote}. ` : ""}재계약할지, 계약을 끝낼지 확인해
                      주세요.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {canRenew(detail) && !isReadOnly && intake.allowed ? (
                        <Link
                          href={`${base}/renew`}
                          className="inline-flex h-10 items-center rounded-control bg-primary px-4 font-semibold text-white hover:bg-primary-hover"
                        >
                          재계약
                        </Link>
                      ) : null}
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={isReadOnly}
                        onClick={() => setDialog("status")}
                      >
                        상태 변경
                      </Button>
                    </div>
                  </li>
                ) : null}
                {hasBalanceTask ? (
                  <li className="flex flex-col gap-2 rounded-xl bg-surface p-4">
                    <h3 className="font-semibold text-ink">잔금 상태를 기록해 주세요</h3>
                    <p className="text-caption text-ink-2">
                      잔금 예정일이 지났으며 상태는 미정입니다.
                    </p>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="self-start"
                      disabled={isReadOnly}
                      onClick={() => setDialog("settlement")}
                    >
                      잔금 상태 기록
                    </Button>
                  </li>
                ) : null}
                {followups > 0 ? (
                  <li className="flex flex-col gap-2 rounded-xl bg-surface p-4">
                    <h3 className="font-semibold text-ink">후속 업무 {followups}건</h3>
                    <p className="text-caption text-ink-2">
                      아직 제출하지 않은 후속 업무가 있습니다.
                    </p>
                    <Link
                      href={`${base}/followups`}
                      className={cn(actionClass, "self-start bg-white")}
                    >
                      후속 업무 보기
                    </Link>
                  </li>
                ) : null}
              </ul>
            </section>
          ) : null}
          <section aria-labelledby="values-title" className={cn(cardClass, "flex flex-col gap-4")}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="values-title" className="text-h3 font-semibold text-ink">
                현재 계약 정보
              </h2>
              {!isDraft ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isReadOnly || !intake.allowed}
                  onClick={() => setDialog("correction")}
                >
                  핵심정보 정정
                </Button>
              ) : null}
            </div>
            <DetailList
              layout="stacked"
              items={[
                { label: "거래 유형", value: labelOf(DEAL_TYPE_LABEL, detail.dealType) },
                {
                  label: "체결일",
                  value: detail.signedDate ? formatSeoulDate(detail.signedDate) : "-",
                },
                ...(detail.dealType === "SALE"
                  ? [{ label: "매매가", emphasis: true, value: formatKrw(detail.salePrice) }]
                  : [
                      { label: "보증금", emphasis: true, value: formatKrw(detail.depositAmount) },
                      ...(detail.dealType === "MONTHLY"
                        ? [
                            {
                              label: "월세",
                              emphasis: true,
                              value: formatKrw(detail.monthlyRentAmount),
                            },
                          ]
                        : []),
                      {
                        label: "임대기간",
                        value: `${detail.leaseStartDate ? formatSeoulDate(detail.leaseStartDate) : "-"} ~ ${detail.leaseEndDate ? formatSeoulDate(detail.leaseEndDate) : "-"}`,
                      },
                    ]),
                {
                  label: "잔금 예정일",
                  value: detail.balanceDueDate
                    ? formatSeoulDate(detail.balanceDueDate)
                    : `미정${detail.balanceDueDatePendingReason ? ` (${detail.balanceDueDatePendingReason})` : ""}`,
                },
                { label: "업무 메모", value: detail.memo ?? "-" },
                {
                  label: "이전 계약",
                  value: detail.previousContractId ? (
                    <Link
                      href={`/contracts/${detail.previousContractId}`}
                      className="font-semibold text-primary hover:underline"
                    >
                      계약 {detail.previousContractId}
                    </Link>
                  ) : (
                    "-"
                  ),
                },
              ]}
            />
            <div className="border-t border-line pt-5">
              <h3 className="mb-3 text-body font-semibold text-ink">계약 당사자</h3>
              <div className="grid gap-4 sm:grid-cols-2">
                <PartyList title="매도·임대인" parties={detail.sellerLandlordParties} />
                <PartyList title="매수·임차인" parties={detail.buyerTenantParties} />
              </div>
            </div>
          </section>
          <section aria-labelledby="contract-history" className={cardClass}>
            <h2 id="contract-history" className="mb-4 text-h3 font-semibold text-ink">
              변경 이력
            </h2>
            {isDraft ? (
              <StatusHistorySection contractId={detail.contractId} />
            ) : (
              <Tabs
                label="계약 변경 이력"
                activeKey={historyTab}
                onActiveKeyChange={setHistoryTab}
                items={[
                  {
                    key: "status",
                    label: "상태",
                    panel: <StatusHistorySection contractId={detail.contractId} />,
                  },
                  {
                    key: "version",
                    label: "버전",
                    panel: <RevisionSection contractId={detail.contractId} />,
                  },
                ]}
              />
            )}
          </section>
        </div>
        <aside
          className="flex min-w-0 flex-col gap-4 min-[1200px]:sticky min-[1200px]:top-24"
          aria-label="계약 서류 및 관리"
        >
          <section
            aria-labelledby="documents-title"
            className={cn(cardClass, "flex flex-col gap-3")}
          >
            <h2 id="documents-title" className="text-h3 font-semibold text-ink">
              첨부 서류
            </h2>
            {detail.documents.length === 0 ? (
              <MutedNote>
                {isDraft
                  ? "초안에는 서류를 올릴 수 없습니다. 체결 뒤 올려 주세요."
                  : "첨부된 서류가 없습니다."}
              </MutedNote>
            ) : (
              <ul className="flex flex-col gap-2">
                {detail.documents.map((document) => (
                  <li
                    key={document.documentId}
                    className="flex flex-wrap items-center gap-3 rounded-card-flat border border-line px-5 py-3 text-body text-ink"
                  >
                    <span className="font-semibold">
                      {labelOf(DOCUMENT_TYPE_LABEL, document.documentType)}
                    </span>
                    <span className="text-caption text-ink-2">문서 버전 {document.versionNo}</span>
                    <span className="text-caption text-ink-2">
                      계약 버전{" "}
                      {document.contractRevisionId
                        ? (revisionNumbers.get(document.contractRevisionId) ?? "-")
                        : "-"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {!isDraft ? (
              <Link href={`${base}/documents`} className={actionClass}>
                서류 올리기
              </Link>
            ) : null}
          </section>
          {!isDraft ? (
            <section
              className={cn(cardClass, "flex flex-col gap-2")}
              aria-labelledby="contract-management"
            >
              <h2 id="contract-management" className="text-body font-semibold text-ink">
                계약 관리
              </h2>
              {!hasMaturityTask ? (
                <Button variant="ghost" disabled={isReadOnly} onClick={() => setDialog("status")}>
                  상태 변경
                </Button>
              ) : null}
              {!hasBalanceTask ? (
                <Button
                  variant="ghost"
                  disabled={isReadOnly}
                  onClick={() => setDialog("settlement")}
                >
                  잔금 상태 기록
                </Button>
              ) : null}
              <p className="text-caption text-ink-2">
                잔금 예정일을 바꿔도 자동으로 바뀌지 않고 담당자가 기록한 값만 표시합니다.
              </p>
              {role === "OWNER" && !detail.duplicateExcluded ? (
                <div className="border-t border-line pt-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="border-0 text-danger"
                    disabled={isReadOnly}
                    onClick={() => setDialog("duplicate")}
                  >
                    중복 제외
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}
        </aside>
      </div>
      {dialog === "status" ? <StatusDialog detail={detail} onClose={close} /> : null}
      {dialog === "settlement" ? <SettlementStatusDialog detail={detail} onClose={close} /> : null}
      {dialog === "correction" && intake.allowed ? (
        <CorrectionDialog detail={detail} onClose={close} />
      ) : null}
      {dialog === "duplicate" ? <DuplicateDialog detail={detail} onClose={close} /> : null}
    </div>
  );
}

export function ContractDetailScreen({ contractId }: { contractId: number }) {
  const { role } = useOfficeAccess();
  const query = useContract(contractId, role !== "DEPUTY");
  if (role === "DEPUTY") return <ErrorScreen kind="forbidden" />;
  return (
    <QueryGate query={query} loadingLabel="계약 정보를 불러오는 중입니다.">
      {(detail) => <DetailBody detail={detail} />}
    </QueryGate>
  );
}
