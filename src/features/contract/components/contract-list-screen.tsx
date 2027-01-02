"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { Badge } from "@/shared/components/ui/badge";
import { CreateLink } from "@/shared/components/ui/create-link";
import { Toggle } from "@/shared/components/ui/select-field";
import { ArrangedTable } from "@/shared/view-preferences/arranged-table";
import type { PageSize } from "@/shared/components/ui/data-table";
import { PageHeader } from "@/shared/components/ui/page-header";
import { Tabs } from "@/shared/components/ui/tabs";
import { formatSeoulDate } from "@/shared/lib/format";
import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { useLaunchAvailability } from "@/shared/components/feedback/launch-availability";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { useContractList } from "../hooks/contract-queries";
import {
  CONTRACT_STATUS_LABEL,
  CONTRACT_STATUS_TONE,
  DEAL_TYPE_LABEL,
  DOCUMENT_TYPE_LABEL,
  LEASE_STATUS_LABEL,
  SETTLEMENT_STATUS_LABEL,
  labelOf,
  partyText,
} from "../model/labels";
import { describeContractError } from "../model/messages";

const TABS = [
  { key: "valid", label: "유효 계약" },
  { key: "maturity", label: "임대 만기 90일 이내" },
  { key: "draft", label: "초안 계약" },
  { key: "all", label: "전체 계약" },
] as const;

