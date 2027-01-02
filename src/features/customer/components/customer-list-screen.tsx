"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { CustomerListResponse } from "@/lib/api/contracts/customer.schema";
import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { BulkJobDialog } from "@/shared/components/bulk-jobs/bulk-job-dialog";
import type { BulkTarget } from "@/shared/components/bulk-jobs/bulk-job-dialog";
import { ReassignDialog } from "@/shared/components/bulk-jobs/reassign-dialog";
import { RecentBulkJobs } from "@/shared/components/bulk-jobs/recent-bulk-jobs";
import { useRecentBulkJobs } from "@/shared/components/bulk-jobs/use-bulk-jobs";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { CallLink } from "@/shared/components/ui/call-link";
import { CreateLink } from "@/shared/components/ui/create-link";
import {
  BoundedCountAction,
  exactTotalCount,
  SEARCH_COUNT_LIMIT,
} from "@/shared/components/ui/bounded-count";
import { FilterNotices } from "@/shared/components/ui/filter-notices";
import { readPageSize } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { ArrangedTable } from "@/shared/view-preferences/arranged-table";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SliceNotice } from "@/shared/components/ui/slice-notice";
import { SearchField } from "@/shared/components/ui/search-field";
import { submittedTerm } from "@/shared/hooks/use-entity-search";
import { Checkbox, SelectField, Toggle } from "@/shared/components/ui/select-field";
import { formatSeoulDate } from "@/shared/lib/format";
import { useLaunchAvailability } from "@/shared/components/feedback/launch-availability";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useRecordScope } from "@/shared/session/record-scope";
import { subscribeTabPrincipalEpoch } from "@/shared/session/session-principal";
import { useWorkFeature } from "@/shared/session/work-features";
import { useCursorTrail } from "@/shared/hooks/use-cursor-trail";
import { useExactCountJob } from "@/shared/hooks/use-exact-count-job";
import { useSliceNavigation } from "@/shared/hooks/use-slice-navigation";
import { SLICE_RESET_NOTICE } from "@/shared/lib/slice-navigation";
import {
  hasCursorContract,
  isCursorRejected,
  restoreSlicePlace,
  sliceApproximate,
  sliceChangePage,
  sliceNumber,
  slicePaging,
  sliceReturnValues,
  sliceTotalCount,
} from "@/shared/lib/slice-paging";
import { countCustomers } from "../api/customer.api";
import { useCustomerCount, useCustomerFilter, useCustomerList } from "../hooks/customer-queries";
import {
  EMPTY_CUSTOMER_FILTER,
  countCustomerFilter,
  readCustomerFilter,
  toCustomerCriteria,
} from "../model/customer-filter";
import type { CustomerFilterValues } from "../model/customer-filter";
import {
  CUSTOMER_ROLES,
  CUSTOMER_ROLE_LABEL,
  CUSTOMER_ROLE_TONE,
  isCustomerRole,
} from "../model/labels";
import { LIST_SORT_OPTIONS, readListSort } from "@/shared/lib/list-sort";
import { describeCustomerError } from "../model/messages";
import type { ContactDates } from "../api/wire";
import { ContactDateCell } from "./contact-dates";
import { PropertyCustomerMatches } from "./property-customer-matches";
import { CustomerFilterPanel } from "./customer-filter-panel";

/** 담당자 이름은 상세 조건으로 찾은 결과에만 온다. */
type Row = Omit<CustomerListResponse["items"][number], "officeId"> & {
  managingMemberName?: string | null;
} & ContactDates;

/** 병합은 두 명을 골랐을 때만 할 수 있다. */
const MERGE_SELECTION = 2;

/** 고른 고객. 목록에서 사라져도 누구를 골랐는지 보이도록 연락처를 함께 둔다. */
type SelectedCustomer = BulkTarget & Pick<Row, "phone">;

const toTarget = (row: Row): SelectedCustomer => ({
  id: row.customerId,
  name: row.name,
  version: row.version,
  phone: row.phone,
});

/** 뒤로 가기로 되살리는 목록 상태 */
export type CustomerListState = {
  keyword: string;
  role: string;
  archived: boolean;
  sort: string;
  size: number;
  page: number;
  place: string;
  /** 상세 조건으로 찾은 결과에서 지나온 쪽 */
  trail: string;
} & CustomerFilterValues;

