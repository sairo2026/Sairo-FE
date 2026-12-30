"use client";

import { useState } from "react";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { usePropertyDetail } from "../hooks/property-queries";
import { ALL_DONGS } from "../model/building";
import { BuildingUnitsView } from "./building-units";

/** 매물 상세에서 여는 같은 건물의 호실 목록 */
export function PropertyBuildingScreen({ propertyId }: { propertyId: number }) {
  const query = usePropertyDetail(propertyId);
  const [dong, setDong] = useState(ALL_DONGS);
  const breadcrumb = [
    { label: "매물 관리", href: "/properties" },
    { label: "매물 상세", href: `/properties/${propertyId}` },
    { label: "같은 건물 호실" },
  ];
  return (
    <QueryGate query={query} loadingLabel="매물 정보를 불러오는 중입니다.">
      {(property) =>
        property.address?.trim() ? (
          <BuildingUnitsView
            address={property.address}
            breadcrumb={breadcrumb}
            currentPropertyId={propertyId}
            dong={dong}
            onDongChange={setDong}
          />
        ) : (
          <div className="flex flex-col gap-6">
            <PageHeader title="같은 건물 호실" layout="detail" breadcrumb={breadcrumb} />
            <EmptyState
              title="이 매물에는 주소가 없습니다."
              description="주소를 입력하면 같은 건물의 호실을 함께 볼 수 있습니다."
              action={
                <SecondaryLink href={`/properties/${propertyId}/edit`}>주소 입력하기</SecondaryLink>
              }
            />
          </div>
        )
      }
    </QueryGate>
  );
}
