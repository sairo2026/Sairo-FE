"use client";

import Link from "next/link";
import { Button } from "@/shared/components/ui/button";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import type { BuildingUnit } from "../api/property-buildings.api";
import { useBuildingUnits } from "../hooks/property-queries";
import { buildingCountText, unitLabel } from "../model/building";

/**
 * 매물 상세에서 같은 건물의 앞뒤 호실로 바로 옮겨 간다. 건물에 이 매물뿐이거나 서버가 묶음을 제공하지 않으면
 * 아무것도 보이지 않는다. 같은 건물 안에서 옮기는 동안에는 받아 둔 호실 목록을 다시 쓴다.
 */
export function SameBuildingNav({ propertyId, address }: { propertyId: number; address: string }) {
  const query = useBuildingUnits(address, null);
  const { data } = query;
  if (!data) {
    if (!query.isError) return null;
    return (
      <div className="flex flex-wrap items-center gap-3 text-caption text-ink-2">
        <p role="status">같은 건물의 호실을 불러오지 못했습니다.</p>
        <Button
          size="sm"
          variant="ghost"
          isLoading={query.isFetching}
          onClick={() => void query.refetch()}
        >
          다시 불러오기
        </Button>
      </div>
    );
  }
  if (data.propertyCount < 2) return null;
  const index = data.units.findIndex((unit) => unit.propertyId === propertyId);
  const previous = index > 0 ? data.units[index - 1] : undefined;
  const next = index >= 0 ? data.units[index + 1] : undefined;
  return (
    <nav
      aria-label="같은 건물 호실"
      className="flex flex-wrap items-center gap-2 rounded-card-flat border border-line bg-white px-4 py-3"
    >
      <p className="mr-auto text-caption text-ink-2">주소가 같은 매물 {buildingCountText(data)}</p>
      {previous ? <UnitLink unit={previous} direction="이전 호실" /> : null}
      {next ? <UnitLink unit={next} direction="다음 호실" /> : null}
      <SecondaryLink size="sm" href={`/properties/${propertyId}/building`}>
        같은 건물 호실 보기
      </SecondaryLink>
    </nav>
  );
}

function UnitLink({
  unit,
  direction,
}: {
  unit: BuildingUnit;
  direction: "이전 호실" | "다음 호실";
}) {
  return (
    <Link
      href={`/properties/${unit.propertyId}`}
      className="inline-flex h-9 max-w-full min-w-0 items-center gap-1 rounded-control border border-line bg-white px-3.5 text-caption text-ink-2 clickable-control"
    >
      <span className="shrink-0">{direction}</span>{" "}
      <span className="truncate font-semibold text-ink">{unitLabel(unit)}</span>
    </Link>
  );
}
