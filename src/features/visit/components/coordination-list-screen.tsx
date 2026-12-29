"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError } from "@/shared/api/client";
import { toErrorScreenKind } from "@/shared/api/error-kind";
import { ErrorScreen } from "@/shared/components/feedback/error-screen";
import { FormNotice } from "@/shared/components/feedback/form-frame";

import { Badge } from "@/shared/components/ui/badge";
import { Button, ButtonLink } from "@/shared/components/ui/button";
<<<<<<< HEAD
import { DataTable, readPageSize } from "@/shared/components/ui/data-table";
=======
import { ArrangedTable } from "@/shared/view-preferences/arranged-table";
>>>>>>> 640563af (feat: 목록에서 볼 열과 순서를 구성원마다 저장)
import type { PageSize } from "@/shared/components/ui/data-table";
import { CreateLink } from "@/shared/components/ui/create-link";
import { PageHeader } from "@/shared/components/ui/page-header";
import { formatSeoulDate } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { CoordinationStatusBadge } from "./coordination-status-badge";
import { CoordinationStatusTiles } from "./coordination-status-tiles";
import { useCoordinationList } from "../hooks/visit-queries";
import { NEXT_ACTION_HASH, isCoordinationStatus, statusLabel } from "../model/labels";
import { describeVisitError } from "../model/messages";

/** 조율 상세의 카드 규격(둥근 16, 테두리, 안쪽 여백 24, 좁은 화면 16)이다. */
const LIST_CARD_CLASS =
  "flex min-w-0 flex-col gap-5 rounded-card-flat border border-line bg-white p-4 sm:p-6";

/** 뒤로 가기로 되살리는 목록 상태 */
export type CoordinationListState = { status: string; size: number; page: number };

export const COORDINATION_LIST_DEFAULTS: CoordinationListState = { status: "", size: 25, page: 1 };

