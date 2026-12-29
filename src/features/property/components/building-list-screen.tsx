"use client";

import { useEffect, useState } from "react";
import { isTemporaryFailure, toErrorScreenKind } from "@/shared/api/error-kind";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { PageSkeleton } from "@/shared/components/feedback/skeleton";
import { Button } from "@/shared/components/ui/button";
import { CreateLink } from "@/shared/components/ui/create-link";
import { PageHeader } from "@/shared/components/ui/page-header";
import { useListReturnState } from "@/shared/hooks/use-list-return-state";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useBuildingList } from "../hooks/property-queries";
import { ALL_DONGS, buildingCountText } from "../model/building";
import { describePropertyError } from "../model/messages";
import { BuildingUnitsView, BuildingsUnavailable } from "./building-units";

const PATH = "/properties/buildings";
const DEFAULTS = { address: "", dong: ALL_DONGS };
// 주소는 방문 기록과 주소창에 남기지 않는다.
const PRIVATE_KEYS = ["address", "dong"] as const;

const LIST_CRUMB = { label: "매물 관리", href: "/properties" };

/** 건물 목록과 고른 건물의 호실. 호실에서 상세로 갔다가 뒤로 오면 보던 건물을 되살린다. */
export function BuildingListRoute() {
  const { key, restored, save } = useListReturnState({
    path: PATH,
    defaults: DEFAULTS,
    privateKeys: PRIVATE_KEYS,
  });
  return <BuildingListScreen key={key} restored={restored} onStateChange={save} />;
}

function BuildingListScreen({
  restored,
  onStateChange,
}: {
  restored: typeof DEFAULTS;
  onStateChange: (state: typeof DEFAULTS) => void;
}) {
  const [state, setState] = useState(restored);
  useEffect(() => onStateChange(state), [state, onStateChange]);

  if (state.address === "") {
    return (
      <BuildingList
        onSelect={(address) => {
          // 방문 기록을 하나 더해, 뒤로 가면 건물 목록으로 돌아오게 한다. 표시는 저장 effect가 새 기록에 남긴다.
          window.history.pushState(null, "", window.location.href);
          document.documentElement.scrollTop = 0;
          setState({ address, dong: ALL_DONGS });
        }}
      />
    );
  }
  return (
    <BuildingUnitsView
      address={state.address}
      breadcrumb={[LIST_CRUMB, { label: "건물별 매물", href: PATH }, { label: "호실" }]}
      dong={state.dong}
      onDongChange={(dong) => setState((current) => ({ ...current, dong }))}
    />
  );
}

function BuildingList({ onSelect }: { onSelect: (address: string) => void }) {
  const query = useBuildingList();
  const { isReadOnly } = useOfficeAccess();
  if (query.isPending) return <PageSkeleton label="건물 목록을 불러오는 중입니다." />;
  if (query.isError && (!query.data || !isTemporaryFailure(query.error))) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }
  const pages = query.data?.pages ?? [];
  if (pages[0] === null) return <BuildingsUnavailable />;
  const buildings = pages.flatMap((page) => page?.items ?? []);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="건물별 매물"
        layout="detail"
        description="주소가 같은 매물을 묶어 보여 줍니다. 도로명과 지번처럼 주소를 다르게 적은 매물은 따로 나옵니다."
        breadcrumb={[LIST_CRUMB, { label: "건물별 매물" }]}
      />
      {buildings.length === 0 && !query.hasNextPage ? (
        <EmptyState
          title="주소가 있는 매물이 없습니다."
          description="매물에 주소를 입력하면 같은 건물끼리 묶어 보여 줍니다."
          action={
            <CreateLink href="/properties/new" isDisabled={isReadOnly}>
              매물 등록
            </CreateLink>
          }
        />
      ) : (
        <ul
          aria-label="건물 목록"
          className="divide-y divide-line rounded-card-flat border border-line bg-white px-2"
        >
          {buildings.map((building) => (
            <li key={building.address}>
              <button
                type="button"
                onClick={() => onSelect(building.address)}
                className="flex min-h-14 w-full items-center justify-between gap-3 rounded-control px-2 py-3 text-left clickable-row"
              >
                <span className="min-w-0 break-words text-body font-semibold text-ink">
                  {building.address}
                </span>{" "}
                <span className="flex shrink-0 items-center gap-3 text-caption text-ink-2">
                  {buildingCountText(building)}
                  <span aria-hidden="true" className="text-body font-bold">
                    ›
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {query.isError ? (
        <FormAlert>
          {describePropertyError(query.error, "건물 목록을 이어서 불러오지 못했습니다.")}
        </FormAlert>
      ) : null}
      {query.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            variant="ghost"
            isLoading={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            건물 더 보기
          </Button>
        </div>
      ) : null}
    </div>
  );
}
