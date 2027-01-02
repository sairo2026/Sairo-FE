"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { BulkJobDialog } from "@/shared/components/bulk-jobs/bulk-job-dialog";
import type { BulkTarget } from "@/shared/components/bulk-jobs/bulk-job-dialog";
import type { BulkJobKind } from "@/shared/components/bulk-jobs/bulk-jobs.api";
import { ReassignDialog } from "@/shared/components/bulk-jobs/reassign-dialog";
import { RecentBulkJobs } from "@/shared/components/bulk-jobs/recent-bulk-jobs";
import { useRecentBulkJobs } from "@/shared/components/bulk-jobs/use-bulk-jobs";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { Badge, DDayTag, TradeTypeTag } from "@/shared/components/ui/badge";
import type { TradeType } from "@/shared/components/ui/badge";
import { CreateLink } from "@/shared/components/ui/create-link";
import {
  BoundedCountAction,
  exactTotalCount,
  SEARCH_COUNT_LIMIT,
} from "@/shared/components/ui/bounded-count";
import { readPageSize } from "@/shared/components/ui/data-table";
import { ArrangedTable } from "@/shared/view-preferences/arranged-table";
import { DateTimeField } from "@/shared/components/ui/date-time-field";
import type { DataTableColumn, PageSize } from "@/shared/components/ui/data-table";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SearchField } from "@/shared/components/ui/search-field";
import { submittedTerm } from "@/shared/hooks/use-entity-search";
import { Button } from "@/shared/components/ui/button";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { Checkbox, SelectField } from "@/shared/components/ui/select-field";
import { TextField } from "@/shared/components/ui/text-field";
import { Toggle } from "@/shared/components/ui/select-field";
import { useAssignableMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { subscribeTabPrincipalEpoch } from "@/shared/session/session-principal";
import { useRecordScope } from "@/shared/session/record-scope";
import { useWorkFeature } from "@/shared/session/work-features";
import { useExactCountJob } from "@/shared/hooks/use-exact-count-job";
import { useSliceNavigation } from "@/shared/hooks/use-slice-navigation";
import {
  hasCursorContract,
  isCursorRejected,
  restoreSlicePlace,
  sliceChangePage,
  sliceApproximate,
  sliceNumber,
  slicePaging,
  sliceReturnValues,
  sliceTotalCount,
} from "@/shared/lib/slice-paging";
import { SliceNotice } from "@/shared/components/ui/slice-notice";
import { countProperties } from "../api/property.api";
import type { PropertyCountParams, PropertyListItem } from "../api/property.api";
import {
  usePropertyCategories,
  usePropertyCount,
  usePropertySlice,
} from "../hooks/property-queries";
import {
  daysUntil,
  formatOfferPrice,
  hasAreaFields,
  joinNames,
  summarizeAreas,
} from "../model/format";
import {
  AREA_TYPES,
  AREA_TYPE_LABEL,
  DEAL_TYPES,
  DEAL_TYPE_LABEL,
  OFFER_STATUSES,
  OFFER_STATUS_LABEL,
  STAGE_LABEL,
  STAGE_TONE,
  isDealType,
  labelOf,
  toneOf,
} from "../model/labels";
import { LIST_SORT_OPTIONS, readListSort } from "@/shared/lib/list-sort";
import { describePropertyError } from "../model/messages";
import { BulkArchiveDialog } from "./archive-notices";
import type { BlockedList } from "./blocked-retry-notice";
import { BulkActivateDialog } from "./bulk-activate-dialog";
import type { ActivateScope } from "./bulk-activate-dialog";
import { CollectDraftsDialog } from "./collect-drafts-dialog";
import { CoverPhotoDialog, CoverThumbnail } from "./cover-thumbnail";
import type { CoverTarget } from "./cover-thumbnail";

const TRADE_TYPE_BY_DEAL: Record<string, TradeType> = {
  MONTHLY: "monthly",
  JEONSE: "jeonse",
  SALE: "sale",
};

type Row = PropertyListItem;

type Filters = {
  keyword: string;
  dealType: string;
  categoryId: string;
  registrationStage: string;
  dealStatus: string;
  managingMembershipId: string;
  areaType: string;
  areaMin: string;
  areaMax: string;
  priceMin: string;
  priceMax: string;
  availableOnly: boolean;
  region: string;
  moveInType: string;
  moveInBy: string;
  archived: boolean;
  sort: string;
};

const EMPTY_AVAILABILITY_FIELDS = { region: "", moveInType: "", moveInBy: "" };

const EMPTY_FILTERS: Filters = {
  keyword: "",
  dealType: "",
  categoryId: "",
  registrationStage: "",
  dealStatus: "",
  managingMembershipId: "",
  areaType: "",
  areaMin: "",
  areaMax: "",
  priceMin: "",
  priceMax: "",
  availableOnly: false,
  ...EMPTY_AVAILABILITY_FIELDS,
  archived: false,
  sort: "",
};

/** 뒤로 가기로 되살리는 목록 상태 */
export type PropertyListState = Filters & { size: number; page: number; place: string };

export const PROPERTY_LIST_DEFAULTS: PropertyListState = {
  ...EMPTY_FILTERS,
  size: 25,
  page: 1,
  place: "",
};

const MOVE_IN_OPTIONS = [
  { value: "", label: "전체" },
  { value: "FIXED", label: "날짜 확정" },
  { value: "NEGOTIABLE", label: "협의" },
  { value: "UNKNOWN", label: "미확인" },
];

const MAN_WON = 10_000;

const PRICE_BASIS_LABEL = { SALE: "매매가", JEONSE: "보증금", MONTHLY: "월세" } as const;

function priceBasisLabel(dealType: string): string {
  return isDealType(dealType) ? PRICE_BASIS_LABEL[dealType] : "가격";
}

function priceHint(dealType: string): string {
  if (dealType === "") return "가격은 거래유형을 먼저 선택하면 입력할 수 있습니다.";
  if (dealType === "MONTHLY") return "월세 매물은 보증금이 아닌 월세 금액으로 찾습니다.";
  return `${priceBasisLabel(dealType)} 기준으로 찾습니다.`;
}

function optionalNumber(value: string, multiplier = 1): number | undefined {
  const trimmed = value.trim();
  if (trimmed === "" || Number.isNaN(Number(trimmed))) return undefined;
  return Number(trimmed) * multiplier;
}

function validateRanges(filters: Filters): string | undefined {
  for (const raw of [filters.areaMin, filters.areaMax]) {
    const value = raw.trim();
    if (value && (!/^\d+(?:\.\d{1,2}0*)?$/.test(value) || Number(value) > 9_999_999_999.99)) {
      return "면적 범위는 0부터 9,999,999,999.99㎡까지 소수 둘째 자리 이내로 입력해 주세요.";
    }
  }
  const pairs: Array<[string, string, string]> = [
    ["면적", filters.areaMin, filters.areaMax],
    [priceBasisLabel(filters.dealType), filters.priceMin, filters.priceMax],
  ];
  for (const [label, min, max] of pairs) {
    const low = optionalNumber(min);
    const high = optionalNumber(max);
    if ((low !== undefined && low < 0) || (high !== undefined && high < 0)) {
      return `${label} 범위는 0 이상으로 입력해 주세요.`;
    }
    if (low !== undefined && high !== undefined && low > high) {
      return `${label} 하한이 상한보다 클 수 없습니다. 하한을 상한 이하로 입력해 주세요.`;
    }
  }
  return undefined;
}

/** 중개 가능한 거래만 볼 때는 끝난 거래를 함께 고를 수 없다. */
function dealStatusOptions(availableOnly: boolean): readonly string[] {
  return availableOnly ? ["AVAILABLE", "NEGOTIATING"] : OFFER_STATUSES;
}

/** 주소에서 되살린 조건은 사용자가 고쳤을 수 있으므로, 화면에서 고를 수 없는 값은 조건이 없는 것으로 본다. */
function restoreFilters(state: PropertyListState): Filters {
  const filters = Object.fromEntries(
    Object.keys(EMPTY_FILTERS).map((key) => [key, state[key as keyof Filters]]),
  ) as Filters;
  const id = (value: string) => (/^\d+$/.test(value) ? value : "");
  const restored: Filters = {
    ...filters,
    dealType: isDealType(filters.dealType) ? filters.dealType : "",
    categoryId: id(filters.categoryId),
    managingMembershipId: id(filters.managingMembershipId),
    registrationStage:
      !filters.availableOnly && ["DRAFT", "ACTIVE"].includes(filters.registrationStage)
        ? filters.registrationStage
        : "",
    dealStatus: dealStatusOptions(filters.availableOnly).includes(filters.dealStatus)
      ? filters.dealStatus
      : "",
    areaType: AREA_TYPES.some((value) => value === filters.areaType) ? filters.areaType : "",
    archived: filters.archived && !filters.availableOnly,
    sort: readListSort(filters.sort),
    ...(filters.availableOnly
      ? {
          moveInType: ["FIXED", "NEGOTIABLE", "UNKNOWN"].includes(filters.moveInType)
            ? filters.moveInType
            : "",
          moveInBy: /^\d{4}-\d{2}-\d{2}$/.test(filters.moveInBy) ? filters.moveInBy : "",
        }
      : EMPTY_AVAILABILITY_FIELDS),
  };
  const isValidRange =
    validateRanges(restored) === undefined &&
    [restored.areaMin, restored.areaMax, restored.priceMin, restored.priceMax].every(
      (value) => value.trim() === "" || optionalNumber(value) !== undefined,
    );
  return {
    ...restored,
    ...(isValidRange && restored.areaType ? {} : { areaMin: "", areaMax: "" }),
    ...(isValidRange && restored.dealType ? {} : { priceMin: "", priceMax: "" }),
  };
}

function hasActiveFilter(filters: Filters): boolean {
  return JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);
}