function ContractTable({ tab }: { tab: string }) {
  const { isReadOnly } = useOfficeAccess();
  const availability = useLaunchAvailability({ retryOnMount: false });
  const intakeClosed = availability.data?.customerIntake === false;
  const [partyName, setPartyName] = useState("");
  const [propertyAddress, setPropertyAddress] = useState("");
  const [applied, setApplied] = useState({ partyName: "", propertyAddress: "" });
  const [includeExcluded, setIncludeExcluded] = useState(false);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<PageSize>(25);
  const query = useContractList({
    ...(tab === "valid" ? { contractStatus: "SIGNED" } : {}),
    ...(tab === "draft" ? { contractStatus: "DRAFT" } : {}),
    ...(tab === "maturity" ? { leaseEndWithinDays: 90 } : {}),
    ...(applied.partyName !== "" ? { partyName: applied.partyName } : {}),
    ...(applied.propertyAddress !== "" ? { propertyAddress: applied.propertyAddress } : {}),
    includeExcluded,
    page: page - 1,
    size,
  });

  function search() {
    setApplied({ partyName: partyName.trim(), propertyAddress: propertyAddress.trim() });
    setPage(1);
  }

  if (query.isError && query.error instanceof ApiError && [403, 429].includes(query.error.status)) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        error={query.error}

        onRetry={() => void query.refetch()}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-6">
        <CreateLink href="/contracts/new" isDisabled={isReadOnly}>
          계약 등록
        </CreateLink>
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            search();
          }}
          className="flex h-[58px] min-w-[260px] max-w-[856px] flex-1 items-center gap-4 rounded-control border border-line bg-surface px-5 focus-within:border-primary focus-within:bg-white lg:h-12 lg:gap-2 lg:px-4"
        >
          <label htmlFor="contract-party-search" className="sr-only">
            당사자 이름
          </label>
          <input
            id="contract-party-search"
            type="search"
            value={partyName}
            placeholder="당사자 이름"
            maxLength={100}
            onChange={(event) => setPartyName(event.target.value)}
            className="min-w-0 flex-1 self-stretch bg-transparent text-body font-medium text-ink outline-none placeholder:font-normal placeholder:text-muted"
          />
          <label htmlFor="contract-address-search" className="sr-only">
            매물 주소
          </label>
          <input
            id="contract-address-search"
            type="search"
            value={propertyAddress}
            placeholder="매물 주소"
            maxLength={100}
            onChange={(event) => setPropertyAddress(event.target.value)}
            className="min-w-0 flex-1 self-stretch bg-transparent text-body font-medium text-ink outline-none placeholder:font-normal placeholder:text-muted"
          />
          <button
            type="submit"
            className="h-9 w-14 shrink-0 rounded-small bg-primary text-caption font-semibold text-white hover:bg-primary-hover"
          >
            검색
          </button>
        </form>
      </div>
      <div className="flex items-center gap-3">
        <Toggle
          label="중복 제외 포함"
          checked={includeExcluded}
          onCheckedChange={(next) => {
            setIncludeExcluded(next);
            setPage(1);
          }}
        />
        <span aria-hidden="true" className="text-body font-medium text-ink">
          중복 제외 포함
        </span>
      </div>
      <ArrangedTable
        viewKey="contracts.table"
        fixedKeys={["address"]}
        caption="계약 목록"
        rows={query.data?.items ?? []}
        getRowId={(row) => String(row.contractId)}
        getRowHref={(row) => `/contracts/${row.contractId}`}
        totalCount={query.data?.totalElements ?? 0}
        page={page}
        pageSize={size}
        onPageChange={setPage}
        onPageSizeChange={(next) => {
          setSize(next);
          setPage(1);
        }}
        isLoading={query.isPending}
        errorMessage={
          query.isError
            ? describeContractError(query.error, "계약 목록을 불러오지 못했습니다.")
            : undefined
        }
        onRetry={() => void query.refetch()}
        emptyMessage={
          applied.partyName !== "" || applied.propertyAddress !== ""
            ? "검색어에 맞는 계약이 없습니다. 당사자 이름이나 주소를 바꿔 주세요. 매물명과 연락처로는 찾을 수 없습니다."
            : tab === "maturity"
              ? "임대 만기가 90일 안에 오는 계약이 없습니다."
              : tab === "draft"
                ? "작성 중인 초안 계약이 없습니다."
                : intakeClosed
                  ? "표시할 계약이 없습니다. 지금은 계약 자료 등록이 열려 있지 않아 새로 등록할 수 없습니다."
                  : "표시할 계약이 없습니다. 계약 등록 버튼으로 첫 계약을 등록해 주세요."
        }
        columns={[
          {
            key: "address",
            header: "매물 주소",
            widthClass: "w-[300px]",
            render: (row) => (
              <span className="flex flex-col gap-1">
                <Link
                  href={`/contracts/${row.contractId}`}
                  className="font-semibold text-ink hover:text-primary hover:underline"
                >
                  {row.propertyAddress}
                </Link>
                {row.missingDocumentTypes.length > 0 ? (
                  <span className="text-caption font-semibold text-tag-red-ink">
                    서류 미첨부:{" "}
                    {row.missingDocumentTypes
                      .map((type) => labelOf(DOCUMENT_TYPE_LABEL, type))
                      .join(", ")}
                  </span>
                ) : null}
                {row.excluded ? <span className="text-caption text-muted">중복 제외됨</span> : null}
              </span>
            ),
          },
          {
            key: "deal",
            header: "거래 유형",
            widthClass: "w-[96px]",
            render: (row) => labelOf(DEAL_TYPE_LABEL, row.dealType),
          },
          {
            key: "parties",
            header: "당사자",
            widthClass: "w-[110px]",
            render: (row) => (
              <span className="flex flex-col text-body">
                <span>{partyText(row.sellerLandlordName, row.sellerLandlordPartyCount)}</span>
                <span className="text-ink-2">
                  {partyText(row.buyerTenantName, row.buyerTenantPartyCount)}
                </span>
              </span>
            ),
          },
          {
            key: "signed",
            header: "체결일",
            widthClass: "w-[120px]",
            render: (row) => (row.signedDate ? formatSeoulDate(row.signedDate) : "-"),
          },
          {
            key: "lease",
            header: "임대 만기일",
            widthClass: "w-[120px]",
            render: (row) => (row.leaseEndDate ? formatSeoulDate(row.leaseEndDate) : "-"),
          },
          {
            key: "status",
            header: "상태",
            widthClass: "w-[140px]",
            render: (row) => (
              <span className="flex flex-col items-start gap-1">
                <Badge tone={CONTRACT_STATUS_TONE[row.contractStatus] ?? "gray"}>
                  {labelOf(CONTRACT_STATUS_LABEL, row.contractStatus)}
                </Badge>
                {row.leasePeriodStatus ? (
                  <span className="text-caption text-ink-2">
                    {labelOf(LEASE_STATUS_LABEL, row.leasePeriodStatus)}
                  </span>
                ) : null}
                <span className="text-caption text-muted">
                  잔금 {labelOf(SETTLEMENT_STATUS_LABEL, row.settlementStatus)}
                </span>
              </span>
            ),
          },
          { key: "manager", header: "담당자", render: (row) => row.managingMemberName },
        ]}
      />
    </div>
  );
}

export function ContractListScreen() {
  const { role } = useOfficeAccess();
  const params = useSearchParams();
  const initial = TABS.some((item) => item.key === params.get("tab"))
    ? (params.get("tab") ?? "valid")
    : "valid";
  const [tab, setTab] = useState<string>(initial);
  if (role === "DEPUTY") return <ErrorScreen kind="forbidden" />;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="계약 관리"
        description="사무소의 계약을 한곳에서 봅니다. 서류가 빠진 계약은 경고로 표시합니다."
      />
      <Tabs
        label="계약 보기"
        activeKey={tab}
        onActiveKeyChange={setTab}
        items={TABS.map((item) => ({
          key: item.key,
          label: item.label,
          panel: <ContractTable key={item.key} tab={item.key} />,
        }))}
      />
    </div>
  );
}