export function CoordinationListScreen({
  initialStatus,
  initialPage = 1,
  initialSize = 25,
  customerId,
  onStateChange,
}: {
  initialStatus?: string;
  initialPage?: number;
  initialSize?: number;
  onStateChange?: (state: CoordinationListState) => void;
  /** 고객 상세에서 들어오면 그 고객의 조율만 보여 준다. */
  customerId?: number;
}) {
  const router = useRouter();
  const { role, isReadOnly } = useOfficeAccess();
  const isDeputy = role === "DEPUTY";
  const [status, setStatus] = useState(
    initialStatus !== undefined && isCoordinationStatus(initialStatus) ? initialStatus : "",
  );
  const [page, setPage] = useState(initialPage);
  const [size, setSize] = useState<PageSize>(() => readPageSize(initialSize));
  useEffect(() => onStateChange?.({ status, size, page }), [status, size, page, onStateChange]);

  const query = useCoordinationList({
    status: status === "" ? undefined : status,
    customerId,
    page: page - 1,
    size,
  });

  if (query.isError && query.error instanceof ApiError && [403, 429].includes(query.error.status)) {
    return (
      <ErrorScreen
        kind={toErrorScreenKind(query.error)}
        error={query.error}

        onRetry={() => void query.refetch()}
      />
    );
  }

  // 화면의 배너·고객명·후보 매물·건수·행 이동·빈 결과 문구·쪽 이동은 방금 성공적으로 받았고 진행 중인 조회가 없는 응답(data)으로만 만든다.
  // 다시 받는 중이거나 다시 받기에 실패하면 캐시에 값이 남아 있어도 쓰지 않는다(재조회 중은 불러오는 중, 실패는 오류 화면).
  // 다시 받는 중(isFetching)에도 캐시 값을 쓰지 않는다. 이때는 불러오는 중으로 보인다.
  const fresh = query.isSuccess && !query.isFetching && !query.isPlaceholderData;
  const data = fresh ? query.data : undefined;
  const refreshing = !query.isError && query.isFetching && query.data !== undefined;
  const counts = data?.statusCounts;
  // 고객 조건을 걸어 요청했다면 서버가 같은 고객으로 걸렀다고 알려 줄 때만(응답의 filteredCustomerId가 요청과 같을 때) 목록을 믿는다.
  // 다르거나 없으면 목록·건수·빈 결과를 고객 기준으로도 전체 기준으로도 단정할 수 없으므로 목록을 보이지 않고 오류로 처리한다.
  const customerFilterApplied = customerId !== undefined && data?.filteredCustomerId === customerId;
  const customerFilterRejected =
    customerId !== undefined && data !== undefined && !customerFilterApplied;
  const rows = data?.items ?? [];
  // 응답이 정상이어도 지금 쪽에 항목이 없는데 전체 건수가 있으면(쪽이 범위를 벗어난 경우 등) 조율이 없다고 하지 않고 쪽만 안내한다.
  const pageEmptyButHasTotal = data !== undefined && rows.length === 0 && data.totalElements > 0;
  const customerName = rows[0]?.customerName;
  const loadFailed = query.isError;
  const errorText = customerFilterRejected
    ? "고객별 조회를 적용하지 못했습니다. 다시 시도하거나 전체 조율 보기로 이동해 주세요."
    : loadFailed
      ? describeVisitError(query.error, "조율 목록을 불러오지 못했습니다.")
      : undefined;
  // 보조원은 고객 조건을 걸어도 배정된 조율 안에서만 찾으므로 빈 결과의 범위를 문구에 밝힌다.
  const customerScope = isDeputy ? "이 고객의 배정된" : "이 고객의";

  function select(next: string) {
    setStatus((current) => (current === next ? "" : next));
    setPage(1);
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {/* 조율 상세와 같은 머리말 규격이다. 최상위 목록이라 경로 표시는 두지 않고, 버튼은 높이 40으로 오른쪽에 모은다. */}
      <PageHeader
        layout="detail"
        title="방문 조율"
        description="고객 한 명이 후보 매물을 골라 방문 일정을 조율합니다."
        actions={
          isDeputy ? undefined : (
            <>
              <CreateLink href="/coordinations/new" isDisabled={isReadOnly} size="header">
                조율 만들기
              </CreateLink>
              {query.data?.directRecordEnabled === true && !isReadOnly ? (
                <ButtonLink href="/coordinations/direct-record" variant="neutral" size="action">
                  다녀온 방문 기록
                </ButtonLink>
              ) : null}
              <ButtonLink href="/granted-properties" variant="neutral" size="action">
                허용받은 매물
              </ButtonLink>
              <ButtonLink href="/coordinations/trust" variant="neutral" size="action">
                받은 평가와 이의 내역
              </ButtonLink>
              {role === "OWNER" ? (
                <ButtonLink href="/coordinations/supervision" variant="neutral" size="action">
                  보조원 고지 감독
                </ButtonLink>
              ) : null}
            </>
          )
        }
      />
      {isDeputy ? <FormNotice>배정된 조율 건만 보입니다.</FormNotice> : null}
      {customerFilterApplied ? (
        <FormNotice>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              {customerName ? `${customerName} 고객` : "선택한 고객"}의 조율만 보고 있습니다. 상태별
              건수는 {isDeputy ? "배정된 조율 전체" : "사무소 전체"} 기준입니다.
            </span>
            <Link href="/coordinations" className="font-semibold text-primary hover:underline">
              전체 조율 보기
            </Link>
          </span>
        </FormNotice>
      ) : null}
      {errorText ? (
        <div className={LIST_CARD_CLASS}>
          <div role="alert" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <p className="text-body text-ink">{errorText}</p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Button
                variant="outlined"
                size="sm"
                isLoading={query.isFetching}
                onClick={() => void query.refetch()}
              >
                다시 시도
              </Button>
              {customerId !== undefined ? (
                <ButtonLink href="/coordinations" variant="neutral" size="action">
                  전체 조율 보기
                </ButtonLink>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
      {errorText ? null : (
        <>
          <div className={LIST_CARD_CLASS}>
            {counts ? (
              <CoordinationStatusTiles
                countFor={(key) => counts[key]}
                selected={status}
                onSelect={select}
              />
            ) : (
              <p role="status" className="text-caption text-ink-2">
                {refreshing ? "목록을 다시 불러오는 중입니다." : "상태별 건수를 불러오는 중입니다."}
              </p>
            )}
          </div>
          <div className={LIST_CARD_CLASS}>
            <ArrangedTable
              viewKey="coordinations.table"
              fixedKeys={["customer"]}
              caption="방문 조율 목록"
              rows={rows}
              getRowId={(row) => String(row.coordinationId)}
              getRowHref={(row) => `/coordinations/${row.coordinationId}`}
              totalCount={data?.totalElements}
              page={page}
              pageSize={size}
              onPageChange={setPage}
              onPageSizeChange={(next) => {
                setSize(next);
                setPage(1);
              }}
              isLoading={query.isPending || refreshing}
              emptyMessage={
                pageEmptyButHasTotal
                  ? "이 쪽에 표시할 항목이 없습니다."
                  : customerFilterApplied
                    ? status === ""
                      ? `${customerScope} 조율이 없습니다.`
                      : `${customerScope} ${statusLabel(status)} 상태 조율이 없습니다.`
                    : isDeputy
                      ? "배정된 조율 건이 없습니다."
                      : status === ""
                        ? "아직 만든 조율이 없습니다."
                        : `${statusLabel(status)} 상태의 조율이 없습니다.`
              }
              columns={[
                {
                  key: "customer",
                  header: "고객",
                  widthClass: "w-[120px]",
                  render: (row) => (
                    <span className="flex flex-col items-start gap-1">
                      <Link
                        href={`/coordinations/${row.coordinationId}`}
                        className="font-bold text-ink hover:text-primary hover:underline"
                      >
                        {row.customerName || "고객 미지정"}
                      </Link>
                      {row.directlyRecorded ? (
                        <Badge tone="gray" statusGroup={null}>
                          직접 기록
                        </Badge>
                      ) : null}
                    </span>
                  ),
                },
                {
                  key: "candidates",
                  header: "후보 매물",
                  render: (row) => (
                    <span className="flex min-w-36 flex-col">
                      <span className="font-semibold">{row.candidatePropertyCount}개</span>
                      <span className="text-caption text-ink-2">
                        {row.candidateProperties.map((item) => item.propertyName).join(", ")}
                      </span>
                    </span>
                  ),
                },
                {
                  key: "manager",
                  header: "담당자",
                  widthClass: "w-[100px]",
                  render: (row) => row.managerName,
                },
                {
                  key: "period",
                  header: "방문 가능 기간",
                  widthClass: "w-[220px]",
                  render: (row) =>
                    `${formatSeoulDate(row.periodStartDate)} ~ ${formatSeoulDate(row.periodEndDate)}`,
                },
                {
                  key: "status",
                  header: "상태",
                  widthClass: "w-[140px]",
                  render: (row) => {
                    const hash = isCoordinationStatus(row.status)
                      ? NEXT_ACTION_HASH[row.status]
                      : "";
                    return (
                      <button
                        type="button"
                        aria-label={`${row.customerName || "고객 미지정"} ${statusLabel(row.status)} 상세로 이동`}
                        onClick={() =>
                          router.push(`/coordinations/${row.coordinationId}${hash ?? ""}`)
                        }
                      >
                        <CoordinationStatusBadge status={row.status} />
                      </button>
                    );
                  },
                },
              ]}
            />
            {pageEmptyButHasTotal && page > 1 ? (
              <div>
                <Button variant="outlined" size="sm" onClick={() => setPage(1)}>
                  첫 쪽으로
                </Button>
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