function toCountCriteria(filters: Filters): PropertyCountParams {
  const hasArea = filters.areaMin.trim() !== "" || filters.areaMax.trim() !== "";
  return {
    keyword: filters.keyword.trim() === "" ? undefined : filters.keyword.trim(),
    dealType: filters.dealType || undefined,
    categoryId: optionalNumber(filters.categoryId),
    registrationStage: filters.registrationStage || undefined,
    dealStatus: filters.dealStatus || undefined,
    managingMembershipId: optionalNumber(filters.managingMembershipId),
    areaType: hasArea ? filters.areaType || undefined : undefined,
    areaMin: optionalNumber(filters.areaMin),
    areaMax: optionalNumber(filters.areaMax),
    priceMin: filters.dealType ? optionalNumber(filters.priceMin, MAN_WON) : undefined,
    priceMax: filters.dealType ? optionalNumber(filters.priceMax, MAN_WON) : undefined,
    ...(filters.availableOnly
      ? {
          searchScope: "AVAILABLE",
          region: filters.region.trim().replace(/\s+/g, " ") || undefined,
          moveInType: filters.moveInType || undefined,
          moveInBy: filters.moveInBy || undefined,
        }
      : {}),
    archived: filters.archived && !filters.availableOnly ? true : undefined,
  };
}

