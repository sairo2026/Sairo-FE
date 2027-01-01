"use client";

import { EditHistory } from "@/shared/components/edit-history";
import { WorkHistory } from "@/shared/components/work-history";
import { WorkShares } from "@/shared/components/work-shares";
import { useCustomerIntake } from "@/shared/components/feedback/launch-availability";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { CustomerDetail } from "../api/wire";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList, MutedNote } from "@/shared/components/feedback/page-parts";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { RecordPermissionNotice } from "@/shared/components/feedback/record-permission";
import { Badge } from "@/shared/components/ui/badge";
import { Breadcrumb } from "@/shared/components/ui/breadcrumb";
import { Button } from "@/shared/components/ui/button";
import { CallLink } from "@/shared/components/ui/call-link";
import { Card } from "@/shared/components/ui/card";
import { Modal } from "@/shared/components/ui/modal";
import { Tabs } from "@/shared/components/ui/tabs";
import { formatSeoulDate } from "@/shared/lib/format";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import {
  confirmRemoval,
  EFFECT_CHANGED_COPY,
  isEffectStale,
  useDeletionEffect,
  useRestoreBlock,
} from "@/shared/deletion-effect/deletion-effect";
import type { RemovalResult } from "@/shared/deletion-effect/deletion-effect";
import {
  DeletionEffectPending,
  DeletionEffectSummary,
} from "@/shared/deletion-effect/deletion-effect-summary";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useWorkFeature } from "@/shared/session/work-features";
import { useRecordPermission } from "@/shared/session/record-permission";
import { CONTRACT_STATUS_LABEL } from "@/features/contract/model/labels";
import { CoordinationStatusBadge } from "@/features/visit/components/coordination-status-badge";
import { coordinationListPath } from "@/features/visit/model/visit-routes";
import { deleteCustomer, restoreCustomer } from "../api/customer.api";
import { customerKeys, useCustomerDetail } from "../hooks/customer-queries";
import {
  CUSTOMER_ROLE_LABEL,
  CUSTOMER_ROLE_TONE,
  DEAL_TYPE_LABEL,
  PROCESSING_BASIS_LABEL,
  TASK_STATUS_LABEL,
  isCustomerRole,
  isDealType,
  labelOf,
} from "../model/labels";
import { describeCustomerError } from "../model/messages";
import {
  CUSTOMER_COLLECTION_COPY,
  isDestroyNoticeDue,
  isRetentionExpired,
} from "../model/legal-copy";
import { ConsultationPanel } from "./consultation-panel";
import { NextContactValue } from "./contact-dates";
import { lastContactText } from "../model/contact-dates";
import { ContactHoursSection } from "./contact-hours-section";
import { CustomerTimelinePanel } from "./customer-timeline-panel";
import { DemandPanel } from "./demand-panel";
import { InquiryPanel } from "./inquiry-panel";
import { RelationsPanel } from "./relations-panel";

type Contract = CustomerDetail["upcomingContracts"][number];

