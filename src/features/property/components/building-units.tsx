"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { Badge } from "@/shared/components/ui/badge";
import type { BreadcrumbItem } from "@/shared/components/ui/breadcrumb";
import { CallLink } from "@/shared/components/ui/call-link";
import { Chip } from "@/shared/components/ui/chip";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { cn } from "@/shared/lib/cn";
import { formatArea } from "@/shared/lib/format";
import type { BuildingUnit, BuildingUnits } from "../api/property-buildings.api";
import { propertyKeys, useBuildingUnits } from "../hooks/property-queries";
import {
  ALL_DONGS,
  buildingCountText,
  dongChoiceOf,
  toDongParam,
  unitLabel,
} from "../model/building";
import { dealTypeLabel, formatOfferPrice } from "../model/format";
import { OCCUPANCY_LABEL, OWNER_OCCUPANT_ROLE_LABEL, STAGE_LABEL, labelOf } from "../model/labels";
import { CoverPhotoDialog, CoverThumbnail } from "./cover-thumbnail";
import type { CoverTarget } from "./cover-thumbnail";

/** 건물 묶음이 없는 서버에서 주소로 바로 들어온 경우의 안내 */
export function BuildingsUnavailable() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="건물별 매물" />
      <EmptyState
        title="건물별 보기를 아직 사용할 수 없습니다."
        description="매물 목록에서 주소로 검색해 주세요."
        action={<SecondaryLink href="/properties">매물 목록으로</SecondaryLink>}
      />
    </div>
  );
}

/** 한 건물의 매물을 동·호 순서로 보여 준다. */
export function BuildingUnitsView({
  address,
  breadcrumb,
  currentPropertyId,
  dong,
  onDongChange,
}: {
  address: string;
  breadcrumb: readonly BreadcrumbItem[];
  /** 이 화면을 연 매물. 목록에서 어느 호실인지 표시한다. */
  currentPropertyId?: number;
  dong: string;
  onDongChange: (dong: string) => void;
}) {
  const client = useQueryClient();
  const query = useBuildingUnits(address, toDongParam(dong));
  // 받아 둔 옛 결과를 다시 확인하는 중이거나 확인에 실패했으면 사라졌다고 보지 않는다.
  const isDongGone =
    dong !== ALL_DONGS &&
    query.isSuccess &&
    !query.isFetching &&
    !query.isPlaceholderData &&
    !!query.data &&
    !query.data.dongs.some((item) => dongChoiceOf(item.dong) === dong);
  useEffect(() => {
    if (!isDongGone) return;
    // 고른 동의 매물이 모두 사라졌다. 받아 둔 목록에는 그 동이 남아 있을 수 있어 새로 읽게 하고 동 구분을 푼다.
    void client.invalidateQueries({
      queryKey: propertyKeys.buildingUnitsAll(address),
      refetchType: "none",
    });
    onDongChange(ALL_DONGS);
    // 비어 있는 결과를 남겨 두면 그 동에 매물이 다시 생겼을 때 옛 결과가 먼저 보인다.
    client.removeQueries({
      queryKey: propertyKeys.buildingUnits(address, toDongParam(dong)),
      exact: true,
    });
  }, [isDongGone, client, address, dong, onDongChange]);
  const [enlarged, setEnlarged] = useState<CoverTarget | null>(null);
  return (
    <QueryGate query={query} loadingLabel="호실을 불러오는 중입니다.">
      {(data) =>
        data === null ? (
          <BuildingsUnavailable />
        ) : (
          <div className="flex flex-col gap-6">
            <PageHeader
              title={address}
              layout="detail"
              description={`주소가 같은 매물 ${buildingCountText(data)}`}
              breadcrumb={breadcrumb}
            />
            <DongChoices data={data} dong={dong} onDongChange={onDongChange} />
            <LimitNotice data={data} dong={dong} />
            {data.units.length === 0 ? (
              <EmptyState
                title="보여 줄 매물이 없습니다."
                description="매물이 보관되었거나 주소가 바뀌었을 수 있습니다."
                action={<SecondaryLink href="/properties">매물 목록으로</SecondaryLink>}
              />
            ) : (
              <ul
                aria-label="호실 목록"
                aria-busy={query.isPlaceholderData || undefined}
                className={cn(
                  "grid grid-cols-1 gap-4 min-[1200px]:grid-cols-2",
                  query.isPlaceholderData && "opacity-60",
                )}
              >
                {data.units.map((unit) => (
                  <UnitCard
                    key={unit.propertyId}
                    unit={unit}
                    isCurrent={unit.propertyId === currentPropertyId}
                    onEnlarge={setEnlarged}
                  />
                ))}
              </ul>
            )}
            {enlarged ? (
              <CoverPhotoDialog target={enlarged} onClose={() => setEnlarged(null)} />
            ) : null}
          </div>
        )
      }
    </QueryGate>
  );
}

