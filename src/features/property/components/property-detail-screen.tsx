"use client";

import { EditHistory } from "@/shared/components/edit-history";
import { WorkHistory } from "@/shared/components/work-history";
import { WorkShares } from "@/shared/components/work-shares";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PhotoPreview } from "./photo-preview";
import { PropertyVisibilityNote } from "./property-visibility-note";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import {
  RecordNameLink,
  RecordPermissionNotice,
} from "@/shared/components/feedback/record-permission";
import { FormAlert, FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList, MutedNote } from "@/shared/components/feedback/page-parts";
import { Badge } from "@/shared/components/ui/badge";
import { Breadcrumb } from "@/shared/components/ui/breadcrumb";
import { Button } from "@/shared/components/ui/button";
import { Modal } from "@/shared/components/ui/modal";
import { Tabs } from "@/shared/components/ui/tabs";
import {
  formatArea,
  formatDDay,
  formatKrw,
  formatSeoulDate,
  formatSeoulDateTime,
} from "@/shared/lib/format";
import {
  confirmRemoval,
  EFFECT_CHANGED_COPY,
  isEffectStale,
  useDeletionEffect,
} from "@/shared/deletion-effect/deletion-effect";
import {
  DeletionEffectPending,
  DeletionEffectSummary,
} from "@/shared/deletion-effect/deletion-effect-summary";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useRecordPermission } from "@/shared/session/record-permission";
import { archiveProperty, restoreProperty } from "../api/property.api";
import type { PropertyDetail } from "../api/property.api";
import {
  ArchiveCompletedModal,
  PropertyArchiveGuide,
  CHECK_ARCHIVE_RESULT,
  archiveCompletionTitle,
} from "./archive-notices";
import { CONTRACT_STATUS_LABEL } from "@/features/contract/model/labels";
import { CoordinationStatusBadge } from "@/features/visit/components/coordination-status-badge";
import { isCoordinationStatus, statusLabel } from "@/features/visit/model/labels";
import { useCanFindMatchingCustomers } from "../hooks/matching-customers";
import { propertyKeys, usePropertyDetail } from "../hooks/property-queries";
import { dealTypeLabel, daysUntil } from "../model/format";
import {
  LEASE_SOURCE_LABEL,
  OCCUPANCY_LABEL,
  OWNER_OCCUPANT_ROLE_LABEL,
  STAGE_LABEL,
  STAGE_TONE,
  VISIT_RESULT_LABEL,
  labelOf,
  toneOf,
} from "../model/labels";
import { describePropertyError } from "../model/messages";
import { MatchingCustomersPanel } from "./matching-customers-panel";
import { OffersPanel } from "./offers-panel";
import { RelatedCustomerContact } from "./related-customer-contact";
import { SameBuildingNav } from "./same-building-nav";

const RELATED_ROW_CLASS =
  "flex min-h-8 items-center justify-between gap-3 rounded-control py-4 clickable-row";
const RELATED_CHEVRON_CLASS = "shrink-0 text-body font-bold text-ink-2";
const PYEONG_PER_SQUARE_METRE = 0.3025;
const pyeongFormat = new Intl.NumberFormat("ko-KR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: false,
});

function PropertyArea({ sqm }: { sqm: number | null | undefined }) {
  if (typeof sqm !== "number" || !Number.isFinite(sqm) || sqm <= 0) return <>미확인</>;
  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      <span>{formatArea(sqm)}</span>
      <span className="text-caption text-ink-2">
        약 {pyeongFormat.format(sqm * PYEONG_PER_SQUARE_METRE)}평
      </span>
    </span>
  );
}

function customValueText(type: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (type === "BOOLEAN") return value === true ? "예" : "아니오";
  return String(value);
}

/** 계약 전에 확인해 둘 항목. 점유 상태가 미확인이거나 면적이 비어 있으면 센다. */
function unconfirmedOf(property: PropertyDetail) {
  const missingAreas = [
    property.exclusiveAreaSqm,
    property.commonAreaSqm,
    property.supplyAreaSqm,
    property.landAreaSqm,
    property.grossFloorAreaSqm,
  ].filter((value) => typeof value !== "number").length;
  const isOccupancyUnknown = !property.occupancyStatus || property.occupancyStatus === "UNKNOWN";
  const parts = [
    ...(isOccupancyUnknown ? ["점유 상태"] : []),
    ...(missingAreas > 0 ? [`면적 ${missingAreas}개`] : []),
  ];
  return {
    count: missingAreas + (isOccupancyUnknown ? 1 : 0),
    // "점유 상태"와 "면적 N개"는 모두 받침 없이 끝나 조사 "가"가 맞다.
    subject: parts.join("와 "),
  };
}