function rangeText(min: string, max: string, unit: string): string {
  return `${min.trim()}${min.trim() ? unit : ""}~${max.trim()}${max.trim() ? unit : ""}`;
}

function describeStageConditions(filters: Filters): string[] {
  const moveIn = MOVE_IN_OPTIONS.find((item) => item.value === filters.moveInType);
  return [
    filters.registrationStage ? `등록 단계 ${labelOf(STAGE_LABEL, filters.registrationStage)}` : "",
    filters.availableOnly ? "중개 가능한 거래만" : "",
    filters.region.trim() ? `지역 ${filters.region.trim()}` : "",
    filters.moveInType && moveIn ? `입주 조건 ${moveIn.label}` : "",
    filters.moveInBy ? `입주 가능 기한 ${filters.moveInBy}` : "",
  ];
}

/** 전체 결과를 처리하기 전에 어떤 조건의 결과인지 알려 준다. 조건을 걸지 않았으면 비어 있다. */
function describeConditions(
  filters: Filters,
  names: { category?: string; manager?: string },
  /** 등록 단계와 중개 가능 조건까지 적는다. 임시저장만 고르는 전체 활성 등록에서는 뺀다. */
  withStage = false,
): string[] {
  const hasArea = filters.areaMin.trim() !== "" || filters.areaMax.trim() !== "";
  const hasPrice =
    filters.dealType !== "" && (filters.priceMin.trim() !== "" || filters.priceMax.trim() !== "");
  return [
    filters.keyword.trim() ? `검색어 ‘${filters.keyword.trim()}’` : "",
    filters.managingMembershipId ? `담당자 ${names.manager ?? "선택한 구성원"}` : "",
    isDealType(filters.dealType) ? `거래유형 ${DEAL_TYPE_LABEL[filters.dealType]}` : "",
    filters.dealStatus ? `거래 상태 ${labelOf(OFFER_STATUS_LABEL, filters.dealStatus)}` : "",
    filters.categoryId ? `카테고리 ${names.category ?? "선택한 카테고리"}` : "",
    hasArea
      ? `${labelOf(AREA_TYPE_LABEL, filters.areaType)} ${rangeText(filters.areaMin, filters.areaMax, "㎡")}`
      : "",
    hasPrice
      ? `${priceBasisLabel(filters.dealType)} ${rangeText(filters.priceMin, filters.priceMax, "만원")}`
      : "",
    ...(withStage ? describeStageConditions(filters) : []),
  ].filter((text) => text !== "");
}

type CollectRequest = {
  criteria: PropertyCountParams;
  sort?: string;
  conditions: string[];
};

/** 서버의 일괄 작업으로 처리할 요청. 대상과 조건은 창을 연 순간의 것으로 고정한다. */
type JobRequest = {
  kind: BulkJobKind;
  selected: BulkTarget[];
  pickedCount: number;
  criteria: PropertyCountParams;
  conditions: string[];
};

type ReassignRequest = {
  selected: BulkTarget[];
  reload: () => Promise<readonly BulkTarget[]>;
};

const toTarget = (row: Row): BulkTarget => ({
  id: row.propertyId,
  name: row.name,
  version: row.version,
});

/** 처음·끝으로 이동할 때 선택한 항목을 비운다. 단추가 보이는 조건(구 서버 방어 등)은 그대로 둔다. */
function pagingWithSelectionReset(
  paging: ReturnType<typeof slicePaging>,
  clearSelection: () => void,
): ReturnType<typeof slicePaging> {
  const { onFirst, onLast } = paging;
  return {
    ...paging,
    onFirst: onFirst
      ? () => {
          clearSelection();
          onFirst();
        }
      : undefined,
    onLast: onLast
      ? () => {
          clearSelection();
          onLast();
        }
      : undefined,
  };
}

const LIST_AREA_LINES = 2;

const coverColumn = (onEnlarge: (target: CoverTarget) => void): DataTableColumn<Row> => ({
  key: "cover",
  header: "사진",
  widthClass: "w-[76px]",
  render: (row) => (
    <CoverThumbnail
      propertyId={row.propertyId}
      name={row.name}
      cover={row.coverPhoto}
      onOpen={onEnlarge}
    />
  ),
});

const areaColumn: DataTableColumn<Row> = {
  key: "area",
  header: "면적",
  widthClass: "w-[140px]",
  render: (row) => {
    const areas = summarizeAreas(row);
    const hidden = areas.length - LIST_AREA_LINES;
    return (
      <ul title={areas.join(", ")} className="flex flex-col gap-1 whitespace-nowrap">
        {areas.slice(0, LIST_AREA_LINES).map((area) => (
          <li key={area}>{area}</li>
        ))}
        {hidden > 0 ? <li className="text-caption text-ink-2">외 {hidden}개</li> : null}
      </ul>
    );
  },
};

const buildingNameColumn: DataTableColumn<Row> = {
  key: "buildingName",
  header: "건물명",
  widthClass: "w-[140px]",
  truncate: true,
  render: (row) => row.buildingName ?? "-",
};

type ListReturnProps = {
  /** 뒤로 가기로 돌아왔을 때의 조건과 쪽. 처음 그릴 때만 쓴다. */
  restored?: PropertyListState;
  onStateChange?: (state: PropertyListState) => void;
};