function DongChoices({
  data,
  dong,
  onDongChange,
}: {
  data: BuildingUnits;
  dong: string;
  onDongChange: (dong: string) => void;
}) {
  if (data.dongs.length < 2) return null;
  const choices = [
    { value: ALL_DONGS, label: "동 구분 없이" },
    ...data.dongs.map((item) => ({
      value: dongChoiceOf(item.dong),
      label: `${item.dong ? `${item.dong}동` : "동 정보 없음"} ${buildingCountText({ propertyCount: item.propertyCount, countCapped: false })}`,
    })),
  ];
  return (
    <div role="group" aria-label="동 선택" className="flex flex-wrap gap-2">
      {choices.map((choice) => (
        <Chip
          key={choice.value}
          emphasis="subtle"
          isSelected={dong === choice.value}
          onClick={() => onDongChange(choice.value)}
        >
          {choice.label}
        </Chip>
      ))}
    </div>
  );
}

function LimitNotice({ data, dong }: { data: BuildingUnits; dong: string }) {
  if (!data.unitsTruncated && !data.countCapped) return null;
  const canNarrow = dong === ALL_DONGS && data.dongs.length > 1;
  return (
    <FormNotice>
      {data.countCapped
        ? `매물이 많아 ${buildingCountText({ ...data, countCapped: false })}까지만 묶었습니다. `
        : ""}
      {data.unitsTruncated
        ? `호실이 많아 앞에서부터 ${data.units.length}건만 보입니다. ${
            canNarrow ? "동을 골라 주세요." : "나머지는 매물 목록에서 검색해 주세요."
          }`
        : "보이지 않는 매물은 매물 목록에서 검색해 주세요."}
    </FormNotice>
  );
}

function UnitCard({
  unit,
  isCurrent,
  onEnlarge,
}: {
  unit: BuildingUnit;
  isCurrent: boolean;
  onEnlarge: (target: CoverTarget) => void;
}) {
  const label = unitLabel(unit);
  return (
    <li className="flex min-w-0 gap-4 rounded-card-flat border border-line bg-white p-4">
      <CoverThumbnail
        propertyId={unit.propertyId}
        name={unit.name}
        cover={unit.coverPhoto}
        onOpen={onEnlarge}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/properties/${unit.propertyId}`}
            className="min-w-0 break-words text-body font-bold text-ink hover:text-primary hover:underline"
          >
            {label}
          </Link>
          {isCurrent ? <Badge tone="blue">보던 매물</Badge> : null}
          {unit.registrationStage === "DRAFT" ? (
            <Badge tone="gray" statusGroup="neutral">
              {STAGE_LABEL.DRAFT}
            </Badge>
          ) : null}
        </div>
        {label === unit.name ? null : (
          <p className="break-words text-caption text-ink-2">{unit.name}</p>
        )}
        <p className="text-caption text-ink-2">
          전용면적{" "}
          {typeof unit.exclusiveAreaSqm === "number" ? formatArea(unit.exclusiveAreaSqm) : "미입력"}{" "}
          · 점유 {labelOf(OCCUPANCY_LABEL, unit.occupancyStatus)}
        </p>
        {unit.offers.length === 0 ? (
          <p className="text-caption text-muted">진행 중인 거래 제안 없음</p>
        ) : (
          <ul className="flex flex-col gap-1 text-body text-ink">
            {unit.offers.map((offer) => (
              <li key={`${offer.dealType}-${formatOfferPrice(offer)}`}>
                {dealTypeLabel(offer.dealType)} {formatOfferPrice(offer)}
              </li>
            ))}
          </ul>
        )}
        {unit.people.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {unit.people.map((person) => (
              <li
                key={`${person.role}-${person.customerId}`}
                className="flex flex-wrap items-center gap-2 text-caption text-ink"
              >
                <span className="text-ink-2">
                  {labelOf(OWNER_OCCUPANT_ROLE_LABEL, person.role)}
                </span>
                <Link
                  href={`/customers/${person.customerId}`}
                  className="inline-flex min-h-6 items-center font-semibold text-primary hover:underline"
                >
                  {person.name}
                </Link>
                <CallLink phone={person.phone} name={person.name} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </li>
  );
}
