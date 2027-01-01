"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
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
import { CallLink } from "@/shared/components/ui/call-link";
import { CreateLink } from "@/shared/components/ui/create-link";
import {
  BoundedCountAction,
  exactTotalCount,
  SEARCH_COUNT_LIMIT,
} from "@/shared/components/ui/bounded-count";
import { DataTable, readPageSize } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SliceNotice } from "@/shared/components/ui/slice-notice";
import { SearchField } from "@/shared/components/ui/search-field";
import { Button } from "@/shared/components/ui/button";
import { Checkbox, SelectField, Toggle } from "@/shared/components/ui/select-field";
import { formatSeoulDate } from "@/shared/lib/format";
import { useLaunchAvailability } from "@/shared/components/feedback/launch-availability";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useRecordScope } from "@/shared/session/record-scope";
import { subscribeTabPrincipalEpoch } from "@/shared/session/session-principal";
import { useExactCountJob } from "@/shared/hooks/use-exact-count-job";
import { useSliceNavigation } from "@/shared/hooks/use-slice-navigation";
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
import { useCustomerCount, useCustomerList } from "../hooks/customer-queries";
import {
  CUSTOMER_ROLES,
  CUSTOMER_ROLE_LABEL,
  CUSTOMER_ROLE_TONE,
  isCustomerRole,
} from "../model/labels";
import { LIST_SORT_OPTIONS, readListSort } from "@/shared/lib/list-sort";
import { describeCustomerError } from "../model/messages";
import { PropertyCustomerMatches } from "./property-customer-matches";

type Row = CustomerListResponse["items"][number];

/** 병합은 두 명을 골랐을 때만 할 수 있다. */
const MERGE_SELECTION = 2;