const GROUP_TITLE_CLASS = "text-body font-bold text-ink";

/** 면적 숫자를 어디서 가져왔는지. 서버가 알려 주지 않으면 적지 않는다. */
function describeAreaSource(property: PropertyDetail): string | null {
  if (property.areaSource === "MANUAL") return "직접 입력한 면적입니다.";
  if (property.areaSource !== "OFFICIAL") return null;
  return property.areaSourceDate
    ? `건축물대장에서 가져온 면적입니다. 대장 기준일 ${formatSeoulDate(property.areaSourceDate)}`
    : "건축물대장에서 가져온 면적입니다.";
}

function BasicInfo({ property }: { property: PropertyDetail }) {
  const areaSource = describeAreaSource(property);
  const days = daysUntil(property.leaseEndDate, new Date());
  const unconfirmed = unconfirmedOf(property);
  return (
    <div className="flex flex-col gap-6">
      <section className="flex min-w-0 flex-col gap-4">
        <div className="flex items-center gap-2">
          <h3 className={GROUP_TITLE_CLASS}>기본</h3>
          {unconfirmed.count > 0 ? (
            <Badge tone="amber" statusGroup="warning">
              미확인 {unconfirmed.count}개
            </Badge>
          ) : null}
        </div>
        <DetailList
          layout="stacked"
          items={[
            {
              label: "주소",
              wide: true,
              value: property.address
                ? [property.address, property.addressDetail].filter(Boolean).join(" ")
                : null,
            },
            ...(property.buildingName === undefined
              ? []
              : [{ label: "건물명", value: property.buildingName }]),
            { label: "카테고리", value: property.categoryName },
            { label: "담당자", value: property.managingMemberName },
            {
              label: "입주 가능일",
              value: property.moveInNegotiable
                ? "협의"
                : property.moveInDate
                  ? formatSeoulDate(property.moveInDate)
                  : null,
            },
            { label: "점유 상태", value: labelOf(OCCUPANCY_LABEL, property.occupancyStatus) },
            {
              label: "임대 만기",
              value: property.leaseEndDate
                ? `${formatSeoulDate(property.leaseEndDate)} · ${labelOf(LEASE_SOURCE_LABEL, property.leaseEndSource)}${days === null ? "" : ` · ${formatDDay(days)}`}`
                : property.referenceLeaseEndDate
                  ? `${formatSeoulDate(property.referenceLeaseEndDate)} · 참고 (${property.referenceLeaseEndSource ?? "출처 없음"})`
                  : null,
            },
            {
              label: "관리비",
              value:
                typeof property.maintenanceFeeAmount !== "number"
                  ? null
                  : `${formatKrw(property.maintenanceFeeAmount)}${property.maintenanceFeeItems ? ` (${property.maintenanceFeeItems})` : ""}`,
            },
          ]}
        />
      </section>
      <section className="flex min-w-0 flex-col gap-4 border-t border-line pt-6">
        <h3 className={GROUP_TITLE_CLASS}>면적</h3>
        {areaSource ? <MutedNote>{areaSource}</MutedNote> : null}
        <DetailList
          layout="four"
          items={[
            {
              label: "전용면적",
              value: <PropertyArea sqm={property.exclusiveAreaSqm} />,
            },
            {
              label: "공용면적",
              value: <PropertyArea sqm={property.commonAreaSqm} />,
            },
            {
              label: "공급면적",
              value: <PropertyArea sqm={property.supplyAreaSqm} />,
            },
            {
              label: "대지면적",
              value: <PropertyArea sqm={property.landAreaSqm} />,
            },
            {
              label: "연면적",
              value: <PropertyArea sqm={property.grossFloorAreaSqm} />,
            },
          ]}
        />
      </section>
      <section className="flex min-w-0 flex-col gap-4 border-t border-line pt-6">
        <h3 className={GROUP_TITLE_CLASS}>설명·메모</h3>
        <DetailList
          layout="stacked"
          items={[
            { label: "설명", value: property.description, wide: true },
            { label: "내부 메모 (사무소 안에서만 보임)", value: property.memo, wide: true },
          ]}
        />
      </section>
      <details className="group border-t border-line pt-6">
        <summary className="flex min-h-8 cursor-pointer list-none items-center justify-between gap-4 text-body font-bold text-ink [&::-webkit-details-marker]:hidden">
          <span>카테고리 전용 정보 · {property.categoryName}</span>
          <span className="inline-flex h-8 items-center text-caption font-semibold text-primary">
            <span className="group-open:hidden">펼치기 ▾</span>
            <span className="hidden group-open:inline">접기 ▴</span>
          </span>
        </summary>
        <div className="mt-4">
          {property.customFields.length === 0 ? (
            <MutedNote>입력된 전용 정보가 없습니다.</MutedNote>
          ) : (
            <DetailList
              layout="stacked"
              items={property.customFields.map((item) => ({
                label: item.fieldName,
                value: customValueText(item.fieldType, item.value),
              }))}
            />
          )}
        </div>
      </details>
      {property.archivedCustomFields.length > 0 ? (
        <section aria-labelledby="archived-fields-title" className="flex flex-col gap-3">
          <h3 id="archived-fields-title" className="text-body font-semibold text-ink">
            이전 카테고리에서 보관된 값
          </h3>
          <DetailList
            items={property.archivedCustomFields.map((item) => ({
              label: `${item.previousCategoryName} · ${item.fieldName}`,
              value: customValueText(item.fieldType, item.value),
            }))}
          />
        </section>
      ) : null}
    </div>
  );
}

