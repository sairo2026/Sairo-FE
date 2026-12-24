"use client";

import Link from "next/link";
import { UserSeatCapacity } from "@/features/billing/components/user-seat-capacity";
import { useState } from "react";
import { FormNotice } from "@/shared/components/feedback/form-frame";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { Badge } from "@/shared/components/ui/badge";
import { SecondaryLink } from "@/shared/components/ui/secondary-link";
import { DataTable } from "@/shared/components/ui/data-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { PageHeader } from "@/shared/components/ui/page-header";
import { Tabs } from "@/shared/components/ui/tabs";
import { MEMBERSHIP_NOTICE_COPY } from "../model/legal-copy";
import type { OfficeMembershipListWire } from "../api/office.api";
import { useMemberships } from "../hooks/office-queries";
import {
  MEMBERSHIP_STATUS_LABEL,
  MEMBERSHIP_STATUS_TONE,
  ROLE_LABEL,
  labelOf,
} from "../model/labels";

function billableLabel(value: boolean | null | undefined): string {
  if (value === null || value === undefined) return "-";
  return value ? "대상" : "아님";
}

function useTableState() {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize>(25);
  return {
    page,
    size,
    setPage,
    setSize: (next: PageSize) => {
      setSize(next);
      setPage(1);
    },
  };
}

function MemberListTab({ status, isOwner }: { status?: "SUSPENDED"; isOwner: boolean }) {
  const table = useTableState();
  const query = useMemberships({ status, page: table.page - 1, size: table.size });
  const base = [
    {
      key: "name",
      header: "이름",
      render: (row: MemberRow) =>
        isOwner ? (
          <Link
            href={`/members/${row.membershipId}`}
            aria-label={`${row.displayName} 상세`}
            className="font-semibold text-ink hover:text-primary hover:underline"
          >
            {row.displayName}
          </Link>
        ) : (
          row.displayName
        ),
    },
    { key: "role", header: "역할", render: (row: MemberRow) => labelOf(ROLE_LABEL, row.role) },
  ];
  const ownerColumns = [
    {
      key: "status",
      header: "접근 상태",
      render: (row: MemberRow) => (
        <Badge tone={MEMBERSHIP_STATUS_TONE[row.status]}>
          {row.status === "APPROVED" ? "정상" : MEMBERSHIP_STATUS_LABEL[row.status]}
        </Badge>
      ),
    },
    {
      key: "billable",
      header: "과금 대상",
      render: (row: MemberRow) => billableLabel(row.billable),
    },
  ];
  return (
    <DataTable
      caption={status === "SUSPENDED" ? "접근 정지 구성원 목록" : "구성원 목록"}
      columns={isOwner ? [...base, ...ownerColumns] : base}
      rows={query.data?.items ?? []}
      getRowId={(row) => String(row.membershipId)}
      getRowHref={isOwner ? (row) => `/members/${row.membershipId}` : undefined}
      totalCount={query.data?.totalElements ?? 0}
      page={table.page}
      pageSize={table.size}
      onPageChange={table.setPage}
      onPageSizeChange={table.setSize}
      isLoading={query.isPending}
      errorMessage={query.isError ? "구성원 목록을 불러오지 못했습니다." : undefined}
      onRetry={() => void query.refetch()}
      emptyMessage={
        status === "SUSPENDED" ? "접근이 정지된 구성원이 없습니다." : "구성원이 없습니다."
      }
    />
  );
}

type MemberRow = OfficeMembershipListWire["items"][number];
export function MembersScreen() {
  const { role } = useOfficeAccess();
  const isOwner = role === "OWNER";
  const [tab, setTab] = useState("members");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="구성원"
        description={
          isOwner
            ? "사무소에 속한 구성원을 관리합니다."
            : "사무소에 속한 구성원의 이름과 역할을 확인합니다."
        }
        actions={
          isOwner ? (
            <div className="flex flex-wrap gap-2">
              <SecondaryLink href="/members/requests">참여 요청·초대</SecondaryLink>
              <SecondaryLink href="/members/owner-transfer">대표 이전</SecondaryLink>
            </div>
          ) : (
            <SecondaryLink href="/members/owner-transfer">대표 이전 확인</SecondaryLink>
          )
        }
      />
      {isOwner ? (
        <>
          <FormNotice>
            {`${MEMBERSHIP_NOTICE_COPY.ownerResponsibility} ${MEMBERSHIP_NOTICE_COPY.withdrawnMember}`}
          </FormNotice>
          <UserSeatCapacity />
          <Tabs
            label="구성원 보기"
            activeKey={tab}
            onActiveKeyChange={setTab}
            items={[
              { key: "members", label: "구성원", panel: <MemberListTab isOwner /> },
              {
                key: "suspended",
                label: "접근 정지",
                panel: <MemberListTab status="SUSPENDED" isOwner />,
              },
            ]}
          />
        </>
      ) : (
        <MemberListTab isOwner={false} />
      )}
      {isOwner ? null : (
        <FormNotice>접근 상태 같은 자세한 정보는 대표만 볼 수 있습니다.</FormNotice>
      )}
    </div>
  );
}