export const CUSTOMER_LIST_DEFAULTS: CustomerListState = {
  keyword: "",
  role: "",
  archived: false,
  sort: "",
  size: 25,
  page: 1,
  place: "",
  trail: "",
  ...EMPTY_CUSTOMER_FILTER,
};

export function CustomerListScreen({
  restored = CUSTOMER_LIST_DEFAULTS,
  onStateChange,
}: {
  /** 뒤로 가기로 돌아왔을 때의 조건과 쪽. 처음 그릴 때만 쓴다. */
  restored?: CustomerListState;
  onStateChange?: (state: CustomerListState) => void;
}) {
  const { role, isReadOnly } = useOfficeAccess();
  const availability = useLaunchAvailability({ retryOnMount: false });
  const intakeClosed = availability.data?.customerIntake === false;
  const isOwner = role === "OWNER";
  // 담당자 일괄 변경은 대표와 중개사만 할 수 있다.
  const canManage = isOwner || role === "AGENT";
  const bulkJobs = useRecentBulkJobs(canManage);
  const [draftKeyword, setDraftKeyword] = useState(restored.keyword);
  const [keyword, setKeyword] = useState(restored.keyword);
  const [roleFilter, setRoleFilter] = useState(() =>
    isCustomerRole(restored.role) ? restored.role : "",
  );
  const [archived, setArchived] = useState(restored.archived);
  const [sort, setSort] = useState(() => readListSort(restored.sort));
  const [size, setSize] = useState<PageSize>(() => readPageSize(restored.size));
  // 뒤로 가기로 돌아와도 선택은 되살리지 않는다. 그 사이 목록이 바뀌었으면 병합 대상을 잘못 잡을 수 있다.
  // 검색을 바꾸거나 쪽을 넘겨도 고른 고객을 유지한다. 다른 쪽의 고객은 고를 때 본 버전을 그대로 쓴다.
  const [selected, setSelected] = useState<readonly SelectedCustomer[]>([]);
  // 담당자를 바꿀 대상은 창을 연 순간의 고객으로 고정한다.
  const [assigning, setAssigning] = useState<readonly BulkTarget[] | null>(null);
  // 로그아웃했거나 다른 계정으로 바뀌면 이전 계정의 선택을 비운다.
  useEffect(
    () =>
      subscribeTabPrincipalEpoch("member", () => {
        setSelected([]);
        setAssigning(null);
      }),
    [],
  );
  const mergeRef = useRef<HTMLDivElement>(null);
  // 상세 조건은 서버에 기능이 있을 때만 쓴다. 없거나 확인하지 못하면 기존 목록 그대로 둔다.
  const { status: filterStatus, retry: recheckFilter } = useWorkFeature("listFilters");
  const hasContactDates = useWorkFeature("contactDates").status === "on";
  const canFilter = filterStatus === "on";
  const [filter, setFilter] = useState(() => readCustomerFilter(restored));
  const { values: detail, dropped } = filter;
  // 조건을 하나라도 뺐으면 그 조건으로 이어 보던 위치도 쓰지 않는다.
  const [restoredTrail] = useState(() => (dropped.length > 0 ? "" : restored.trail));
  const hasDetail = countCustomerFilter(detail) > 0;
  const isFiltering = hasDetail && canFilter;
  // 기능이 없는 서버에서는 상세 조건을 쓸 수 없으므로 주소에도 남기지 않는다.
  if (role !== null && filterStatus === "off" && hasDetail) {
    setFilter({
      values: EMPTY_CUSTOMER_FILTER,
      dropped: [...dropped, "상세 조건 전체(지금 쓸 수 없는 기능)"],
    });
  }
  // 되살린 상세 조건이 있으면 역할과 기능을 확인할 때까지 조건 없는 목록을 먼저 보이지 않는다.
  const usesList = !isFiltering && !(hasDetail && (role === null || filterStatus === "checking"));
  // 바깥에서 조건을 지웠을 때 입력칸도 비우려고 상세 조건 칸을 새로 그린다.
  const [panelKey, setPanelKey] = useState(0);
  const resultRef = useRef<HTMLDivElement>(null);
  const partialRef = useRef<HTMLDivElement>(null);

  const filters = {
    role: roleFilter || undefined,
    keyword: keyword.trim() || undefined,
    archived: archived ? true : undefined,
  };
  // 정렬·필터·검색어·보관 여부·쪽 크기가 바뀌면 이전 cursor를 버리고 처음 쪽으로 돌아간다.
  const slice = useSliceNavigation(
    JSON.stringify([filters, sort]),
    size,
    restoreSlicePlace(restored, size),
  );
  const { nav } = slice;
  const { position } = nav;
  const criteria = { ...filters, ...toCustomerCriteria(detail) };
  const trail = useCursorTrail(JSON.stringify([criteria, size]), restoredTrail);
  const filtered = useCustomerFilter({ criteria, cursor: trail.cursor, size }, isFiltering);
  // 서버가 이어 보던 위치를 거절하면 첫 쪽부터 다시 읽는다.
  if (
    isFiltering &&
    trail.page > 1 &&
    filtered.isError &&
    !filtered.isFetching &&
    isCursorRejected(filtered.error)
  ) {
    trail.restart();
  }
  const { refetch: refetchFiltered } = filtered;
  const { wasRejected } = trail;
  useEffect(() => {
    if (wasRejected) void refetchFiltered({ cancelRefetch: false });
  }, [wasRejected, refetchFiltered]);
  const savedTrail = isFiltering ? trail.saved : hasDetail ? restoredTrail : "";
  useEffect(() => {
    onStateChange?.({
      keyword,
      role: roleFilter,
      archived,
      sort,
      size,
      ...sliceReturnValues(nav),
      ...detail,
      trail: savedTrail,
    });
  }, [keyword, roleFilter, archived, sort, size, nav, detail, savedTrail, onStateChange]);
  const query = useCustomerList(
    {
      ...filters,
      sort: sort || undefined,
      page: position.kind === "page" ? position.page : 0,
      size,
      cursor: position.kind === "cursor" ? position.cursor : undefined,
      edge: position.kind === "last" ? "LAST" : undefined,
    },
    usesList,
  );
  const queryData = query.data;
  const observe = slice.observe;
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

  // 검색·필터 결과는 1만 명까지만 세어 목록과 함께 보여주고, 정확한 건수는 사용자가 요청할 때만 센다.
  const boundedCount = useCustomerCount(filters, usesList, SEARCH_COUNT_LIMIT);
  const { isNarrowed } = useRecordScope();
  const exactCount = useExactCountJob({
    kind: "customers",
    criteria: filters,
    fallback: (criteria, signal) => countCustomers(criteria, signal),
  });

  // 검색어나 조건을 바꿔도 고른 고객을 유지한다. 병합은 두 명을 골랐을 때만, 담당자 변경은 여러 명을 한 번에 한다.
  const isSelected = (customerId: number) => selected.some((item) => item.id === customerId);

  function toggleSelected(target: SelectedCustomer) {
    setSelected((current) =>
      current.some((item) => item.id === target.id)
        ? current.filter((item) => item.id !== target.id)
        : [...current, target],
    );
  }

  /** 지금 쪽에 보이는 고객은 화면에 있는 최신 버전을 쓴다. */
  function openAssign() {
    const visible = new Map(rows.map((row) => [row.customerId, toTarget(row)]));
    setAssigning(selected.map((item) => visible.get(item.id) ?? item));
  }

  async function reloadTargets() {
    const latest = await active.refetch();
    return latest.isSuccess ? latest.data.items.map(toTarget) : [];
  }

  const columns = [
    ...(canManage
      ? [
          {
            key: "select",
            widthClass: "w-16",
            header: "선택",
            render: (row: Row) => (
              <Checkbox
                ariaLabel={`${row.name} 선택`}
                checked={isSelected(row.customerId)}
                disabled={Boolean(row.deletedAt)}
                onCheckedChange={() => toggleSelected(toTarget(row))}
              />
            ),
          },
        ]
      : []),
    {
      key: "name",
      widthClass: "w-[156px]",
      header: "이름",
      render: (row: Row) => (
        <span className="flex flex-wrap items-center gap-2">
          <Link
            href={`/customers/${row.customerId}`}
            title={row.name}
            className="block max-w-[16rem] truncate font-bold text-ink hover:text-primary hover:underline"
          >
            {row.name}
          </Link>
          {row.deletedAt ? (
            <Badge tone="gray" className="h-7 min-w-[56px] px-3 text-caption">
              보관
            </Badge>
          ) : null}
        </span>
      ),
    },
    { key: "type", header: "구분", render: (row: Row) => (row.isCorporation ? "법인" : "개인") },
    {
      key: "phone",
      header: "연락처",
      render: (row: Row) =>
        row.phone ? (
          <span className="flex flex-wrap items-center gap-2 whitespace-nowrap">
            {row.phone}
            <CallLink phone={row.phone} name={row.name} />
          </span>
        ) : (
          "-"
        ),
    },
    {
      key: "roles",
      header: "역할",
      render: (row: Row) => (
        <span className="flex flex-wrap gap-1">
          {row.roles.map((item) =>
            isCustomerRole(item) ? (
              <Badge
                key={item}
                tone={CUSTOMER_ROLE_TONE[item]}
                className="h-7 min-w-[64px] px-3 text-caption"
              >
                {CUSTOMER_ROLE_LABEL[item]}
              </Badge>
            ) : (
              <span key={item}>{item}</span>
            ),
          )}
        </span>
      ),
    },
    ...(isFiltering
      ? [{ key: "manager", header: "담당자", render: (row: Row) => row.managingMemberName ?? "-" }]
      : []),
    ...(hasContactDates
      ? [
          {
            key: "contact",
            header: "연락일",
            render: (row: Row) => <ContactDateCell dates={row} />,
          },
        ]
      : []),
    { key: "updated", header: "수정일", render: (row: Row) => formatSeoulDate(row.updatedAt) },
  ];

  function applyDetail(values: CustomerFilterValues) {
    setFilter({ values, dropped: [] });
    slice.first();
  }

  const active = isFiltering ? filtered : query;
  const isDenied =
    active.isError && active.error instanceof ApiError && [403, 429].includes(active.error.status);
  // 목록을 다시 읽지 못해 오류 화면으로 바뀌어도 처리 결과가 사라지지 않게 두 화면의 같은 자리에 둔다.
  const dialogs = (
    <>
      {assigning && bulkJobs.isAvailable ? (
        <BulkJobDialog
          kind="CUSTOMER_ASSIGN"
          selected={assigning}
          // 서버 작업은 상세 조건을 받지 않는다. 그대로 보내면 보이는 것보다 많은 고객이 바뀌므로 전체를 고르지 못하게 한다.
          filter={
            hasDetail
              ? null
              : {
                  selection: { type: "FILTER", customer: filters },
                  conditions: [
                    filters.keyword ? `검색어 ‘${filters.keyword}’` : "",
                    isCustomerRole(roleFilter) ? `역할 ${CUSTOMER_ROLE_LABEL[roleFilter]}` : "",
                  ].filter((text) => text !== ""),
                }
          }
          isBlocked={isDenied}
          onStarted={() => setSelected([])}
          onClose={() => setAssigning(null)}
        />
      ) : null}
      {assigning && !bulkJobs.isAvailable ? (
        <ReassignDialog
          targetType="CUSTOMER"
          selected={assigning}
          reload={reloadTargets}
          isBlocked={isDenied}
          onClose={() => setAssigning(null)}
          onDone={() => {
            setAssigning(null);
            setSelected([]);
          }}
        />
      ) : null}
    </>
  );

  // 상세 조건 조회만 거절됐으면 아래에서 조건을 지울 길을 남기고, 기본 목록이 거절됐을 때만 화면 전체를 바꾼다.
  if (isDenied && !isFiltering) {
    return (
      <>
        <ErrorScreen
          kind={toErrorScreenKind(active.error)}
          error={active.error}

          onRetry={() => void active.refetch()}
        />
        {dialogs}
      </>
    );
  }

  const filterData = isFiltering ? filtered.data : undefined;
  const rows: Row[] = active.data?.items ?? [];
  // 병합할 두 명까지만 이름으로 보인다. 담당자를 바꾸려고 여러 쪽에서 많이 고르면 건수만 보인다.
  const hiddenSelected =
    canFilter && !isDenied && selected.length <= MERGE_SELECTION
      ? selected.filter((item) => !rows.some((row) => row.customerId === item.id))
      : [];
  const totalCount = sliceTotalCount(slice.nav, exactTotalCount(boundedCount, exactCount));
  const paging = isFiltering
    ? {
        hasNext: filterData?.hasNext ?? false,
        page: trail.page,
        onPageChange: (target: number) => trail.changePage(target, filterData?.nextCursor),
        paging: trail.paging,
      }
    : {
        totalCount,
        hasNext: query.data?.hasNext ?? false,
        countAction: query.data ? (
          <BoundedCountAction
            bounded={boundedCount}
            job={exactCount}
            unit="명"
            exactAvailable={!isNarrowed}
            totalHidden={slice.nav.label.kind === "end"}
          />
        ) : null,
        page: sliceNumber(slice.nav),
        onPageChange: (target: number) => sliceChangePage(slice, queryData, target),
        paging: slicePaging(slice, queryData, totalCount, size),
      };

  return (
    <>
      <div className="flex flex-col gap-6">
        <PageHeader title="고객 관리" />
        <div className="flex flex-wrap items-center gap-4">
          <CreateLink href="/customers/new" isDisabled={isReadOnly}>
            고객 등록
          </CreateLink>
          <div className="min-w-0 max-w-[856px] flex-[1_1_260px]">
            <SearchField
              label="고객 검색"
              placeholder="이름·연락처"
              value={draftKeyword}
              onValueChange={setDraftKeyword}
              onSearch={() => {
                setKeyword(submittedTerm(draftKeyword));
                slice.first();
              }}
              onAutoSearch={(value) => {
                if (value.trim() === keyword.trim()) return;
                setKeyword(value);
                slice.first();
              }}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
          <SelectField
            layout="inline"
            label="역할"
            value={roleFilter}
            options={[
              { value: "", label: "전체" },
              ...CUSTOMER_ROLES.map((value) => ({ value, label: CUSTOMER_ROLE_LABEL[value] })),
            ]}
            onValueChange={(value) => {
              setRoleFilter(value);
              slice.first();
            }}
          />
          <SelectField
            layout="inline"
            label="정렬"
            value={isFiltering ? "" : sort}
            disabled={isFiltering}
            options={LIST_SORT_OPTIONS.map((item) => ({ value: item.value, label: item.label }))}
            onValueChange={(value) => {
              setSort(value);
              slice.first();
            }}
          />
          <div className="flex items-center gap-5 text-body font-semibold text-ink-2">
            <span aria-hidden="true">보관 고객 보기</span>
            <Toggle
              label="보관 고객 보기"
              checked={archived}
              onCheckedChange={(value) => {
                setArchived(value);
                if (!canFilter) setSelected([]);
                slice.first();
              }}
            />
          </div>
          {canManage && !archived ? (
            <div className="flex flex-wrap items-center gap-3">
              {/* 고르는 순간 줄이 늘어 목록이 밀리지 않게 아무도 고르지 않았을 때도 자리를 둔다. */}
              <span className="text-caption text-ink-2">
                {selected.length.toLocaleString("ko-KR")}명 선택
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={selected.length === 0}
                onClick={() => setSelected([])}
              >
                선택 해제
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={
                  isReadOnly ||
                  (bulkJobs.isAvailable
                    ? active.isPlaceholderData ||
                      ((rows.length === 0 || hasDetail) && selected.length === 0)
                    : bulkJobs.isChecking || selected.length === 0)
                }
                onClick={openAssign}
              >
                담당자 변경
              </Button>
            </div>
          ) : null}
          <RecentBulkJobs jobs={bulkJobs.jobs} />
          {isOwner ? (
            <div ref={mergeRef} tabIndex={-1} className="flex items-center gap-3 outline-none">
              {selected.length === MERGE_SELECTION ? (
                <Link
                  href={`/customers/merge?primary=${selected[0]?.id}&merged=${selected[1]?.id}`}
                  className="inline-flex h-10 items-center rounded-control border border-primary bg-primary-soft px-4 text-caption font-semibold text-primary hover:bg-primary-line"
                >
                  선택한 두 고객 병합
                </Link>
              ) : (
                <span className="text-caption text-ink-2">
                  중복 등록된 고객은 두 명을 선택해 병합할 수 있습니다.
                </span>
              )}
            </div>
          ) : null}
          {hiddenSelected.length > 0 ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-caption text-ink-2">
              <span id="hidden-merge-selection">지금 목록에 없는 병합 선택</span>
              <ul
                aria-labelledby="hidden-merge-selection"
                className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2"
              >
                {hiddenSelected.map((item) => {
                  const label = item.phone ? `${item.name} ${item.phone}` : item.name;
                  return (
                    <li key={item.id} className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 break-words font-semibold text-ink">{label}</span>
                      <Button
                        size="sm"
                        variant="outlined"
                        aria-label={`${label} 병합 선택에서 빼기`}
                        onClick={() => {
                          // 누른 단추가 사라지므로 바로 옆의 병합 안내로 초점을 옮긴다.
                          mergeRef.current?.focus();
                          toggleSelected(item);
                        }}
                      >
                        빼기
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
        <FilterNotices
          dropped={dropped}
          onDismiss={() => setFilter({ values: detail, dropped: [] })}
          isUnchecked={hasDetail && filterStatus === "failed"}
          onRecheck={recheckFilter}
        />
        {canFilter ? (
          <CustomerFilterPanel key={panelKey} applied={detail} onApply={applyDetail} />
        ) : null}
        {isFiltering && !isDenied ? (
          <div ref={partialRef} tabIndex={-1} role="status" className="outline-none">
            {filterData?.partial ? (
              <div className="flex flex-wrap items-center gap-3 text-body text-ink-2">
                <p>고객이 많아 일부만 찾아봤습니다. 이어서 찾으면 더 나올 수 있습니다.</p>
                {filterData.nextCursor ? (
                  <Button
                    size="sm"
                    variant="outlined"
                    onClick={() => {
                      // 누른 단추는 새 결과를 받는 동안 사라지므로 안내 자리로 초점을 옮긴다.
                      partialRef.current?.focus();
                      trail.next(filterData.nextCursor);
                    }}
                  >
                    더 찾기
                  </Button>
                ) : null}
              </div>
            ) : (
              <p className="text-caption text-ink-2">
                상세 조건으로 찾은 고객은 최근 수정한 순서로 보입니다.
              </p>
            )}
          </div>
        ) : null}
        {archived || isFiltering || !query.data ? null : (
          <PropertyCustomerMatches
            keyword={keyword}
            role={roleFilter}
            shownIds={new Set(query.data.items.map((item) => item.customerId))}
          />
        )}
        <SliceNotice
          message={!isFiltering ? slice.nav.notice : wasRejected ? SLICE_RESET_NOTICE : undefined}
          onDismiss={isFiltering ? trail.first : slice.dismissNotice}
          approximate={!isFiltering && sliceApproximate(slice.nav)}
        />
        <div ref={resultRef} tabIndex={-1} className="outline-none">
          {isDenied ? (
            <ErrorScreen
              kind={toErrorScreenKind(active.error)}
              error={active.error}
              {...(active.error instanceof ApiError && active.error.status === 403
                ? {
                    title: "상세 조건으로 찾을 수 없습니다",
                    description:
                      "상세 조건으로 찾을 권한이 없습니다. 조건을 지우면 기본 목록을 볼 수 있습니다.",
                  }
                : {})}
              onRetry={() => void active.refetch()}
              actions={
                <Button
                  variant="outlined"
                  onClick={() => {
                    // 누른 단추가 사라지므로 목록 자리로 초점을 옮긴다.
                    resultRef.current?.focus();
                    setPanelKey((current) => current + 1);
                    applyDetail(EMPTY_CUSTOMER_FILTER);
                  }}
                >
                  조건 지우고 기본 목록 보기
                </Button>
              }
            />
          ) : (
            <ArrangedTable
              viewKey="customers.table"
              fixedKeys={["select", "name"]}
              caption="고객 목록"
              columns={columns}
              rows={rows}
              getRowId={(row) => String(row.customerId)}
              getRowHref={(row) => `/customers/${row.customerId}`}
              {...paging}
              pageSize={size}
              onPageSizeChange={setSize}
              isLoading={active.isPending}
              errorMessage={
                active.isError
                  ? describeCustomerError(active.error, "고객 목록을 불러오지 못했습니다.")
                  : undefined
              }
              onRetry={() => void active.refetch()}
              emptyMessage={
                isFiltering && filterData?.partial
                  ? "지금까지 찾아본 고객 중에는 조건에 맞는 고객이 없습니다."
                  : isFiltering && trail.page > 1
                    ? "조건에 맞는 고객이 더 없습니다."
                    : isFiltering && filterData?.emptyReason !== "NO_CUSTOMERS"
                      ? "조건에 맞는 고객이 없습니다. 상세 조건이나 검색어를 바꿔 주세요."
                      : archived
                        ? "보관된 고객이 없습니다."
                        : keyword.trim() !== "" || roleFilter !== ""
                          ? "조건에 맞는 고객이 없습니다. 검색어나 조건을 바꿔 주세요."
                          : intakeClosed
                            ? "등록된 고객이 없습니다. 지금은 고객 자료 등록이 열려 있지 않아 새로 등록할 수 없습니다."
                            : "등록된 고객이 없습니다. 고객 등록 버튼으로 첫 고객을 등록해 주세요."
              }
            />
          )}
        </div>
      </div>
      {dialogs}
    </>
  );
}