export function PropertyListScreen({
  restored = PROPERTY_LIST_DEFAULTS,
  onStateChange,
}: ListReturnProps) {
  // 뒤로 가기로 돌아와도 선택은 되살리지 않는다. 그 사이 목록이 바뀌었으면 일괄 변경 대상을 잘못 잡을 수 있다.
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  // 활성 등록이나 보관 뒤 목록을 다시 읽지 못해 오류 화면으로 바뀌어도 처리 결과가 사라지지 않게 목록 밖에 둔다.
  // 대상은 여는 순간의 매물로 고정한다.
  const [activating, setActivating] = useState<{ targets: Row[]; scope: ActivateScope } | null>(
    null,
  );
  const [collecting, setCollecting] = useState<CollectRequest | null>(null);
  // 등록하지 못한 매물은 목록의 같은 자리에 남는다. 다음 전체 등록이 같은 매물만 되풀이하지 않게 기억한다.
  const [triedIds, setTriedIds] = useState<readonly number[]>([]);
  const [archiving, setArchiving] = useState<Row[] | null>(null);
  const [job, setJob] = useState<JobRequest | null>(null);
  const [reassigning, setReassigning] = useState<ReassignRequest | null>(null);
  const [enlarged, setEnlarged] = useState<CoverTarget | null>(null);
  const categories = usePropertyCategories();
  // 목록 조회가 거부된 동안에는 열려 있는 확인 창에서 새 처리를 시작하지 못하게 한다.
  const [blocked, setBlocked] = useState<BlockedList | null>(null);
  // 로그아웃했거나 다른 계정으로 바뀌면 이전 계정의 대상과 처리 결과를 비운다.
  useEffect(
    () =>
      subscribeTabPrincipalEpoch("member", () => {
        setSelectedIds(new Set());
        setCollecting(null);
        setActivating(null);
        setTriedIds([]);
        setArchiving(null);
        setJob(null);
        setReassigning(null);
        setEnlarged(null);
      }),
    [],
  );
  function deselect(ids: readonly number[]) {
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const id of ids) next.delete(String(id));
      return next;
    });
  }
  return (
    <>
      <PropertyListBody
        restored={restored}
        onStateChange={onStateChange}
        selectedIds={selectedIds}
        setSelectedIds={setSelectedIds}
        onActivate={(targets) => setActivating({ targets, scope: { kind: "selection" } })}
        onActivateAll={setCollecting}
        onArchive={setArchiving}
        onJob={setJob}
        onReassign={setReassigning}
        onEnlarge={setEnlarged}
        onBlockedChange={setBlocked}
      />
      {collecting ? (
        <CollectDraftsDialog
          criteria={collecting.criteria}
          sort={collecting.sort}
          tried={triedIds}
          onClose={() => setCollecting(null)}
          onCollected={({ targets, leftover }) => {
            setCollecting(null);
            setActivating({
              targets,
              scope: { kind: "all", conditions: collecting.conditions, leftover },
            });
          }}
        />
      ) : null}
      {activating ? (
        <BulkActivateDialog
          targets={activating.targets}
          scope={activating.scope}
          blocked={blocked}
          onClose={() => setActivating(null)}
          onFinished={(activatedIds, failedIds) => {
            setActivating(null);
            setTriedIds((current) => {
              const settled = new Set([...activatedIds, ...failedIds]);
              return [...current.filter((id) => !settled.has(id)), ...failedIds];
            });
            deselect(activatedIds);
          }}
        />
      ) : null}
      {job ? (
        <BulkJobDialog
          kind={job.kind}
          selected={job.selected}
          pickedCount={job.pickedCount}
          filter={{
            selection: { type: "FILTER", property: job.criteria },
            conditions: job.conditions,
          }}
          categories={categories.data?.items.filter((item) => item.active)}
          onRetryCategories={
            categories.isError && !categories.data ? () => void categories.refetch() : undefined
          }
          isBlocked={blocked !== null}
          onStarted={() => setSelectedIds(new Set())}
          onClose={() => setJob(null)}
        />
      ) : null}
      {reassigning ? (
        <ReassignDialog
          targetType="PROPERTY"
          selected={reassigning.selected}
          reload={reassigning.reload}
          isBlocked={blocked !== null}
          onClose={() => setReassigning(null)}
          onDone={() => {
            setReassigning(null);
            setSelectedIds(new Set());
          }}
        />
      ) : null}
      {archiving ? (
        <BulkArchiveDialog
          targets={archiving}
          blocked={blocked}
          onClose={() => setArchiving(null)}
          onFinished={(archivedIds) => {
            setArchiving(null);
            deselect(archivedIds);
          }}
        />
      ) : null}
      {enlarged ? <CoverPhotoDialog target={enlarged} onClose={() => setEnlarged(null)} /> : null}
    </>
  );
}

