"use client";

import Link from "next/link";
import { useState } from "react";
import { ROLE_LABEL, labelOf } from "@/features/office/model/labels";
import type { MemberWorkStatus } from "@/lib/api/contracts/work-sharing.schema";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { DataTable } from "@/shared/components/ui/data-table";
import type { DataTableColumn, PageSize, SortState } from "@/shared/components/ui/data-table";
import { PageHeader } from "@/shared/components/ui/page-header";
import { formatCount } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useWorkStatus } from "../hooks/work-sharing-queries";
import { describeWorkError } from "../model/messages";
import { memberSharedTasksHref, memberTasksHref } from "../model/work-scope";

type CountKey =
  | "tasksTodo"
  | "tasksOverdue"
  | "sharedTasks"
  | "customers"
  | "properties"
  | "contractsOpen"
  | "visitsOpen";

function countColumn(key: CountKey, header: string): DataTableColumn<MemberWorkStatus> {
  return {
    key,
    header,
    isSortable: true,
    align: "right",
    render: (row) => `${formatCount(row[key])}건`,
  };
}

/** 업무 목록에서 같은 조건으로 볼 수 있는 건수만 링크로 잇는다. */
function linkedCount(label: string, count: number, href: string) {
  if (count === 0) return "0건";
  return (
    <Link href={href} aria-label={label} className="font-semibold text-primary clickable-link">
      {formatCount(count)}건
    </Link>
  );
}

const COLUMNS: DataTableColumn<MemberWorkStatus>[] = [
  {
    key: "name",
    header: "이름",
    render: (row) => (
      <span className="flex flex-col gap-1 leading-normal">
        <Link
          href={`/members/${row.membershipId}`}
          className="font-semibold text-ink hover:text-primary hover:underline"
        >
          {row.name}
        </Link>
        <span className="text-caption text-ink-2">{labelOf(ROLE_LABEL, row.role)}</span>
      </span>
    ),
  },
  {
    ...countColumn("tasksTodo", "미완료 업무"),
    render: (row) =>
      linkedCount(
        `${row.name}님의 미완료 업무 ${row.tasksTodo}건 보기`,
        row.tasksTodo,
        memberTasksHref(row.membershipId),
      ),
  },
  {
    ...countColumn("tasksOverdue", "기한 지남"),
    render: (row) =>
      row.tasksOverdue === 0 ? (
        "0건"
      ) : (
        <span className="font-semibold text-status-danger-text">
          {formatCount(row.tasksOverdue)}건
        </span>
      ),
  },
  {
    ...countColumn("sharedTasks", "참여한 공유 업무"),
    render: (row) =>
      linkedCount(
        `${row.name}님이 참여한 공유 업무 ${row.sharedTasks}건 보기`,
        row.sharedTasks,
        memberSharedTasksHref(row.membershipId),
      ),
  },
  countColumn("customers", "담당 고객"),
  countColumn("properties", "담당 매물"),
  countColumn("contractsOpen", "진행 계약"),
  countColumn("visitsOpen", "확정된 방문"),
];

function sorted(rows: readonly MemberWorkStatus[], sort: SortState | undefined) {
  if (!sort) return [...rows];
  const key = sort.key as CountKey;
  const direction = sort.direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => (a[key] - b[key]) * direction);
}

function WorkStatusBoard() {
  const query = useWorkStatus();
  const [sort, setSort] = useState<SortState>();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize>(25);
  // 서버는 구성원을 한 번에 모두 주므로 정렬과 쪽 나누기는 화면에서 한다.
  const rows = sorted(query.data?.members ?? [], sort);
  const lastPage = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, lastPage);
  // 다시 받는 데 실패하면 이전 건수를 지금 건수처럼 보이지 않는다.
  const failed = query.isError && !query.isFetching;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="업무 현황"
        description="구성원별로 지금 맡고 있는 일을 한눈에 봅니다. 업무 건수를 누르면 그 목록이 열립니다."
      />
      <DataTable
        caption="구성원별 업무 현황"
        rows={rows.slice((current - 1) * size, current * size)}
        getRowId={(row) => String(row.membershipId)}
        columns={COLUMNS}
        totalCount={query.isSuccess ? rows.length : undefined}
        page={current}
        pageSize={size}
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setSize(next);
          setPage(1);
        }}
        sort={sort}
        onSortChange={(next) => {
          // 건수는 많은 사람부터 보는 경우가 많아 처음 누르면 큰 수부터 보인다.
          setSort(sort?.key === next.key ? next : { key: next.key, direction: "desc" });
          setPage(1);
        }}
        isLoading={query.isPending || (query.isError && query.isFetching)}
        errorMessage={
          failed ? describeWorkError(query.error, "업무 현황을 불러오지 못했습니다.") : undefined
        }
        onRetry={() => void query.refetch()}
        emptyMessage="표시할 구성원이 없습니다."
      />
    </div>
  );
}

/** 대표 전용. 주소로 들어온 다른 역할은 접근 판정이 먼저 막고, 화면에서도 서버를 부르지 않는다. */
export function WorkStatusScreen() {
  const { role } = useOfficeAccess();
  if (role !== "OWNER") return <ErrorScreen kind="forbidden" />;
  return <WorkStatusBoard />;
}