const toTarget = (row: Row): BulkTarget => ({
  id: row.customerId,
  name: row.name,
  version: row.version,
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
};

export const CUSTOMER_LIST_DEFAULTS: CustomerListState = {
  keyword: "",
  role: "",
  archived: false,
  sort: "",
  size: 25,
  page: 1,
  place: "",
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
  const [selected, setSelected] = useState<readonly BulkTarget[]>([]);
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
  useEffect(() => {
    onStateChange?.({
      keyword,
      role: roleFilter,
      archived,
      sort,
      size,
      ...sliceReturnValues(nav),
    });
  }, [keyword, roleFilter, archived, sort, size, nav, onStateChange]);
  const query = useCustomerList({
    ...filters,
    sort: sort || undefined,
    page: position.kind === "page" ? position.page : 0,
    size,
    cursor: position.kind === "cursor" ? position.cursor : undefined,
    edge: position.kind === "last" ? "LAST" : undefined,
  });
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
  const boundedCount = useCustomerCount(filters, true, SEARCH_COUNT_LIMIT);
  const { isNarrowed } = useRecordScope();
  const exactCount = useExactCountJob({
    kind: "customers",
    criteria: filters,
    fallback: (criteria, signal) => countCustomers(criteria, signal),
  });

  const rows = queryData?.items ?? [];
  const selectedIds = new Set(selected.map((item) => item.id));

  function toggleSelected(row: Row) {
    setSelected((current) =>
      current.some((item) => item.id === row.customerId)
        ? current.filter((item) => item.id !== row.customerId)
        : [...current, toTarget(row)],
    );
  }

  /** 지금 쪽에 보이는 고객은 화면에 있는 최신 버전을 쓴다. */
  function openAssign() {
    const visible = new Map(rows.map((row) => [row.customerId, toTarget(row)]));
    setAssigning(selected.map((item) => visible.get(item.id) ?? item));
  }

  async function reloadTargets() {
    const latest = await query.refetch();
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
                checked={selectedIds.has(row.customerId)}
                disabled={Boolean(row.deletedAt)}
                onCheckedChange={() => toggleSelected(row)}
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
    { key: "updated", header: "수정일", render: (row: Row) => formatSeoulDate(row.updatedAt) },
  ];

  // 목록을 다시 읽지 못해 오류 화면으로 바뀌어도 처리 결과가 사라지지 않게 두 화면의 같은 자리에 둔다.
  const blockedError =
    query.isError && query.error instanceof ApiError && [403, 429].includes(query.error.status)
      ? query.error
      : null;
  const dialogs = (
    <>
      {assigning && bulkJobs.isAvailable ? (
        <BulkJobDialog
          kind="CUSTOMER_ASSIGN"
          selected={assigning}
          filter={{
            selection: { type: "FILTER", customer: filters },
            conditions: [
              filters.keyword ? `검색어 ‘${filters.keyword}’` : "",
              isCustomerRole(roleFilter) ? `역할 ${CUSTOMER_ROLE_LABEL[roleFilter]}` : "",
            ].filter((text) => text !== ""),
          }}
          isBlocked={blockedError !== null}
          onStarted={() => setSelected([])}
          onClose={() => setAssigning(null)}
        />
      ) : null}
      {assigning && !bulkJobs.isAvailable ? (
        <ReassignDialog
          targetType="CUSTOMER"
          selected={assigning}
          reload={reloadTargets}
          isBlocked={blockedError !== null}
          onClose={() => setAssigning(null)}
          onDone={() => {
            setAssigning(null);
            setSelected([]);
          }}
        />
      ) : null}
    </>
  );

  if (blockedError) {
    return (
      <>
        <ErrorScreen
          kind={toErrorScreenKind(blockedError)}
          error={blockedError}

          onRetry={() => void query.refetch()}
        />
        {dialogs}
      </>
    );
  }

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
                setKeyword(draftKeyword);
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
            value={sort}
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
                setSelected([]);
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
                    ? query.isPlaceholderData || (rows.length === 0 && selected.length === 0)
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
            <div className="flex items-center gap-3">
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
        </div>
        <SliceNotice
          message={slice.nav.notice}
          onDismiss={slice.dismissNotice}
          approximate={sliceApproximate(slice.nav)}
        />
        {archived || !query.data ? null : (
          <PropertyCustomerMatches
            keyword={keyword}
            role={roleFilter}
            shownIds={new Set(query.data.items.map((item) => item.customerId))}
          />
        )}
        <DataTable
          caption="고객 목록"
          columns={columns}
          rows={rows}
          getRowId={(row) => String(row.customerId)}
          getRowHref={(row) => `/customers/${row.customerId}`}
          totalCount={sliceTotalCount(slice.nav, exactTotalCount(boundedCount, exactCount))}
          hasNext={query.data?.hasNext ?? false}
          countAction={
            query.data ? (
              <BoundedCountAction
                bounded={boundedCount}
                job={exactCount}
                unit="명"
                exactAvailable={!isNarrowed}
                totalHidden={slice.nav.label.kind === "end"}
              />
            ) : null
          }
          page={sliceNumber(slice.nav)}
          pageSize={size}
          onPageChange={(target) => sliceChangePage(slice, queryData, target)}
          paging={slicePaging(
            slice,
            queryData,
            sliceTotalCount(slice.nav, exactTotalCount(boundedCount, exactCount)),
            size,
          )}
          onPageSizeChange={setSize}
          isLoading={query.isPending}
          errorMessage={
            query.isError
              ? describeCustomerError(query.error, "고객 목록을 불러오지 못했습니다.")
              : undefined
          }
          onRetry={() => void query.refetch()}
          emptyMessage={
            archived
              ? "보관된 고객이 없습니다."
              : keyword.trim() !== "" || roleFilter !== ""
                ? "조건에 맞는 고객이 없습니다. 검색어나 조건을 바꿔 주세요."
                : intakeClosed
                  ? "등록된 고객이 없습니다. 지금은 고객 자료 등록이 열려 있지 않아 새로 등록할 수 없습니다."
                  : "등록된 고객이 없습니다. 고객 등록 버튼으로 첫 고객을 등록해 주세요."
          }
        />
      </div>
      {dialogs}
    </>
  );
}