function PropertyListBody({
  restored,
  onStateChange,
  selectedIds,
  setSelectedIds,
  onActivate,
  onActivateAll,
  onArchive,
  onJob,
  onReassign,
  onEnlarge,
  onBlockedChange,
}: Omit<ListReturnProps, "restored"> & {
  restored: PropertyListState;
  selectedIds: ReadonlySet<string>;
  setSelectedIds: Dispatch<SetStateAction<ReadonlySet<string>>>;
  onActivate: (targets: Row[]) => void;
  onActivateAll: (request: CollectRequest) => void;
  onArchive: (targets: Row[]) => void;
  onJob: (request: JobRequest) => void;
  onReassign: (request: ReassignRequest) => void;
  onEnlarge: (target: CoverTarget) => void;
  onBlockedChange: (blocked: BlockedList | null) => void;
}) {
  const [chosen, setApplied] = useState<Filters>(() => restoreFilters(restored));
  // 거래 상태 조건은 기능 목록을 알려 주는 서버부터 있다. 이전 서버는 모르는 조건을 무시하고 전체를 돌려주므로,
  // 있다고 확인되기 전에는 목록·건수·일괄 작업·조건 안내 어디에도 쓰지 않는다.
  const dealStatusFeature = useWorkFeature("listFilters").status;
  const isDealStatusOffered = dealStatusFeature === "on";
  const applied = useMemo(
    () => (isDealStatusOffered ? chosen : { ...chosen, dealStatus: "" }),
    [chosen, isDealStatusOffered],
  );
  // 고른 거래 상태를 빼고 보여 주는 동안에는 보이는 목록이 고른 범위보다 넓다. 조건 전체에 하는 작업을 막는다.
  const isDealStatusDropped = chosen.dealStatus !== "" && !isDealStatusOffered;
  const [draft, setDraft] = useState<Filters>(chosen);
  const [size, setSize] = useState<PageSize>(() => readPageSize(restored.size));
  const [filterError, setFilterError] = useState<string>();
  const { role, isReadOnly } = useOfficeAccess();
  // 일괄 작업과 담당자 일괄 변경은 대표와 중개사만 할 수 있다.
  const canManage = role === "OWNER" || role === "AGENT";
  const bulkJobs = useRecentBulkJobs(canManage);
  const categories = usePropertyCategories();
  const members = useAssignableMembers();
  const countCriteria = toCountCriteria(applied);
  // 정렬·필터·검색어·보관 여부·쪽 크기가 바뀌면 이전 cursor를 버리고 처음 쪽으로 돌아간다.
  const slice = useSliceNavigation(
    JSON.stringify([countCriteria, applied.sort]),
    size,
    restoreSlicePlace(restored, size),
  );
  const { nav } = slice;
  const { position } = nav;
  useEffect(() => {
    onStateChange?.({ ...chosen, size, ...sliceReturnValues(nav) });
  }, [chosen, size, nav, onStateChange]);
  const query = usePropertySlice({
    ...countCriteria,
    sort: applied.sort || undefined,
    page: position.kind === "page" ? position.page : 0,
    size,
    cursor: position.kind === "cursor" ? position.cursor : undefined,
    edge: position.kind === "last" ? "LAST" : undefined,
  });
  const queryData = query.data;
  const observe = slice.observe;
  const { refetch } = query;
  const blockedError =
    query.isError && query.error instanceof ApiError && [403, 429].includes(query.error.status)
      ? query.error
      : null;
  // 오류 화면이 그려지기 전에 확인 창도 함께 막는다. useEffect면 그 사이에 실행 단추가 눌릴 수 있다.
  useLayoutEffect(
    () =>
      onBlockedChange(blockedError ? { error: blockedError, recheck: () => void refetch() } : null),
    [blockedError, refetch, onBlockedChange],
  );
  useEffect(() => {
    if (query.isError) {
      observe({ itemCount: 1, cursorRejected: isCursorRejected(query.error) });
    } else if (queryData && !query.isPlaceholderData) {
      observe({
        itemCount: queryData.items.length,
        hasPrevious: queryData.hasPrevious,
        contract: hasCursorContract(queryData),
      });
    }
  }, [queryData, query.isError, query.error, query.isPlaceholderData, observe]);
  // 검색·필터 결과는 1만 건까지만 세어 목록과 함께 보여주고, 정확한 건수는 사용자가 요청할 때만 센다.
  const boundedCount = usePropertyCount(countCriteria, true, SEARCH_COUNT_LIMIT);
  const { isNarrowed } = useRecordScope();
  const exactCount = useExactCountJob({
    kind: "properties",
    criteria: countCriteria,
    fallback: (criteria, signal) => countProperties(criteria, signal),
  });

  function update<K extends keyof Filters>(key: K, value: Filters[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function applyNow(next: Filters) {
    setFilterError(undefined);
    setSelectedIds(new Set());
    setApplied(next);
    slice.first();
  }

  function search() {
    const hasArea = draft.areaMin.trim() !== "" || draft.areaMax.trim() !== "";
    if (hasArea && draft.areaType === "") {
      setFilterError("면적 범위를 쓰려면 면적 종류를 먼저 선택해 주세요.");
      return;
    }
    const rangeError = validateRanges(draft);
    if (rangeError) {
      setFilterError(rangeError);
      return;
    }
    applyNow({ ...draft, keyword: submittedTerm(draft.keyword) });
  }

  function changeImmediate<K extends keyof Filters>(
    key: K,
    value: Filters[K],
    extra: Partial<Filters> = {},
  ) {
    const change = { ...extra, [key]: value };
    setDraft((current) => ({ ...current, ...change }));
    applyNow({ ...chosen, ...change });
  }

  function reset() {
    setDraft(EMPTY_FILTERS);
    applyNow(EMPTY_FILTERS);
  }

  const rows = query.data?.items ?? [];
  // 응답에 새 항목이 있을 때만 열과 건물별 보기를 보인다. 따로 묻지 않으며, 없는 서버에서는 지금 목록 그대로다.
  const hasCovers = rows.some((row) => row.coverPhoto !== undefined);
  const hasAreas = rows.some(hasAreaFields);
  const hasBuildingNames = rows.some((row) => row.buildingName !== undefined);
  const canSelect = !applied.archived;
  // 보관한 매물과 활성 매물만 보는 조건에는 등록할 임시저장 매물이 없다.
  const canActivateAll =
    canSelect && !applied.availableOnly && applied.registrationStage !== "ACTIVE";
  const allSelected =
    rows.length > 0 && rows.every((row) => selectedIds.has(String(row.propertyId)));
  const selectedRows = rows.filter((row) => selectedIds.has(String(row.propertyId)));
  const selectedDrafts = selectedRows.filter((row) => row.registrationStage === "DRAFT");
  const cannotUseFilter =
    isReadOnly || isDealStatusDropped || query.isPlaceholderData || rows.length === 0;

  function conditionTexts(withStage: boolean) {
    return describeConditions(
      applied,
      {
        category: categories.data?.items.find(
          (item) => String(item.categoryId) === applied.categoryId,
        )?.name,
        manager: members.data?.find(
          (item) => String(item.membershipId) === applied.managingMembershipId,
        )?.displayName,
      },
      withStage,
    );
  }

  function openJob(kind: BulkJobKind, targets: Row[]) {
    onJob({
      kind,
      selected: targets.map(toTarget),
      pickedCount: selectedRows.length,
      criteria: countCriteria,
      conditions: conditionTexts(true),
    });
  }

  async function reloadTargets() {
    const latest = await query.refetch();
    return latest.isSuccess ? latest.data.items.map(toTarget) : [];
  }

  function toggleRow(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll(checked: boolean) {
    setSelectedIds(checked ? new Set(rows.map((row) => String(row.propertyId))) : new Set());
  }

  const now = new Date();
  const columns: DataTableColumn<Row>[] = [
    ...(hasCovers ? [coverColumn(onEnlarge)] : []),
    {
      key: "name",
      header: "매물명",
      widthClass: "w-[156px]",
      render: (row: Row) => (
        <Link
          href={`/properties/${row.propertyId}`}
          title={row.name}
          className="block max-w-[16rem] truncate font-bold text-ink hover:text-primary hover:underline"
        >
          {row.name}
        </Link>
      ),
    },
    {
      key: "address",
      header: "주소",
      widthClass: "w-[300px]",
      truncate: true,
      render: (row: Row) =>
        row.address ? `${row.address}${row.addressDetail ? ` ${row.addressDetail}` : ""}` : "-",
    },
    ...(hasBuildingNames ? [buildingNameColumn] : []),
    ...(hasAreas ? [areaColumn] : []),
    {
      key: "owner",
      header: "소유자",
      widthClass: "w-16",
      render: (row: Row) => joinNames(row.ownerNames),
    },
    {
      key: "occupant",
      header: "현재 점유자",
      widthClass: "w-24",
      render: (row: Row) => joinNames(row.occupantNames),
    },
    {
      key: "offers",
      header: "거래유형·가격",
      widthClass: "w-[260px]",
      render: (row: Row) => {
        const offers = row.activeOfferSummary;
        if (offers.length === 0) return <span className="text-muted">제안 없음</span>;
        return (
          <ul className="flex flex-col gap-1">
            {offers.map((offer) => (
              <li
                key={`${offer.dealType}-${formatOfferPrice(offer)}`}
                className="flex items-center gap-2"
              >
                {TRADE_TYPE_BY_DEAL[offer.dealType] ? (
                  <TradeTypeTag type={TRADE_TYPE_BY_DEAL[offer.dealType] as TradeType} />
                ) : (
                  <span>{offer.dealType}</span>
                )}
                <span className="whitespace-nowrap">{formatOfferPrice(offer)}</span>
              </li>
            ))}
          </ul>
        );
      },
    },
    {
      key: "lease",
      header: "임대 만기",
      widthClass: "w-[120px]",
      render: (row: Row) => (
        <div className="flex flex-col items-start gap-1">
          <DDayTag daysLeft={daysUntil(row.leaseEndDate, now)} />
          {row.leaseEndSource === "REFERENCE" ? (
            <span className="text-caption text-ink-2">참고 만기일</span>
          ) : null}
        </div>
      ),
    },
    {
      key: "stage",
      header: "상태",
      widthClass: "w-[120px]",
      render: (row: Row) => (
        <Badge
          tone={toneOf(STAGE_TONE, row.registrationStage)}
          statusGroup={row.registrationStage === "ACTIVE" ? "success" : "neutral"}
        >
          {labelOf(STAGE_LABEL, row.registrationStage)}
        </Badge>
      ),
    },
    { key: "category", header: "카테고리", render: (row: Row) => row.categoryName },
    { key: "manager", header: "담당자", render: (row: Row) => row.managingMemberName ?? "-" },
  ];

  if (blockedError) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(blockedError)}
        error={blockedError}

        onRetry={() => void query.refetch()}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="매물 관리" />
      <div className="flex flex-wrap items-center gap-6">
        <CreateLink href="/properties/new" isDisabled={isReadOnly}>
          매물 등록
        </CreateLink>
        <div className="min-w-0 max-w-[856px] flex-[1_1_260px]">
          <SearchField
            label="매물 검색"
            placeholder={hasBuildingNames ? "매물·건물·주소·고객" : "매물명·주소·고객명"}
            value={draft.keyword}
            onValueChange={(value) => update("keyword", value)}
            onSearch={search}
            onAutoSearch={(value) => {
              // 아직 적용하지 않은 면적·가격 범위는 그대로 두고 검색어만 반영한다.
              if (value.trim() !== applied.keyword.trim()) applyNow({ ...chosen, keyword: value });
            }}
          />
        </div>
        <SecondaryLink href="/properties/categories">카테고리 관리</SecondaryLink>
        {hasCovers ? <SecondaryLink href="/properties/buildings">건물별 보기</SecondaryLink> : null}
        <RecentBulkJobs jobs={bulkJobs.jobs} />
      </div>
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
        {canSelect ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Checkbox
              label="전체 선택"
              checked={allSelected}
              disabled={isReadOnly || rows.length === 0}
              onCheckedChange={toggleAll}
            />
            <Button
              variant="ghost"
              size="sm"
              disabled={isReadOnly || selectedRows.length === 0}
              onClick={() => onArchive(selectedRows)}
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none">
                <path
                  d="M4 6h12M8 6V4h4v2M6 6l.7 10h6.6L14 6M8.5 9v4M11.5 9v4"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              보관
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={
                bulkJobs.isAvailable
                  ? cannotUseFilter || (!canActivateAll && selectedDrafts.length === 0)
                  : isReadOnly || selectedDrafts.length === 0
              }
              onClick={() =>
                bulkJobs.isAvailable
                  ? openJob("PROPERTY_ACTIVATE", selectedDrafts)
                  : onActivate(selectedDrafts)
              }
            >
              활성 등록
            </Button>
            {bulkJobs.isAvailable ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={cannotUseFilter}
                  onClick={() => openJob("PROPERTY_ASSIGN", selectedRows)}
                >
                  담당자 변경
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={cannotUseFilter}
                  onClick={() => openJob("PROPERTY_CATEGORY", selectedRows)}
                >
                  카테고리 변경
                </Button>
              </>
            ) : canManage && !bulkJobs.isChecking ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={isReadOnly || selectedRows.length === 0}
                onClick={() =>
                  onReassign({ selected: selectedRows.map(toTarget), reload: reloadTargets })
                }
              >
                담당자 변경
              </Button>
            ) : null}
            {canActivateAll && !bulkJobs.isAvailable ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={cannotUseFilter}
                onClick={() =>
                  onActivateAll({
                    criteria: countCriteria,
                    sort: applied.sort || undefined,
                    conditions: conditionTexts(false),
                  })
                }
              >
                임시저장 전체 활성 등록
              </Button>
            ) : null}
          </div>
        ) : null}
        <MemberSelectField
          layout="inline"
          label="담당자"
          value={draft.managingMembershipId}
          options={[
            { value: "", label: "전체" },
            ...(members.data ?? []).map((item) => ({
              value: String(item.membershipId),
              label: item.displayName,
            })),
          ]}
          onValueChange={(value) => changeImmediate("managingMembershipId", value)}
        />
        <SelectField
          layout="inline"
          label="등록 단계"
          value={draft.registrationStage}
          options={[
            { value: "", label: "전체" },
            { value: "DRAFT", label: STAGE_LABEL.DRAFT },
            { value: "ACTIVE", label: STAGE_LABEL.ACTIVE },
          ]}
          onValueChange={(value) => changeImmediate("registrationStage", value)}
        />
        <SelectField
          layout="inline"
          label="거래유형"
          value={draft.dealType}
          options={[
            { value: "", label: "전체" },
            ...DEAL_TYPES.map((value) => ({ value, label: DEAL_TYPE_LABEL[value] })),
          ]}
          onValueChange={(value) =>
            changeImmediate("dealType", value, { priceMin: "", priceMax: "" })
          }
        />
        {isDealStatusOffered ? (
          <SelectField
            layout="inline"
            label="거래 상태"
            value={draft.dealStatus}
            options={[
              { value: "", label: "전체" },
              ...dealStatusOptions(draft.availableOnly).map((value) => ({
                value,
                label: labelOf(OFFER_STATUS_LABEL, value),
              })),
            ]}
            onValueChange={(value) => changeImmediate("dealStatus", value)}
          />
        ) : null}
        <SelectField
          layout="inline"
          label="카테고리"
          value={draft.categoryId}
          options={[
            { value: "", label: "전체" },
            ...(categories.data?.items ?? []).map((item) => ({
              value: String(item.categoryId),
              label: item.active ? item.name : `${item.name} (비활성)`,
            })),
          ]}
          onValueChange={(value) => changeImmediate("categoryId", value)}
        />
        <SelectField
          layout="inline"
          label="정렬"
          value={draft.sort}
          options={LIST_SORT_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
          onValueChange={(value) => changeImmediate("sort", value)}
        />
        <div className="flex items-center gap-5 text-body font-semibold text-ink-2">
          <span>보관된 매물만 보기</span>
          <Toggle
            label="보관된 매물만 보기"
            checked={draft.archived}
            onCheckedChange={(value) =>
              changeImmediate(
                "archived",
                value,
                value ? { availableOnly: false, ...EMPTY_AVAILABILITY_FIELDS } : {},
              )
            }
          />
        </div>
      </div>
      <div className="flex flex-col gap-3 text-caption text-ink-2">
        <div className="flex items-center gap-5 text-body font-semibold">
          <span>중개 가능한 거래만</span>
          <Toggle
            label="중개 가능한 거래만"
            checked={draft.availableOnly}
            onCheckedChange={(value) =>
              changeImmediate(
                "availableOnly",
                value,
                value
                  ? {
                      archived: false,
                      registrationStage: "",
                      dealStatus: dealStatusOptions(true).includes(draft.dealStatus)
                        ? draft.dealStatus
                        : "",
                    }
                  : EMPTY_AVAILABILITY_FIELDS,
              )
            }
          />
        </div>
        {draft.availableOnly && (
          <div className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
            <TextField
              label="지역"
              size="compact"
              placeholder="서울특별시 강남구"
              hint="시·도부터 시·군·구 순으로 입력해 주세요."
              value={draft.region}
              onValueChange={(value) => update("region", value)}
            />
            <SelectField
              label="입주 조건"
              size="compact"
              value={draft.moveInType}
              options={MOVE_IN_OPTIONS}
              onValueChange={(value) =>
                setDraft((current) => ({
                  ...current,
                  moveInType: value,
                  moveInBy: value === "" || value === "FIXED" ? current.moveInBy : "",
                }))
              }
            />
            {(draft.moveInType === "" || draft.moveInType === "FIXED") && (
              <DateTimeField
                kind="date"
                label="입주 가능 기한"
                value={draft.moveInBy}
                onValueChange={(value) => update("moveInBy", value)}
              />
            )}
          </div>
        )}
        <div className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
          <SelectField
            label="면적 종류"
            size="compact"
            value={draft.areaType}
            options={[
              { value: "", label: "선택 안 함" },
              ...AREA_TYPES.map((value) => ({ value, label: AREA_TYPE_LABEL[value] })),
            ]}
            onValueChange={(value) => update("areaType", value)}
          />
          <TextField
            label="면적 하한(㎡)"
            inputMode="decimal"
            size="compact"
            value={draft.areaMin}
            onValueChange={(value) => update("areaMin", value)}
          />
          <TextField
            label="면적 상한(㎡)"
            inputMode="decimal"
            size="compact"
            value={draft.areaMax}
            onValueChange={(value) => update("areaMax", value)}
          />
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-2">
              <TextField
                label={`${priceBasisLabel(draft.dealType)} 하한(만원)`}
                kind="number"
                size="compact"
                disabled={draft.dealType === ""}
                value={draft.priceMin}
                onValueChange={(value) => update("priceMin", value)}
              />
              <TextField
                label={`${priceBasisLabel(draft.dealType)} 상한(만원)`}
                kind="number"
                size="compact"
                disabled={draft.dealType === ""}
                value={draft.priceMax}
                onValueChange={(value) => update("priceMax", value)}
              />
            </div>
            <p>{priceHint(draft.dealType)}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={search}
            className="h-9 rounded-control bg-primary px-4 text-caption font-semibold text-white hover:bg-primary-hover"
          >
            조건 적용
          </button>
          <button
            type="button"
            onClick={reset}
            className="h-9 rounded-control border border-line bg-white px-4 text-caption text-ink-2 clickable-control"
          >
            초기화
          </button>
        </div>
      </div>
      {filterError ? <FormAlert>{filterError}</FormAlert> : null}
      {isDealStatusDropped && dealStatusFeature !== "checking" ? (
        <div role="status" className="flex flex-wrap items-center gap-2 text-caption text-ink-2">
          <p>
            지금은 거래 상태로 거를 수 없어 그 조건을 빼고 보여 드립니다. 조건에 맞는 매물 전체에
            하는 작업은 거래 상태 조건을 지운 뒤 할 수 있습니다.
          </p>
          <Button variant="ghost" size="sm" onClick={() => changeImmediate("dealStatus", "")}>
            거래 상태 조건 지우기
          </Button>
        </div>
      ) : null}
      <SliceNotice
        message={slice.nav.notice}
        onDismiss={slice.dismissNotice}
        approximate={sliceApproximate(slice.nav)}
      />
      {isNarrowed && canSelect ? (
        <p className="text-caption text-ink-2">
          공유받은 매물은 보관하거나 활성 등록할 수 없습니다. 담당하는 매물만 선택해 주세요.
        </p>
      ) : null}
      <ArrangedTable
        viewKey="properties.table"
        fixedKeys={["name"]}
        caption="매물 목록"
        columns={columns}
        rows={rows}
        getRowId={(row) => String(row.propertyId)}
        getRowHref={(row) => `/properties/${row.propertyId}`}
        totalCount={sliceTotalCount(slice.nav, exactTotalCount(boundedCount, exactCount))}
        hasNext={query.data?.hasNext ?? false}
        countAction={
          query.data ? (
            <BoundedCountAction
              bounded={boundedCount}
              job={exactCount}
              unit="건"
              exactAvailable={!isNarrowed}
              totalHidden={slice.nav.label.kind === "end"}
            />
          ) : null
        }
        page={sliceNumber(slice.nav)}
        pageSize={size}
        onPageChange={(target) => {
          setSelectedIds(new Set());
          sliceChangePage(slice, queryData, target);
        }}
        paging={pagingWithSelectionReset(
          slicePaging(
            slice,
            queryData,
            sliceTotalCount(slice.nav, exactTotalCount(boundedCount, exactCount)),
            size,
          ),
          () => setSelectedIds(new Set()),
        )}
        selection={
          canSelect
            ? {
                selectedIds,
                onToggleRow: toggleRow,
                rowLabel: (row) => `${row.name} 선택`,
                disabled: isReadOnly,
              }
            : undefined
        }
        onPageSizeChange={(next) => {
          setSelectedIds(new Set());
          setSize(next);
        }}
        isLoading={query.isPending}
        errorMessage={
          query.isError
            ? describePropertyError(query.error, "매물 목록을 불러오지 못했습니다.")
            : undefined
        }
        onRetry={() => void query.refetch()}
        emptyMessage={
          applied.archived
            ? "보관된 매물이 없습니다."
            : hasActiveFilter(applied)
              ? "조건에 맞는 매물이 없습니다. 검색어나 조건을 바꾸거나 초기화해 주세요."
              : "등록된 매물이 없습니다. 매물 등록 버튼으로 첫 매물을 등록해 주세요."
        }
      />
    </div>
  );
}