function RelationPanel({ property }: { property: PropertyDetail }) {
  const unlinkedVisits = property.unlinkedVisits ?? [];
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h3 className="text-body font-semibold text-ink">소유·점유 관계</h3>
        {property.ownerOccupants.length === 0 ? (
          <MutedNote>
            연결된 소유자나 점유자가 없습니다. 고객 상세에서 연결할 수 있습니다.
          </MutedNote>
        ) : (
          <ul className="flex flex-col gap-2">
            {property.ownerOccupants.map((item) => (
              <li
                key={item.linkId}
                className="flex flex-wrap items-center gap-3 text-body text-ink"
              >
                <Badge tone={item.role === "OWNER" ? "green" : "teal"}>
                  {OWNER_OCCUPANT_ROLE_LABEL[item.role]}
                </Badge>
                <RecordNameLink name={item.customerName} href={`/customers/${item.customerId}`} />
                <span className="text-caption text-ink-2">
                  {formatSeoulDate(item.startDate)} ~{" "}
                  {item.endDate ? formatSeoulDate(item.endDate) : "현재"}
                </span>
                <RelatedCustomerContact customerId={item.customerId} name={item.customerName} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h3 className="text-body font-semibold text-ink">진행 중인 방문 조율</h3>
        {property.activeCoordinations.length === 0 ? (
          <MutedNote>진행 중인 방문 조율이 없습니다.</MutedNote>
        ) : (
          <ul className="flex flex-col gap-2">
            {property.activeCoordinations.map((item) => (
              <li
                key={item.coordinationId}
                className="flex flex-wrap items-center gap-2 text-body text-ink"
              >
                <Link
                  href={`/coordinations/${item.coordinationId}`}
                  className="font-semibold text-primary hover:underline"
                >
                  {item.customerName}
                </Link>
                <CoordinationStatusBadge status={item.status} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h3 className="text-body font-semibold text-ink">방문 이력</h3>
        {property.visits.length + unlinkedVisits.length === 0 ? (
          <MutedNote>기록된 방문이 없습니다.</MutedNote>
        ) : (
          <ul className="flex flex-col gap-2">
            {property.visits.map((visit) => (
              <li key={visit.scheduleItemId} className="text-body text-ink">
                <Link
                  href={`/coordinations/${visit.coordinationId}`}
                  className="font-semibold text-primary hover:underline"
                >
                  {visit.scheduledStartAt
                    ? formatSeoulDateTime(visit.scheduledStartAt)
                    : "일정 미확정"}
                </Link>{" "}
                · {visit.customerName} · {labelOf(VISIT_RESULT_LABEL, visit.result)}
                {visit.directlyRecorded ? " · 직접 기록" : ""}
              </li>
            ))}
            {unlinkedVisits.map((visit) => (
              <li key={visit.scheduleItemId} className="text-body text-ink">
                <Link
                  href={`/coordinations/${visit.coordinationId}`}
                  className="font-semibold text-primary hover:underline"
                >
                  {visit.scheduledStartAt
                    ? formatSeoulDateTime(visit.scheduledStartAt)
                    : "일정 미확정"}
                </Link>{" "}
                · 고객 미지정 · {labelOf(VISIT_RESULT_LABEL, visit.result)}
                {visit.directlyRecorded ? " · 직접 기록" : ""}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h3 className="text-body font-semibold text-ink">연결된 계약</h3>
        {property.contracts.length === 0 ? (
          <MutedNote>연결된 계약이 없습니다.</MutedNote>
        ) : (
          <ul className="flex flex-col gap-2">
            {property.contracts.map((contract) => (
              <li key={contract.contractId} className="text-body text-ink">
                <Link
                  href={`/contracts/${contract.contractId}`}
                  className="font-semibold text-primary hover:underline"
                >
                  {dealTypeLabel(contract.dealType)} ·{" "}
                  {labelOf(CONTRACT_STATUS_LABEL, contract.contractStatus)}
                </Link>
                {contract.signedDate ? ` · 체결 ${formatSeoulDate(contract.signedDate)}` : ""}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function PhotosPanel({ property, canEdit }: { property: PropertyDetail; canEdit: boolean }) {
  if (property.photos.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <MutedNote>등록된 사진이 없습니다.</MutedNote>
        {property.deletedAt || !canEdit ? null : (
          <Link
            href={`/properties/${property.propertyId}/edit`}
            className="w-fit text-caption font-semibold text-primary hover:underline"
          >
            수정 화면에서 사진 추가하기
          </Link>
        )}
      </div>
    );
  }
  const sorted = [...property.photos].sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {sorted.map((photo) => (
        <li key={photo.photoId} className="flex flex-col gap-2">
          <PhotoPreview
            large
            url={photo.url}
            alt={photo.description ?? `매물 사진 ${photo.sortOrder}`}
            saved={{ propertyId: property.propertyId, photoId: photo.photoId }}
          />
          {photo.description ? (
            <p className="text-caption text-ink-2">{photo.description}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function ArchiveDialog({ property, onClose }: { property: PropertyDetail; onClose: () => void }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  const blockers = {
    coordinations: property.activeCoordinations,
    contracts: property.contracts.filter((contract) => contract.contractStatus === "SIGNED"),
  };
  const removal = useDeletionEffect("properties", property.propertyId);
  const { effect } = removal;
  const hasBlockers = blockers.coordinations.length > 0 || blockers.contracts.length > 0;
  const isBlocked = hasBlockers || !removal.canSend;
  const isDeletion = effect?.effect === "DELETE";
  const mutation = useMutation({
    mutationFn: async () => {
      const result = await archiveProperty({ ...property, expectedEffect: removal.expected });
      return removal.isSupported ? confirmRemoval("properties", property.propertyId) : result;
    },
    onError: async (caught) => {
      await queryClient.invalidateQueries({ queryKey: propertyKeys.detail(property.propertyId) });
      if (removal.isSupported && isEffectStale(caught)) {
        setError(EFFECT_CHANGED_COPY);
        await removal.recheck();
        return;
      }
      setError(describePropertyError(caught, "매물을 보관하지 못했습니다. 다시 시도해 주세요."));
    },
  });
  if (mutation.isSuccess) {
    // 완전히 삭제된 임시저장 매물의 상세를 다시 불러오면 404 화면이 안내 위에 뜨므로 확인 뒤에 정리한다.
    return (
      <ArchiveCompletedModal
        title={
          mutation.data === "deleted"
            ? "매물을 영구 삭제했습니다."
            : archiveCompletionTitle([mutation.data])
        }
        onConfirm={() => {
          queryClient.removeQueries({ queryKey: propertyKeys.detail(property.propertyId) });
          void queryClient.invalidateQueries({ queryKey: propertyKeys.all });
          router.push("/properties");
        }}
      >
        {mutation.data === "unconfirmed" ? <p>{CHECK_ARCHIVE_RESULT}</p> : null}
      </ArchiveCompletedModal>
    );
  }
  return (
    <Modal
      size="notice"
      isOpen
      title={isDeletion ? "매물 영구 삭제" : "매물 보관"}
      onClose={onClose}
      footer={
        <>
          <Button variant="cancel" onClick={onClose} disabled={mutation.isPending}>
            취소
          </Button>
          <Button
            isLoading={mutation.isPending}
            disabled={isBlocked}
            onClick={() => {
              setError(undefined);
              mutation.mutate();
            }}
          >
            {isDeletion ? "영구 삭제" : "보관"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {effect ? <DeletionEffectSummary effect={effect} /> : null}
        {removal.status !== "off" && removal.status !== "ready" ? (
          <DeletionEffectPending status={removal.status} onRecheck={() => void removal.recheck()} />
        ) : null}
        {hasBlockers ? (
          <>
            <p>진행 중인 방문 조율이나 계약을 정리하기 전에는 보관할 수 없습니다.</p>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {blockers.coordinations.map((item) => (
                <li key={`c-${item.coordinationId}`}>
                  방문 조율 {item.customerName} ·{" "}
                  {isCoordinationStatus(item.status) ? statusLabel(item.status) : "진행 중"}
                </li>
              ))}
              {blockers.contracts.map((item) => (
                <li key={`k-${item.contractId}`}>
                  계약 {dealTypeLabel(item.dealType)} ·{" "}
                  {labelOf(CONTRACT_STATUS_LABEL, item.contractStatus)}
                </li>
              ))}
            </ul>
            <p className="text-caption text-ink-2">
              다른 사무소의 예정된 확정 방문이 있어도 보관할 수 없습니다.
            </p>
          </>
        ) : isBlocked || isDeletion ? null : (
          <PropertyArchiveGuide
            draftCount={!effect && property.registrationStage === "DRAFT" ? 1 : 0}
          />
        )}
        {error ? <FormAlert>{error}</FormAlert> : null}
      </div>
    </Modal>
  );
}

function DetailBody({ property }: { property: PropertyDetail }) {
  const queryClient = useQueryClient();
  const { isReadOnly } = useOfficeAccess();
  const [selectedTab, setTab] = useState("info");
  const canFindCustomers = useCanFindMatchingCustomers();
  // 찾기를 더 제공하지 않게 되면 빈 탭에 남지 않고 기본 정보로 돌아간다.
  const tab = selectedTab === "matching" && !canFindCustomers ? "info" : selectedTab;
  const [isArchiveOpen, setIsArchiveOpen] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const isArchived = Boolean(property.deletedAt);
  const permission = useRecordPermission(
    "PROPERTY",
    property.propertyId,
    property.managingMembershipId,
  );
  const isDraft = property.registrationStage === "DRAFT";
  const unconfirmed = unconfirmedOf(property);
  const linkClass =
    "inline-flex h-10 items-center rounded-control border border-line px-4 text-body font-semibold text-ink clickable-control";

  const restoreMutation = useMutation({
    mutationFn: () => restoreProperty(property.propertyId),
    onSuccess: async (restored) => {
      setError(undefined);
      setNotice(
        restored.registrationStage === "DRAFT"
          ? "매물을 복원했습니다. 주소와 담당자가 비어 있거나 유효하지 않아 임시저장 상태로 돌아왔습니다. 수정에서 주소와 담당자를 채워 활성 등록을 마쳐 주세요."
          : "매물을 복원했습니다.",
      );
      await queryClient.invalidateQueries({ queryKey: propertyKeys.all });
    },
    onError: (caught) => setError(describePropertyError(caught, "매물을 복원하지 못했습니다.")),
  });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <Breadcrumb
            items={[{ label: "매물 관리", href: "/properties" }, { label: "매물 상세" }]}
          />
          <h1 className="text-h1 font-bold text-ink">{property.name}</h1>
          <div className="flex flex-wrap items-center gap-3">
            {isArchived ? (
              <Badge tone="gray" statusGroup="neutral">
                보관됨
              </Badge>
            ) : (
              <Badge
                tone={toneOf(STAGE_TONE, property.registrationStage)}
                statusGroup={isDraft ? "neutral" : "success"}
              >
                {labelOf(STAGE_LABEL, property.registrationStage)}
              </Badge>
            )}
            <span className="text-caption text-ink-2">
              {property.categoryName}
              {property.managingMemberName ? ` · 담당 ${property.managingMemberName}` : ""}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/properties" className={linkClass}>
            목록
          </Link>
          {isArchived ? (
            permission.canManage ? (
              <Button
                isLoading={restoreMutation.isPending}
                disabled={isReadOnly}
                onClick={() => restoreMutation.mutate()}
              >
                복원
              </Button>
            ) : null
          ) : (
            <>
              {permission.canManage ? (
                <MoreMenu
                  triggerClassName={`${linkClass} w-10 justify-center px-0 font-bold`}
                  isArchiveDisabled={isReadOnly}
                  onArchive={() => setIsArchiveOpen(true)}
                />
              ) : null}
              {permission.canEdit ? (
                <>
                  <Link href={`/properties/${property.propertyId}/edit`} className={linkClass}>
                    수정
                  </Link>
                  <Link
                    href={`/contracts/new?propertyId=${property.propertyId}`}
                    className={linkClass}
                  >
                    계약 등록
                  </Link>
                </>
              ) : null}
              {!isDraft ? (
                <Link
                  href={`/coordinations/new?propertyId=${property.propertyId}`}
                  className="inline-flex h-10 items-center rounded-control bg-primary px-4 text-body font-semibold text-white hover:bg-primary-hover"
                >
                  방문 조율 시작
                </Link>
              ) : null}
            </>
          )}
        </div>
      </header>
      <RecordPermissionNotice permission={permission} />
      <PropertyVisibilityNote />
      {notice ? <FormNotice>{notice}</FormNotice> : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      {isArchived ? (
        <FormNotice>보관된 매물입니다. 수정하려면 먼저 복원해 주세요.</FormNotice>
      ) : null}
      {!isArchived && property.address?.trim() ? (
        <SameBuildingNav propertyId={property.propertyId} address={property.address} />
      ) : null}
      {!isArchived && !isDraft ? (
        <WorkShares
          targetType="PROPERTY"
          targetId={property.propertyId}
          disabled={!permission.canManage}
        />
      ) : null}
      {!isDraft ? <WorkHistory targetType="PROPERTY" targetId={property.propertyId} /> : null}
      <EditHistory targetType="PROPERTY" targetId={property.propertyId} />
      {isDraft && !isArchived ? (
        <p className="text-caption text-ink-2">
          활성 등록을 마치면 방문 조율을 시작할 수 있습니다.
        </p>
      ) : null}
      <div
        className={
          isArchived
            ? undefined
            : "grid min-w-0 items-start gap-6 min-[1200px]:grid-cols-[minmax(0,2.044fr)_minmax(0,1fr)]"
        }
      >
        <section className="min-w-0 rounded-card-flat border border-line bg-white px-4 pb-4 sm:px-6 sm:pb-6">
          <Tabs
            label="매물 상세"
            variant="card"
            activeKey={tab}
            onActiveKeyChange={setTab}
            items={[
              { key: "info", label: "기본 정보", panel: <BasicInfo property={property} /> },
              {
                key: "offers",
                label: "거래 제안",
                panel: (
                  <OffersPanel
                    propertyId={property.propertyId}
                    categoryName={property.categoryName}
                    isArchived={isArchived}
                    canEdit={permission.canEdit}
                  />
                ),
              },
              {
                key: "relations",
                label: "소유·점유·이력",
                panel: <RelationPanel property={property} />,
              },
              {
                key: "photos",
                label: "사진",
                panel: <PhotosPanel property={property} canEdit={permission.canEdit} />,
              },
              ...(canFindCustomers
                ? [
                    {
                      key: "matching",
                      label: "맞는 고객",
                      panel: <MatchingCustomersPanel propertyId={property.propertyId} />,
                    },
                  ]
                : []),
            ]}
          />
        </section>
        {isArchived ? null : (
          <div className="flex min-w-0 flex-col gap-4 min-[1200px]:sticky min-[1200px]:top-24">
            <aside
              aria-labelledby="property-related-title"
              className="rounded-card-flat border border-line bg-white p-6"
            >
              <h2 id="property-related-title" className="text-body font-bold text-ink">
                관련 업무
              </h2>
              <ul className="divide-y divide-line">
                {[
                  {
                    href: "access-approvals",
                    label: "출입 승인",
                    description: "승인자와 출입 조건을 관리합니다.",
                  },
                  {
                    href: "cross-office",
                    label: "다른 사무소 신청 현황",
                    description: "같은 매물에 들어온 다른 사무소의 방문 신청을 봅니다.",
                  },
                ].map((item) => (
                  <li key={item.href}>
                    <Link
                      href={`/properties/${property.propertyId}/${item.href}`}
                      aria-label={item.label}
                      className={RELATED_ROW_CLASS}
                    >
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-body font-semibold text-ink">{item.label}</span>
                        <span className="text-caption text-ink-2">{item.description}</span>
                      </span>
                      <span aria-hidden="true" className={RELATED_CHEVRON_CLASS}>
                        ›
                      </span>
                    </Link>
                  </li>
                ))}
                <li>
                  <button
                    type="button"
                    onClick={() => setTab("relations")}
                    className={`${RELATED_ROW_CLASS} w-full text-left`}
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-body font-semibold text-ink">진행 중인 방문 조율</span>
                      <span className="text-caption text-ink-2">
                        {property.activeCoordinations.length
                          ? `진행 중인 방문 조율 ${property.activeCoordinations.length}건을 확인합니다.`
                          : "이 매물이 포함된 조율이 없습니다."}
                      </span>
                    </span>
                    <span aria-hidden="true" className={RELATED_CHEVRON_CLASS}>
                      ›
                    </span>
                  </button>
                </li>
              </ul>
            </aside>
            {unconfirmed.count > 0 ? (
              <section
                aria-labelledby="property-unconfirmed-title"
                className="flex flex-col gap-2 rounded-card-flat bg-status-warning-bg p-5"
              >
                <h2
                  id="property-unconfirmed-title"
                  className="text-body font-semibold text-status-warning-text"
                >
                  확인이 필요한 항목 {unconfirmed.count}개
                </h2>
                <p className="text-caption text-ink">
                  {unconfirmed.subject}가 미확인입니다. 계약 등록 전에 확인해 채워 두세요.
                </p>
                {permission.canEdit ? (
                  <Link
                    href={`/properties/${property.propertyId}/edit`}
                    className="inline-flex h-8 w-fit items-center text-caption font-semibold text-primary hover:underline"
                  >
                    수정해서 채우기
                  </Link>
                ) : null}
              </section>
            ) : null}
          </div>
        )}
      </div>
      {isArchiveOpen ? (
        <ArchiveDialog property={property} onClose={() => setIsArchiveOpen(false)} />
      ) : null}
    </div>
  );
}

/**
 * 상단 ⋯ 메뉴. 열면 첫 항목으로 포커스를 옮기고, Esc나 바깥 클릭으로 닫는다.
 * Esc로 닫거나 항목을 고르면 ⋯ 버튼으로 포커스를 돌려준다(보관 확인 창이 닫힐 때도 ⋯로 돌아온다).
 */
function MoreMenu({
  triggerClassName,
  isArchiveDisabled,
  onArchive,
}: {
  triggerClassName: string;
  isArchiveDisabled: boolean;
  onArchive: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const menuId = useId();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const firstItemRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    firstItemRef.current?.focus();
    function onPointerDown(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setIsOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={wrapperRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label="더보기"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        onClick={() => setIsOpen((open) => !open)}
        className={triggerClassName}
      >
        ⋯
      </button>
      {isOpen ? (
        <div
          id={menuId}
          className="absolute left-0 top-full z-10 mt-2 w-[220px] rounded-xl border border-line bg-white p-2 shadow-popup"
        >
          <button
            ref={firstItemRef}
            type="button"
            disabled={isArchiveDisabled}
            aria-labelledby="property-archive-menu-title"
            aria-describedby="property-archive-menu-description"
            onClick={() => {
              // 확인 창이 닫힐 때 돌아올 자리로 ⋯ 버튼을 먼저 잡아 둔다.
              triggerRef.current?.focus();
              setIsOpen(false);
              onArchive();
            }}
            className="flex w-full flex-col gap-0.5 rounded-control px-3 py-2.5 text-left text-caption hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span id="property-archive-menu-title" className="font-semibold text-ink">
              매물 보관
            </span>
            <span id="property-archive-menu-description" className="text-ink-2">
              목록에서 숨기고 기록은 남깁니다.
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function PropertyDetailScreen({ propertyId }: { propertyId: number }) {
  const query = usePropertyDetail(propertyId);
  return (
    <QueryGate query={query} loadingLabel="매물 정보를 불러오는 중입니다.">
      {(property) => <DetailBody property={property} />}
    </QueryGate>
  );
}
