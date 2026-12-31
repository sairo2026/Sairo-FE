"use client";

import { useCustomerIntake } from "@/shared/components/feedback/launch-availability";

import Link from "next/link";
import { useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import type { ContractDetailResponse } from "@/lib/api/contracts/contract.schema";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { CallLink } from "@/shared/components/ui/call-link";
import { Badge } from "@/shared/components/ui/badge";
import { Button, ButtonLink } from "@/shared/components/ui/button";
import { cn } from "@/shared/lib/cn";
import { daysUntil } from "@/features/property/model/format";
import { PageHeader } from "@/shared/components/ui/page-header";
import { formatKrw, formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useCanOpenRecords } from "@/shared/session/record-permission";
import { useRecordScope } from "@/shared/session/record-scope";
import { HIDDEN_PROPERTY_NAME } from "@/shared/lib/hidden-record";
import { isApiStatus } from "@/shared/lib/api-messages";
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

/** 카드: 흰 바탕 · 회색 테두리 · 모서리 16 · 안쪽 여백 24(좁은 화면 16). */
const CARD_CLASS = "min-w-0 rounded-card-flat border border-line bg-white p-4 sm:p-6";
/** 카드 안 연한 칸: 바탕 #f8f9fe · 모서리 12. */
const INSET_CLASS = "rounded-xl bg-surface";
/** 글자 버튼: 높이 32 · 14px 굵게. 핵심정보 정정·이력 전체 보기와 같은 모양이다. */
const TEXT_BUTTON_CLASS =
  "inline-flex h-8 items-center self-start text-caption font-semibold clickable-link disabled:cursor-not-allowed disabled:text-ink-3";

/** 날짜까지 남은(지난) 일수를 "N일 지남" · "오늘" · "N일 남음"으로 쓴다. */
function dayDistance(days: number): string {
  if (days < 0) return `${-days}일 지남`;
  if (days === 0) return "오늘";
  return `${days}일 남음`;
}

/**
 * 임대 만기일까지의 일수 표시. 만기 여부(상태)는 서버 값을 따르고 일수만 브라우저 시각으로 센다.
 * 두 시각이 어긋나 상태와 일수가 서로 반대를 말하면(만기 지남인데 아직 남음, 기간 중인데 이미 지남) 일수를 쓰지 않는다.
 */
function leaseEndDistanceText(days: number | null, isMatured: boolean): string | null {
  if (days === null) return null;
  if (isMatured) return days < 0 ? dayDistance(days) : null;
  return days < 0 ? null : dayDistance(days);
}

function PartyCard({
  title,
  parties,
  canOpenCustomer,
}: {
  title: string;
  parties: ContractDetailResponse["sellerLandlordParties"];
  /** 당사자 이름은 언제나 보이지만, 볼 수 없는 고객의 상세로는 링크를 걸지 않는다. */
  canOpenCustomer: (customerId: number) => boolean;
}) {
  return (
    <div className={cn(INSET_CLASS, "flex min-w-0 flex-col gap-1 p-4")}>
      <h4 className="text-caption font-semibold text-ink-2">{title}</h4>
      {parties.length === 0 ? (
        <p className="text-body text-ink-2">입력된 당사자가 없습니다.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {parties.map((party) => (
            <li key={party.partyId} className="flex min-w-0 flex-col gap-1">
              <span className="flex flex-wrap items-center gap-x-2">
                <span className="text-body font-bold text-ink">{party.name}</span>
                {party.customerId && canOpenCustomer(party.customerId) ? (
                  <Link
                    href={`/customers/${party.customerId}`}
                    className="text-caption font-semibold text-primary hover:underline"
                  >
                    고객 보기
                  </Link>
                ) : null}
              </span>
              {party.phone ? (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="break-all text-body text-ink">{party.phone}</span>
                  <CallLink phone={party.phone} name={party.name} />
                </div>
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
  badge: ReactNode;
  note?: string;
  warning?: boolean;
}) {
  return (
    <li
      className={cn(
        "flex min-w-0 flex-col items-start gap-3 rounded-card-flat border bg-white p-5",
        warning ? "border-status-warning-text" : "border-line",
      )}
    >
      <span className="text-caption font-semibold text-ink-2">{title}</span>
      {badge}
      {note ? <span className="text-caption text-ink">{note}</span> : null}
    </li>
  );
}

type Field = { label: string; value: ReactNode; emphasis?: boolean; muted?: boolean };

/** 레이블(14px 굵게) 위 · 값(16px) 아래 두 열 정보. 금액은 굵게, 비어 있는 값은 보조 색으로 쓴다. */
function FieldGrid({ items }: { items: Field[] }) {
  return (
    <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
      {items.map((item) => (
        <div key={item.label} className="flex min-w-0 flex-col gap-1">
          <dt className="text-caption font-semibold text-ink-2">{item.label}</dt>
          <dd
            className={cn(
              "text-body",
              item.muted ? "font-medium text-ink-2" : "text-ink",
              !item.muted && (item.emphasis ? "font-bold" : "font-medium"),
            )}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function TodoItem({
  title,
  chip,
  description,
  children,
}: {
  title: string;
  chip: ReactNode;
  description: string;
  children: ReactNode;
}) {
  return (
    <li className={cn(INSET_CLASS, "flex min-w-0 flex-col items-start gap-3 px-5 py-4")}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-body font-bold text-ink">{title}</h3>
        {chip}
      </div>
      <p className="text-body text-ink-2">{description}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </li>
  );
}

const HISTORY_KINDS = [
  { key: "status", label: "상태" },
  { key: "version", label: "버전" },
] as const;
type HistoryKind = (typeof HISTORY_KINDS)[number]["key"];

/** 변경 이력 카드 제목 옆의 상태/버전 전환. 좌우 방향키·Home·End로 옮겨 간다. */
function HistorySwitch({
  active,
  onChange,
}: {
  active: HistoryKind;
  onChange: (key: HistoryKind) => void;
}) {
  const refs = useRef<Partial<Record<HistoryKind, HTMLButtonElement | null>>>({});
  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number | null = null;
    if (event.key === "ArrowRight") next = (index + 1) % HISTORY_KINDS.length;
    if (event.key === "ArrowLeft") next = (index - 1 + HISTORY_KINDS.length) % HISTORY_KINDS.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = HISTORY_KINDS.length - 1;
    if (next === null) return;
    event.preventDefault();
    const target = HISTORY_KINDS[next];
    if (!target) return;
    onChange(target.key);
    refs.current[target.key]?.focus();
  }
  return (
    <div
      role="tablist"
      aria-label="계약 변경 이력"
      className="flex gap-1 rounded-control border border-line bg-surface p-1"
    >
      {HISTORY_KINDS.map((kind, index) => {
        const isActive = kind.key === active;
        return (
          <button
            key={kind.key}
            ref={(node) => {
              refs.current[kind.key] = node;
            }}
            type="button"
            role="tab"
            id={`history-tab-${kind.key}`}
            aria-selected={isActive}
            aria-controls={`history-panel-${kind.key}`}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(kind.key)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "rounded-[6px] border px-3 py-1 text-caption font-semibold transition-colors",
              isActive
                ? "border-line bg-white text-primary"
                : "border-transparent text-ink-2 hover:text-primary",
            )}
          >
            {kind.label}
          </button>
        );
      })}
    </div>
  );
}

function DetailBody({ detail }: { detail: ContractDetailResponse }) {
  const { role, isReadOnly } = useOfficeAccess();
  const intake = useCustomerIntake();
  const [dialog, setDialog] = useState<Dialog>(null);
  const property = useContractProperty(detail.propertyId);
  const canOpenCustomer = useCanOpenRecords(
    "CUSTOMER",
    [...detail.sellerLandlordParties, ...detail.buyerTenantParties].flatMap((party) =>
      party.customerId ? [party.customerId] : [],
    ),
  );
  const isPropertyHidden = useRecordScope().isNarrowed && isApiStatus(property.error, 404);
  const revisions = useRevisions(detail.contractId, detail.contractStatus !== "DRAFT");
  const revisionNumbers = revisionNumberMap(revisions.data?.items ?? []);
  const isDraft = detail.contractStatus === "DRAFT";
  const lease = isLease(detail.dealType);
  const [historyKind, setHistoryKind] = useState<HistoryKind>("status");
  const close = () => setDialog(null);
  const now = new Date();
  const maturity = lease && detail.leasePeriodStatus === "MATURITY_CONFIRMATION_NEEDED";
  const leaseDays = daysUntil(detail.leaseEndDate, now);
  const leaseStartDays = daysUntil(detail.leaseStartDate, now);
  const balanceDays = daysUntil(detail.balanceDueDate, now);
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
  const settlementLabel = labelOf(SETTLEMENT_STATUS_LABEL, detail.settlementStatus);
  const leaseEnd = detail.leaseEndDate ? formatSeoulDate(detail.leaseEndDate) : null;
  const balanceDue = detail.balanceDueDate ? formatSeoulDate(detail.balanceDueDate) : null;
  const leaseEndDistance = leaseEndDistanceText(leaseDays, maturity);

  // 상태 요약 칸 설명: 뜻 대신 날짜와 남은/지난 일수를 숫자로 쓴다.
  let leaseNote: string;
  if (!lease) leaseNote = "매매는 임대기간 상태가 없습니다.";
  else if (!detail.leasePeriodStatus) leaseNote = "체결하면 날짜에 따라 자동으로 계산됩니다.";
  else if (
    detail.leasePeriodStatus === "BEFORE_START" &&
    detail.leaseStartDate &&
    leaseStartDays !== null
  )
    leaseNote =
      leaseStartDays < 0
        ? `${formatSeoulDate(detail.leaseStartDate)} 시작`
        : `${formatSeoulDate(detail.leaseStartDate)} 시작 · ${dayDistance(leaseStartDays)}`;
  else if (leaseEnd)
    leaseNote = leaseEndDistance ? `${leaseEnd} 종료 · ${leaseEndDistance}` : `${leaseEnd} 종료`;
  else leaseNote = "날짜에 따라 자동으로 계산됩니다.";
  const settlementNote = `예정일 ${balanceDue ?? "미정"}${
    detail.settlementStatus === "UNDECIDED" ? " · 기록 없음" : ""
  }`;

  // 제목·칩("만기 지남")과 같은 근거(leaseEndDistance)에서 설명을 만든다.
  const maturityText = leaseEnd
    ? leaseEndDistance
      ? `${leaseEnd}에 끝났습니다(${leaseEndDistance}). `
      : `${leaseEnd}에 끝났습니다. `
    : "";
  const balanceText =
    balanceDays === 0
      ? `잔금 예정일(${balanceDue})이 오늘인데 상태가 아직 "${settlementLabel}"입니다.`
      : `잔금 예정일(${balanceDue})이 지났는데 상태가 아직 "${settlementLabel}"입니다.`;

  const isEmpty = (value: string | null | undefined) =>
    value === null || value === undefined || value === "";
  const fields: Field[] = [
    { label: "거래 유형", value: labelOf(DEAL_TYPE_LABEL, detail.dealType) },
    detail.signedDate
      ? { label: "체결일", value: formatSeoulDate(detail.signedDate) }
      : { label: "체결일", value: "없음", muted: true },
    ...(detail.dealType === "SALE"
      ? [{ label: "매매가", emphasis: true, value: formatKrw(detail.salePrice) }]
      : [
          { label: "보증금", emphasis: true, value: formatKrw(detail.depositAmount) },
          ...(detail.dealType === "MONTHLY"
            ? [{ label: "월세", emphasis: true, value: formatKrw(detail.monthlyRentAmount) }]
            : []),
          {
            label: "임대기간",
            value: `${detail.leaseStartDate ? formatSeoulDate(detail.leaseStartDate) : "-"} ~ ${leaseEnd ?? "-"}`,
          },
        ]),
    {
      label: "잔금 예정일",
      value:
        balanceDue ??
        `미정${detail.balanceDueDatePendingReason ? ` (${detail.balanceDueDatePendingReason})` : ""}`,
    },
    detail.previousContractId
      ? {
          label: "이전 계약",
          value: (
            <Link
              href={`/contracts/${detail.previousContractId}`}
              className="font-semibold text-primary hover:underline"
            >
              계약 {detail.previousContractId}
            </Link>
          ),
        }
      : { label: "이전 계약", value: "없음", muted: true },
    isEmpty(detail.memo)
      ? { label: "업무 메모", value: "없음", muted: true }
      : { label: "업무 메모", value: detail.memo },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        layout="detail"
        breadcrumb={[{ label: "계약 관리", href: "/contracts" }, { label: "계약 상세" }]}
        title={
          property.data?.name ??
          `계약 ${detail.contractId}${isPropertyHidden ? ` · ${HIDDEN_PROPERTY_NAME}` : ""}`
        }
        description={`${labelOf(DEAL_TYPE_LABEL, detail.dealType)} 계약${property.data?.address ? ` · ${property.data.address}` : ""}`}
        actions={
          <>
            {isPropertyHidden ? null : (
              <ButtonLink href={`/properties/${detail.propertyId}`} variant="neutral" size="action">
                매물 보기
              </ButtonLink>
            )}
            {isDraft && intake.allowed ? (
              <ButtonLink href={`${base}/edit`} variant="submit" size="action">
                초안 수정
              </ButtonLink>
            ) : null}
            {canRenew(detail) && !isReadOnly && intake.allowed ? (
              <ButtonLink href={`${base}/renew`} variant="neutral" size="action">
                재계약
              </ButtonLink>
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
          note={leaseNote}
        />
        <TrackCard
          title="잔금"
          badge={
            <Badge size="large" tone={SETTLEMENT_STATUS_TONE[detail.settlementStatus] ?? "gray"}>
              {settlementLabel}
            </Badge>
          }
          note={settlementNote}
        />
      </ul>
      <div className="grid min-w-0 items-start gap-6 min-[1200px]:grid-cols-[minmax(0,744fr)_minmax(0,364fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          {todoCount > 0 ? (
            <section
              aria-labelledby="contract-todo"
              className={cn(CARD_CLASS, "flex flex-col gap-4 border-primary")}
            >
              <h2 id="contract-todo" className="flex gap-2 text-h3 font-semibold text-ink">
                지금 할 일 <span className="text-primary">{todoCount}건</span>
              </h2>
              <ul className="flex flex-col gap-4">
                {hasMaturityTask ? (
                  <TodoItem
                    title="임대 만기가 지났습니다"
                    chip={
                      <Badge tone="amber" statusGroup="warning">
                        만기 지남
                      </Badge>
                    }
                    description={`${maturityText}재계약할지, 계약을 끝낼지 확인해 주세요.`}
                  >
                    {canRenew(detail) && !isReadOnly && intake.allowed ? (
                      <ButtonLink href={`${base}/renew`} variant="submit" size="action">
                        재계약
                      </ButtonLink>
                    ) : null}
                    <Button
                      variant="neutral"
                      size="action"
                      disabled={isReadOnly}
                      onClick={() => setDialog("status")}
                    >
                      상태 변경
                    </Button>
                  </TodoItem>
                ) : null}
                {hasBalanceTask ? (
                  <TodoItem
                    title="잔금 상태를 기록해 주세요"
                    chip={
                      <Badge tone="gray" statusGroup="neutral">
                        {settlementLabel}
                      </Badge>
                    }
                    description={balanceText}
                  >
                    <Button
                      variant="neutral"
                      size="action"
                      disabled={isReadOnly}
                      onClick={() => setDialog("settlement")}
                    >
                      잔금 상태 기록
                    </Button>
                  </TodoItem>
                ) : null}
                {followups > 0 ? (
                  <TodoItem
                    title={`후속 업무 ${followups}건`}
                    chip={
                      <Badge tone="violet" statusGroup="progress">
                        {`${followups}건`}
                      </Badge>
                    }
                    description="후속 업무 탭에 처리하지 않은 일이 있습니다."
                  >
                    <ButtonLink href={`${base}/followups`} variant="neutral" size="action">
                      후속 업무 보기
                    </ButtonLink>
                  </TodoItem>
                ) : null}
              </ul>
            </section>
          ) : null}
          <section aria-labelledby="values-title" className={cn(CARD_CLASS, "flex flex-col gap-5")}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="values-title" className="text-h3 font-semibold text-ink">
                현재 계약 정보
              </h2>
              {!isDraft ? (
                <button
                  type="button"
                  className={cn(TEXT_BUTTON_CLASS, "text-primary")}
                  disabled={isReadOnly || !intake.allowed}
                  onClick={() => setDialog("correction")}
                >
                  핵심정보 정정
                </button>
              ) : null}
            </div>
            <FieldGrid items={fields} />
            <div className="h-px bg-line" aria-hidden="true" />
            <h3 className="text-body font-bold text-ink">계약 당사자</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <PartyCard
                title="매도·임대인"
                parties={detail.sellerLandlordParties}
                canOpenCustomer={canOpenCustomer}
              />
              <PartyCard
                title="매수·임차인"
                parties={detail.buyerTenantParties}
                canOpenCustomer={canOpenCustomer}
              />
            </div>
          </section>
          <section
            aria-labelledby="contract-history"
            className={cn(CARD_CLASS, "flex flex-col gap-5")}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
              <h2 id="contract-history" className="text-h3 font-semibold text-ink">
                변경 이력
              </h2>
              {isDraft ? null : <HistorySwitch active={historyKind} onChange={setHistoryKind} />}
            </div>
            {isDraft ? (
              <StatusHistorySection contractId={detail.contractId} />
            ) : (
              <div
                role="tabpanel"
                id={`history-panel-${historyKind}`}
                aria-labelledby={`history-tab-${historyKind}`}
              >
                {historyKind === "status" ? (
                  <StatusHistorySection contractId={detail.contractId} />
                ) : (
                  <RevisionSection contractId={detail.contractId} />
                )}
              </div>
            )}
          </section>
        </div>
        <aside
          className="flex min-w-0 flex-col gap-4 min-[1200px]:sticky min-[1200px]:top-24"
          aria-label="계약 서류 및 관리"
        >
          <section
            aria-labelledby="documents-title"
            className={cn(CARD_CLASS, "flex flex-col gap-3")}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="documents-title" className="text-body font-bold text-ink">
                첨부 서류
              </h2>
              <span className="text-caption text-ink-2">{detail.documents.length}건</span>
            </div>
            {detail.documents.length === 0 ? (
              <div className={cn(INSET_CLASS, "flex flex-col gap-2 p-4")}>
                <p className="text-body text-ink-2">
                  {isDraft
                    ? "초안에는 서류를 올릴 수 없습니다. 체결 뒤 올려 주세요."
                    : "아직 첨부한 서류가 없습니다."}
                </p>
                {!isDraft ? (
                  <ButtonLink
                    href={`${base}/documents`}
                    variant="neutral"
                    size="action"
                    className="w-full"
                  >
                    서류 올리기
                  </ButtonLink>
                ) : null}
              </div>
            ) : (
              <>
                <ul className="flex flex-col gap-2">
                  {detail.documents.map((document) => (
                    <li
                      key={document.documentId}
                      className={cn(INSET_CLASS, "flex flex-col gap-1 px-4 py-3")}
                    >
                      <span className="text-body font-bold text-ink">
                        {labelOf(DOCUMENT_TYPE_LABEL, document.documentType)}
                      </span>
                      <span className="flex flex-wrap gap-x-3 text-caption text-ink-2">
                        <span>문서 버전 {document.versionNo}</span>
                        <span>
                          계약 버전{" "}
                          {document.contractRevisionId
                            ? (revisionNumbers.get(document.contractRevisionId) ?? "-")
                            : "-"}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
                {!isDraft ? (
                  <ButtonLink
                    href={`${base}/documents`}
                    variant="neutral"
                    size="action"
                    className="w-full"
                  >
                    서류 올리기
                  </ButtonLink>
                ) : null}
              </>
            )}
          </section>
          {!isDraft ? (
            <section
              className={cn(CARD_CLASS, "flex flex-col gap-3")}
              aria-labelledby="contract-management"
            >
              <h2 id="contract-management" className="text-body font-bold text-ink">
                계약 관리
              </h2>
              <Button
                variant="neutral"
                size="action"
                fullWidth
                disabled={isReadOnly}
                onClick={() => setDialog("status")}
              >
                계약 상태 변경
              </Button>
              <Button
                variant="neutral"
                size="action"
                fullWidth
                disabled={isReadOnly}
                onClick={() => setDialog("settlement")}
              >
                잔금 상태 기록
              </Button>
              <p className="text-caption text-ink-2">
                {lease
                  ? "임대기간 상태는 날짜에 따라 자동으로 바뀌고, 계약 상태는 바꾸지 않습니다."
                  : "잔금 상태는 잔금 예정일을 바꿔도 자동으로 바뀌지 않고 담당자가 기록한 값만 표시합니다."}
              </p>
              {role === "OWNER" && !detail.duplicateExcluded ? (
                <>
                  <div className="h-px bg-line" aria-hidden="true" />
                  <button
                    type="button"
                    className={cn(TEXT_BUTTON_CLASS, "text-ink-2")}
                    disabled={isReadOnly}
                    onClick={() => setDialog("duplicate")}
                  >
                    중복 계약으로 제외
                  </button>
                </>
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