function ContractList({ title, items }: { title: string; items: Contract[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-body font-semibold text-ink">{title}</h3>
      {items.length === 0 ? (
        <MutedNote>계약이 없습니다.</MutedNote>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => (
            <li key={item.contractId} className="text-body text-ink">
              <Link
                href={`/contracts/${item.contractId}`}
                className="font-semibold text-primary hover:underline"
              >
                {item.propertyName}
              </Link>{" "}
              · {isDealType(item.dealType) ? DEAL_TYPE_LABEL[item.dealType] : item.dealType} ·{" "}
              {labelOf(CONTRACT_STATUS_LABEL, item.contractStatus)} ·{" "}
              {item.signedDate ? `체결 ${formatSeoulDate(item.signedDate)}` : "체결일 미정"}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PhoneValue({ phone, name, via }: { phone: string; name: string; via?: string }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      {phone}
      <CallLink phone={phone} name={name} via={via} />
    </span>
  );
}

function BasicInfo({
  customer,
  canEdit,
  hasContactHours,
}: {
  customer: CustomerDetail;
  canEdit: boolean;
  hasContactHours: boolean;
}) {
  const hasContactDates = useWorkFeature("contactDates").status === "on";
  const { role } = useOfficeAccess();
  const [nowMs] = useState(() => new Date().getTime());
  const members = useAssignableMembers();
  const managerName =
    members.data?.find((item) => item.membershipId === customer.managingMembershipId)
      ?.displayName ?? `담당자 ${customer.managingMembershipId}`;
  return (
    <div className="flex flex-col gap-6">
      <DetailList
        items={[
          { label: "구분", value: customer.isCorporation ? "법인" : "개인" },
          {
            label: "연락처",
            value: customer.phone ? (
              <PhoneValue phone={customer.phone} name={customer.name} />
            ) : (
              "-"
            ),
          },
          {
            label: "보조 연락처",
            value: customer.secondaryPhone ? (
              <PhoneValue phone={customer.secondaryPhone} name={customer.name} via="보조 연락처" />
            ) : (
              "-"
            ),
          },
          { label: "이메일", value: customer.email ?? "-" },
          { label: "담당자", value: managerName },
          ...(hasContactDates
            ? [
                { label: "최근 상담일", value: lastContactText(customer) },
                { label: "다음 연락일", value: <NextContactValue dates={customer} /> },
              ]
            : []),
          { label: "업무 메모", value: customer.memo ?? "-" },
        ]}
      />
      {hasContactDates && role !== "OWNER" ? (
        <MutedNote>
          내가 참여하지 않은 공유 업무의 연락일은 보이지 않아, 대표가 보는 날짜와 다를 수 있습니다.
        </MutedNote>
      ) : null}
      {hasContactHours ? (
        <ContactHoursSection customerId={customer.customerId} canEdit={canEdit} />
      ) : null}
      <section className="flex flex-col gap-3">
        <h3 className="text-body font-semibold text-ink">개인정보 수집 안내</h3>
        <DetailList
          items={[
            { label: "수집 경로", value: customer.dataSource },
            {
              label: "처리 근거",
              value: labelOf(PROCESSING_BASIS_LABEL, customer.processingBasis),
            },
            { label: "수집 목적", value: customer.dataPurpose },
            { label: "보유 기한", value: formatSeoulDate(customer.retentionUntil) },
          ]}
        />
        {isDestroyNoticeDue(customer.retentionUntil, nowMs) ? (
          <FormNotice>
            {isRetentionExpired(customer.retentionUntil, nowMs)
              ? CUSTOMER_COLLECTION_COPY.retentionExpiredNotice(
                  formatSeoulDate(customer.retentionUntil),
                )
              : CUSTOMER_COLLECTION_COPY.retentionDueNotice(
                  formatSeoulDate(customer.retentionUntil),
                )}
          </FormNotice>
        ) : null}
      </section>
      <section className="flex flex-col gap-3">
        <h3 className="text-body font-semibold text-ink">현재 소유·점유</h3>
        {customer.relatedProperties.filter(
          (item) => item.role !== "INTEREST" && item.endDate === null,
        ).length === 0 ? (
          <MutedNote>현재 소유하거나 점유 중인 매물이 없습니다.</MutedNote>
        ) : (
          <ul className="flex flex-col gap-1">
            {customer.relatedProperties
              .filter((item) => item.role !== "INTEREST" && item.endDate === null)
              .map((item) => (
                <li key={`${item.role}-${item.linkId}`} className="text-body text-ink">
                  {item.role === "OWNER" ? "소유" : "점유"} · {item.propertyName}
                </li>
              ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ActivityPanel({ customer }: { customer: CustomerDetail }) {
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-body font-semibold text-ink">방문</h3>
          <Link
            href={coordinationListPath(undefined, customer.customerId)}
            className="text-caption font-semibold text-primary hover:underline"
          >
            이 고객의 방문 조율 전체 보기
          </Link>
        </div>
        {customer.visits.length === 0 ? (
          <MutedNote>방문 조율 이력이 없습니다.</MutedNote>
        ) : (
          <ul className="flex flex-col gap-2">
            {customer.visits.map((visit) => (
              <li
                key={visit.coordinationId}
                className="flex flex-wrap items-center gap-2 text-body text-ink"
              >
                <CoordinationStatusBadge status={visit.status} />
                <Link
                  href={`/coordinations/${visit.coordinationId}`}
                  className="font-semibold text-primary hover:underline"
                >
                  {formatSeoulDate(visit.periodStartDate)} ~ {formatSeoulDate(visit.periodEndDate)}
                </Link>
                <span>후보 매물 {visit.candidatePropertyCount}개</span>
                {visit.directlyRecorded ? <span>· 직접 기록</span> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h3 className="text-body font-semibold text-ink">업무</h3>
        {customer.tasks.length === 0 ? (
          <MutedNote>연결된 업무가 없습니다.</MutedNote>
        ) : (
          <ul className="flex flex-col gap-2">
            {customer.tasks.map((task) => (
              <li key={task.taskId} className="text-body text-ink">
                {task.title} · 기한 {formatSeoulDate(task.dueDate)} ·{" "}
                {labelOf(TASK_STATUS_LABEL, task.status)}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const REMOVAL_RESULT_COPY: Record<RemovalResult, { title: string; body?: string }> = {
  deleted: { title: "고객을 영구 삭제했습니다." },
  archived: {
    title: "고객을 보관했습니다.",
    body: "고객 목록에서 ‘보관 고객 보기’를 켜고 고객 상세에서 ‘복원’을 누르면 되돌릴 수 있습니다.",
  },
  unconfirmed: {
    title: "고객 처리 결과를 확인해 주세요.",
    body: "요청은 처리했지만 보관했는지 삭제했는지 확인하지 못했습니다. 고객 목록에서 ‘보관 고객 보기’를 켜 확인해 주세요.",
  },
};

function RemoveDialog({ customer, onClose }: { customer: CustomerDetail; onClose: () => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<RemovalResult>();
  async function leave() {
    await queryClient.invalidateQueries({ queryKey: customerKeys.all });
    router.push("/customers");
  }
  const removal = useDeletionEffect("customers", customer.customerId);
  const { effect } = removal;
  // 서버가 결과를 알려 주지 않으면 고객 상세에 있는 값으로 안내한다.
  const isDeletion = effect ? effect.effect === "DELETE" : customer.deletable;
  const mutation = useMutation({
    mutationFn: async () => {
      await deleteCustomer(customer.customerId, removal.expected);
      return removal.isSupported ? confirmRemoval("customers", customer.customerId) : null;
    },
    onSuccess: async (confirmed) => {
      // 영구 삭제한 고객의 상세를 다시 불러오면 404 화면이 안내 위에 뜨므로 확인을 누른 뒤에 정리한다.
      if (confirmed) setResult(confirmed);
      else await leave();
    },
    onError: async (caught) => {
      if (removal.isSupported && isEffectStale(caught)) {
        setError(EFFECT_CHANGED_COPY);
        await removal.recheck();
        return;
      }
      setError(describeCustomerError(caught, "고객을 처리하지 못했습니다."));
    },
  });
  if (result) {
    const finish = () => {
      queryClient.removeQueries({ queryKey: customerKeys.detail(customer.customerId) });
      void leave();
    };
    return (
      <Modal
        size="notice"
        isOpen
        title={REMOVAL_RESULT_COPY[result].title}
        onClose={finish}
        footer={<Button onClick={finish}>확인</Button>}
      >
        {REMOVAL_RESULT_COPY[result].body ? <p>{REMOVAL_RESULT_COPY[result].body}</p> : null}
      </Modal>
    );
  }
  return (
    <Modal
      size="notice"
      isOpen
      title={isDeletion ? "오입력 고객 삭제" : "고객 보관"}
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={mutation.isPending}>
            취소
          </Button>
          <Button
            isLoading={mutation.isPending}
            disabled={!removal.canSend}
            onClick={() => {
              setError(undefined);
              mutation.mutate();
            }}
          >
            {isDeletion ? (effect ? "영구 삭제" : "삭제") : "보관"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {effect ? (
          <DeletionEffectSummary effect={effect} />
        ) : removal.status !== "off" && removal.status !== "ready" ? (
          <DeletionEffectPending status={removal.status} onRecheck={() => void removal.recheck()} />
        ) : (
          <>
            <p>
              {customer.deletable
                ? "현재 참조하는 기록이 없어 완전히 삭제됩니다. 삭제하면 되돌릴 수 없고, 백업에서 개별 복구도 보장되지 않습니다."
                : "참조하는 기록이 있어 삭제하지 않고 보관합니다. 보관한 고객은 기본 목록에서 숨겨집니다."}
            </p>
            <p className="text-caption text-ink-2">
              처리 시점에 병합한 고객을 포함해 소유·점유, 관심 매물, 수요 조건, 상담, 방문 조율,
              계약, 업무 등 연결 기록을 다시 확인합니다. 연결 기록이 남아 있으면 보관하고, 없으면
              영구 삭제합니다.
            </p>
          </>
        )}
        {effect?.restorable === false ? null : (
          <p className="text-caption text-ink-2">
            보관한 고객은 고객 목록에서 ‘보관 고객 보기’를 켜고 고객 상세에서 ‘복원’을 눌러 주세요.
          </p>
        )}
        {error ? <FormAlert>{error}</FormAlert> : null}
      </div>
    </Modal>
  );
}

function MergedNotice({ customer }: { customer: CustomerDetail }) {
  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-h1 font-bold text-ink">{customer.name}</h1>
        <Badge tone="gray">병합됨</Badge>
      </header>
      <FormNotice>
        다른 고객으로 병합된 고객입니다. 기록과 수정은 남은 고객에서 확인할 수 있습니다.
      </FormNotice>
      {customer.mergedIntoCustomerId ? (
        <div>
          <Link
            href={`/customers/${customer.mergedIntoCustomerId}`}
            className="inline-flex h-12 items-center rounded-control bg-primary px-6 text-body font-bold text-white hover:bg-primary-hover"
          >
            남은 고객으로 이동
          </Link>
        </div>
      ) : null}
    </div>
  );
}

function DetailBody({ customer }: { customer: CustomerDetail }) {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const [tab, setTab] = useState("info");
  const [isRemoveOpen, setIsRemoveOpen] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const isArchived = Boolean(customer.deletedAt) || customer.status === "ARCHIVED";
  const intake = useCustomerIntake();
  const permission = useRecordPermission(
    "CUSTOMER",
    customer.customerId,
    customer.managingMembershipId,
  );
  const canEdit = intake.allowed && !isReadOnly && !isArchived && permission.canEdit;
  const restoreBlock = useRestoreBlock(
    "customers",
    customer.customerId,
    isArchived && permission.canManage,
  );
  function openConsultations() {
    setTab("consultations");
    // 누른 버튼이 이력과 함께 사라지므로 포커스를 열린 탭에 둔다.
    document.getElementById("tab-consultations")?.focus();
  }
  const hasTimeline = useWorkFeature("customerTimeline").status === "on";
  const hasInquiries = useWorkFeature("inquiryStatus").status === "on";
  // 고객 통합 이력을 제공하는 서버에서는 그 안에 담당 변경이 함께 있어 따로 두지 않는다.
  const hasOwnHistory = useWorkFeature("customerTimeline").status === "off";

  const restoreMutation = useMutation({
    mutationFn: () => restoreCustomer(customer.customerId),
    onSuccess: async () => {
      setError(undefined);
      setNotice("고객을 복원했습니다.");
      await queryClient.invalidateQueries({ queryKey: customerKeys.all });
    },
    onError: (caught) => setError(describeCustomerError(caught, "고객을 복원하지 못했습니다.")),
  });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Breadcrumb
            items={[{ label: "고객 관리", href: "/customers" }, { label: "고객 상세" }]}
          />
          <h1 className="text-h1 font-bold text-ink">{customer.name}</h1>
          <div className="flex flex-wrap items-center gap-2">
            {customer.roles.map((item) =>
              isCustomerRole(item) ? (
                <Badge key={item} tone={CUSTOMER_ROLE_TONE[item]}>
                  {CUSTOMER_ROLE_LABEL[item]}
                </Badge>
              ) : null,
            )}
            {isArchived ? <Badge tone="red">보관됨</Badge> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/customers"
            className="inline-flex h-12 items-center rounded-control border border-line bg-white px-6 text-body font-medium text-ink-2 clickable-control"
          >
            목록
          </Link>
          {isArchived ? (
            permission.canManage ? (
              <Button
                isLoading={restoreMutation.isPending}
                disabled={isReadOnly || restoreBlock !== undefined}
                onClick={() => restoreMutation.mutate()}
              >
                복원
              </Button>
            ) : null
          ) : (
            <>
              <Link
                href={`/coordinations/new?customerId=${customer.customerId}`}
                className="inline-flex h-12 items-center rounded-control border border-line bg-white px-6 text-body font-medium text-ink-2 clickable-control"
              >
                방문 조율 시작
              </Link>
              {canEdit ? (
                <Link
                  href={`/customers/${customer.customerId}/edit`}
                  className="inline-flex h-12 items-center rounded-control bg-primary px-6 text-body font-bold text-white hover:bg-primary-hover"
                >
                  수정
                </Link>
              ) : null}
              {permission.canManage ? (
                <Button variant="ghost" disabled={isReadOnly} onClick={() => setIsRemoveOpen(true)}>
                  {customer.deletable ? "오입력 삭제" : "보관"}
                </Button>
              ) : null}
            </>
          )}
        </div>
      </header>
      {intake.notice && !isArchived ? <FormNotice>{intake.notice}</FormNotice> : null}
      <RecordPermissionNotice permission={permission} />
      {restoreBlock ? <FormNotice>{restoreBlock}</FormNotice> : null}
      {notice ? <FormNotice>{notice}</FormNotice> : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      {isArchived ? (
        <FormNotice>보관된 고객입니다. 수정하려면 먼저 복원해 주세요.</FormNotice>
      ) : null}
      {!isArchived ? (
        <WorkShares
          targetType="CUSTOMER"
          targetId={customer.customerId}
          disabled={!canEdit || !permission.canManage}
        />
      ) : null}
      {hasOwnHistory ? <WorkHistory targetType="CUSTOMER" targetId={customer.customerId} /> : null}
      <EditHistory targetType="CUSTOMER" targetId={customer.customerId} />
      <Card>
        <Tabs
          label="고객 상세"
          activeKey={
            (tab === "timeline" && !hasTimeline) || (tab === "inquiries" && !hasInquiries)
              ? "info"
              : tab
          }
          onActiveKeyChange={setTab}
          items={[
            {
              key: "info",
              label: "기본 정보",
              panel: (
                <BasicInfo customer={customer} canEdit={canEdit} hasContactHours={hasInquiries} />
              ),
            },
            ...(hasTimeline
              ? [
                  {
                    key: "timeline",
                    label: "이력 모아보기",
                    panel: (
                      <CustomerTimelinePanel
                        customer={customer}
                        canEdit={canEdit}
                        onOpenConsultations={openConsultations}
                      />
                    ),
                  },
                ]
              : []),
            ...(hasInquiries
              ? [
                  {
                    key: "inquiries",
                    label: "문의",
                    panel: <InquiryPanel customer={customer} canEdit={canEdit} />,
                  },
                ]
              : []),
            {
              key: "demand",
              label: "희망조건",
              panel: <DemandPanel customer={customer} canEdit={canEdit} />,
            },
            {
              key: "properties",
              label: "관련 매물",
              panel: <RelationsPanel customer={customer} canEdit={canEdit} />,
            },
            {
              key: "contracts",
              label: "계약",
              panel: (
                <div className="flex flex-col gap-6">
                  <ContractList title="예정 계약" items={customer.upcomingContracts} />
                  <ContractList title="지난 계약" items={customer.pastContracts} />
                </div>
              ),
            },
            {
              key: "consultations",
              label: "상담 이력",
              panel: <ConsultationPanel customerId={customer.customerId} canEdit={canEdit} />,
            },
            { key: "activity", label: "방문·업무", panel: <ActivityPanel customer={customer} /> },
          ]}
        />
      </Card>
      {isRemoveOpen ? (
        <RemoveDialog customer={customer} onClose={() => setIsRemoveOpen(false)} />
      ) : null}
    </div>
  );
}

export function CustomerDetailScreen({ customerId }: { customerId: number }) {
  const query = useCustomerDetail(customerId);
  return (
    <QueryGate query={query} loadingLabel="고객 정보를 불러오는 중입니다.">
      {(customer) =>
        customer.status === "MERGED" ? (
          <MergedNotice customer={customer} />
        ) : (
          <DetailBody customer={customer} />
        )
      }
    </QueryGate>
  );
}
