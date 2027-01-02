"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { DataTable, readPageSize } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { MemberSelectField } from "@/shared/components/ui/member-select-field";
import { PageHeader } from "@/shared/components/ui/page-header";
import { SearchField } from "@/shared/components/ui/search-field";
import { submittedTerm } from "@/shared/hooks/use-entity-search";
import { formatSeoulDate } from "@/shared/lib/format";
import { isFreshQuery } from "@/shared/lib/query-fresh";
import { useApprovedMembers } from "@/shared/session/assignable-members";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useMyMembership } from "../hooks/home-queries";
import { useWorkCustomers } from "../hooks/work-sharing-queries";
import { describeWorkError } from "../model/messages";
import { MINE, SHARED_CUSTOMERS_DEFAULTS, readMemberFilter } from "../model/work-scope";
import type { SharedCustomersState } from "../model/work-scope";

export type SharedCustomersScreenProps = {
  /** 뒤로 가기로 돌아왔을 때의 조건과 쪽. 처음 그릴 때만 쓴다. */
  restored?: SharedCustomersState;
  onStateChange?: (state: SharedCustomersState) => void;
};

function SharedCustomers({
  restored = SHARED_CUSTOMERS_DEFAULTS,
  onStateChange,
}: SharedCustomersScreenProps) {
  // 조건 없이 부르면 사무소의 모든 고객이 오므로 공동 담당자가 비지 않게 한다.
  const [sharedWith, setSharedWith] = useState(() => readMemberFilter(restored.sharedWith) || MINE);
  const [manager, setManager] = useState(() => {
    const value = readMemberFilter(restored.manager);
    return value === MINE ? "" : value;
  });
  const [page, setPage] = useState(restored.page);
  const [size, setSize] = useState<PageSize>(() => readPageSize(restored.size));
  const [draftKeyword, setDraftKeyword] = useState(restored.keyword);
  const [keyword, setKeyword] = useState(restored.keyword.trim());
  useEffect(() => {
    onStateChange?.({ sharedWith, manager, keyword, size, page });
  }, [sharedWith, manager, keyword, size, page, onStateChange]);

  function applyKeyword(value: string) {
    const next = value.trim();
    if (next === keyword) return;
    setKeyword(next);
    setPage(1);
  }

  const me = useMyMembership();
  const members = useApprovedMembers();
  const myId = isFreshQuery(me) ? me.data.membershipId : undefined;
  const sharedWithId = sharedWith === MINE ? myId : Number(sharedWith);
  const waitingForMe = sharedWithId === undefined;
  const meFailed = waitingForMe && me.isError && !me.isFetching;
  const query = useWorkCustomers(
    {
      sharedWithMembershipId: sharedWithId,
      managingMembershipId: manager === "" ? undefined : Number(manager),
      q: keyword === "" ? undefined : keyword,
      page: page - 1,
      size,
    },
    !waitingForMe,
  );
  const fresh = !waitingForMe && isFreshQuery(query);
  const queryFailed = !waitingForMe && query.isError && !query.isFetching;
  // 공유가 풀려 지금 쪽이 없어지면 남은 마지막 쪽으로 옮긴다.
  const lastPage = fresh ? Math.max(1, Math.ceil(query.data.totalElements / size)) : 1;
  const pageGone = fresh && page > lastPage;
  if (pageGone) setPage(lastPage);
  const listFresh = fresh && !pageGone;
  const memberOptions = (members.data ?? []).map((item) => ({
    value: String(item.membershipId),
    label: item.displayName,
  }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="공유받은 고객"
        description="공동 담당자로 지정된 고객을 모아 봅니다. 공동 담당자는 고객 상세에서 바꿀 수 있습니다."
      />
      <SearchField
        label="고객 이름 검색"
        placeholder="고객 이름으로 찾기"
        value={draftKeyword}
        onValueChange={setDraftKeyword}
        onSearch={() => applyKeyword(submittedTerm(draftKeyword))}
        onAutoSearch={applyKeyword}
      />
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <MemberSelectField
          searchableMembers={members.data ?? []}
          layout="inline"
          label="공동 담당자"
          value={sharedWith}
          options={[
            { value: MINE, label: "나" },
            ...memberOptions.filter((item) => item.value !== String(myId)),
          ]}
          onValueChange={(value) => {
            setSharedWith(value);
            setPage(1);
          }}
        />
        <MemberSelectField
          searchableMembers={members.data ?? []}
          layout="inline"
          label="담당자"
          value={manager}
          options={[{ value: "", label: "전체 담당자" }, ...memberOptions]}
          onValueChange={(value) => {
            setManager(value);
            setPage(1);
          }}
        />
      </div>
      {members.isError && !members.isFetching ? (
        <p role="alert" className="text-caption text-status-danger-text">
          구성원 목록을 불러오지 못해 다른 담당자를 고를 수 없습니다.{" "}
          <button
            type="button"
            className="underline clickable-link"
            onClick={() => void members.refetch()}
          >
            구성원 목록 다시 불러오기
          </button>
        </p>
      ) : null}
      <DataTable
        caption="공유받은 고객 목록"
        rows={listFresh ? query.data.items : []}
        getRowId={(row) => String(row.customerId)}
        totalCount={listFresh ? query.data.totalElements : undefined}
        page={page}
        pageSize={size}
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setSize(next);
          setPage(1);
        }}
        isLoading={waitingForMe ? !meFailed : !listFresh && !queryFailed}
        errorMessage={
          meFailed
            ? "내 정보를 확인하지 못해 공유받은 고객을 불러오지 못했습니다."
            : queryFailed
              ? describeWorkError(query.error, "공유받은 고객을 불러오지 못했습니다.")
              : undefined
        }
        onRetry={() => void (meFailed ? me.refetch() : query.refetch())}
        emptyMessage={
          keyword !== "" || manager !== ""
            ? "조건에 맞는 공유 고객이 없습니다. 검색어나 담당자를 바꿔 보세요."
            : "아직 공동 담당으로 지정된 고객이 없습니다."
        }
        getRowHref={(row) => `/customers/${row.customerId}`}
        columns={[
          {
            key: "name",
            header: "고객 이름",
            render: (row) => (
              <Link
                href={`/customers/${row.customerId}`}
                className="font-semibold text-ink hover:text-primary hover:underline"
              >
                {row.name}
              </Link>
            ),
          },
          { key: "manager", header: "담당자", render: (row) => row.managingName ?? "확인 필요" },
          {
            key: "updatedAt",
            header: "최근 수정일",
            render: (row) => formatSeoulDate(row.updatedAt),
          },
        ]}
      />
    </div>
  );
}

export function SharedCustomersScreen(props: SharedCustomersScreenProps) {
  const { role } = useOfficeAccess();
  if (role !== "OWNER" && role !== "AGENT") return <ErrorScreen kind="forbidden" />;
  return <SharedCustomers {...props} />;
}
