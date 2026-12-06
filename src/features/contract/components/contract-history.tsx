"use client";

import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { ReactNode } from "react";
import type { ContractStatusHistoryResponse } from "@/lib/api/contracts/contract.schema";
import type { ContractRevisionListResponse } from "@/lib/api/contracts/contract.schema";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { formatKrw, formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { listRevisions, listStatusHistory } from "../api/contract.api";
import { contractKeys } from "../hooks/contract-queries";
import {
  DEAL_TYPE_LABEL,
  REVISION_TYPE_LABEL,
  TRACK_LABEL,
  labelOf,
  statusLabelFor,
} from "../model/labels";

type Revision = ContractRevisionListResponse["items"][number];
type Snapshot = Revision["currentSnapshot"];
type HistoryItem = ContractStatusHistoryResponse["items"][number];

const PREVIEW_COUNT = 2;
/**
 * 계약 상세 '변경 이력' 카드 안에 놓인다. 카드 제목과 상태/버전 전환이 위에 있으므로 구역 제목은 화면에서 숨기고
 * 보조기기에는 남긴다. 줄 사이 선에서 내용까지 36px(카드 간격 20 + 줄 여백 16)을 둔다.
 */
const HISTORY_SECTION_CLASS = "flex flex-col gap-5";
const HISTORY_ROW_CLASS = "flex flex-col gap-1.5 py-9";
const HISTORY_PAGE_SIZE = 25;

type HistoryPage<T> = { items: T[]; totalElements: number; size: number };

function ContractHistoryList<T>({
  queryKeyForPage,
  fetchPage,
  loadingLabel,
  empty,
  as: List,
  renderRow,
}: {
  queryKeyForPage: (page: number, size: number) => readonly unknown[];
  fetchPage: (page: number, size: number) => Promise<HistoryPage<T>>;
  loadingLabel: string;
  empty: ReactNode;
  as: "ol" | "ul";
  renderRow: (item: T) => ReactNode;
}) {
  const rowsId = useId();
  const [page, setPage] = useState(0);
  const [isShowingAll, setIsShowingAll] = useState(false);
  const first = useQuery({
    queryKey: queryKeyForPage(0, HISTORY_PAGE_SIZE),
    queryFn: () => fetchPage(0, HISTORY_PAGE_SIZE),
  });
  const size = first.data?.size ?? HISTORY_PAGE_SIZE;
  const total = first.data?.totalElements ?? 0;
  const lastPage = Math.max(0, Math.ceil(total / size) - 1);
  const activePage = isShowingAll ? page : lastPage;
  const active = useQuery({
    queryKey: queryKeyForPage(activePage, size),
    queryFn: () => fetchPage(activePage, size),
    enabled: activePage > 0,
  });
  // The API orders these histories oldest first. The newest two may span two pages.
  const needsPrevious = !isShowingAll && lastPage > 0 && total % size === 1;
  const previous = useQuery({
    queryKey: queryKeyForPage(lastPage - 1, size),
    queryFn: () => fetchPage(lastPage - 1, size),
    enabled: needsPrevious && lastPage > 1,
  });

  function renderList(items: T[], totalElements: number) {
    if (items.length === 0) return empty;
    const rows = isShowingAll ? items : items.slice(-PREVIEW_COUNT).reverse();
    const pageCount = Math.max(1, Math.ceil(totalElements / size));
    return (
      <>
        <List id={rowsId} className="flex flex-col divide-y divide-line border-y border-line">
          {rows.map(renderRow)}
        </List>
        {totalElements > PREVIEW_COUNT ? (
          <div className="flex flex-wrap items-center gap-2 pt-4">
            <button
              type="button"
              className="inline-flex min-h-8 items-center text-caption font-semibold text-primary clickable-link"
              aria-controls={rowsId}
              aria-expanded={isShowingAll}
              onClick={() => setIsShowingAll(!isShowingAll)}
            >
              {isShowingAll ? "최근 이력만 보기" : "이력 전체 보기"}
            </button>
            {isShowingAll && pageCount > 1 ? (
              <div className="flex items-center gap-2 text-caption text-ink-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                >
                  이전
                </Button>
                <span>
                  {page + 1} / {pageCount}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={page + 1 >= pageCount}
                  onClick={() => setPage(page + 1)}
                >
                  다음
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  return (
    <QueryGate query={activePage === 0 ? first : active} loadingLabel={loadingLabel}>
      {(data) =>
        needsPrevious ? (
          <QueryGate query={lastPage === 1 ? first : previous} loadingLabel={loadingLabel}>
            {(leading) =>
              renderList([...leading.items.slice(-1), ...data.items], data.totalElements)
            }
          </QueryGate>
        ) : (
          renderList(data.items, data.totalElements)
        )
      }
    </QueryGate>
  );
}

function moneyText(value: number | null): string {
  return value === null ? "없음" : formatKrw(value);
}

function dateText(value: string | null): string {
  return value === null ? "없음" : formatSeoulDate(value);
}

function partiesText(parties: Snapshot["sellerLandlordParties"]): string {
  return parties.length === 0 ? "없음" : parties.map((party) => party.name).join(", ");
}

const FIELDS: Array<[string, (snapshot: Snapshot) => string]> = [
  ["체결일", (s) => dateText(s.signedDate)],
  ["거래유형", (s) => labelOf(DEAL_TYPE_LABEL, s.dealType)],
  ["매매가", (s) => moneyText(s.salePrice)],
  ["보증금", (s) => moneyText(s.depositAmount)],
  ["월세", (s) => moneyText(s.monthlyRentAmount)],
  ["잔금 예정일", (s) => dateText(s.balanceDueDate)],
  ["잔금 예정일 미정 사유", (s) => s.balanceDueDatePendingReason ?? "없음"],
  ["임대 시작일", (s) => dateText(s.leaseStartDate)],
  ["임대 만기일", (s) => dateText(s.leaseEndDate)],
  ["매도·임대인", (s) => partiesText(s.sellerLandlordParties)],
  ["매수·임차인", (s) => partiesText(s.buyerTenantParties)],
];

export function describeRevisionChanges(revision: Revision): string[] {
  const current = revision.currentSnapshot;
  const previous = revision.previousSnapshot;
  const lines: string[] = [];
  for (const [label, read] of FIELDS) {
    const now = read(current);
    if (previous === null) {
      if (now !== "없음") lines.push(`${label}: ${now}`);
      continue;
    }
    const before = read(previous);
    if (before !== now) lines.push(`${label}: ${before} → ${now}`);
  }
  return lines;
}

export function revisionNumberMap(items: Revision[]): Map<number, number> {
  return new Map(items.map((item) => [item.revisionId, item.revisionNo]));
}

export function RevisionSection({ contractId }: { contractId: number }) {
  return (
    <section aria-labelledby="revision-title" className={HISTORY_SECTION_CLASS}>
      <h2 id="revision-title" className="sr-only">
        버전 이력
      </h2>
      <ContractHistoryList
        key={contractId}
        as="ol"
        queryKeyForPage={(page, size) =>
          page === 0
            ? contractKeys.revisions(contractId)
            : [...contractKeys.revisions(contractId), page, size]
        }
        fetchPage={(page, size) =>
          page === 0 ? listRevisions(contractId) : listRevisions(contractId, page, size)
        }
        loadingLabel="버전 이력을 불러오는 중입니다."
        empty={
          <EmptyState
            title="아직 체결 버전이 없습니다."
            description="초안에는 버전 이력이 없습니다."
          />
        }
        renderRow={(revision) => (
          <li key={revision.revisionId} className={HISTORY_ROW_CLASS}>
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge
                tone={revision.revisionType === "SIGNED" ? "green" : "amber"}
                statusGroup={revision.revisionType === "SIGNED" ? "success" : "warning"}
              >
                {labelOf(REVISION_TYPE_LABEL, revision.revisionType)}
              </Badge>
              <span className="text-body font-semibold text-ink">버전 {revision.revisionNo}</span>
            </div>
            <span className="text-caption text-ink-2">
              효력 {formatSeoulDateTime(revision.effectiveAt)} · 기록{" "}
              {formatSeoulDateTime(revision.recordedAt)}
            </span>
            {revision.reason ? (
              <p className="text-caption text-ink-2">정정 사유: {revision.reason}</p>
            ) : null}
            <ul className="list-disc pl-5 text-caption text-ink">
              {describeRevisionChanges(revision).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </li>
        )}
      />
    </section>
  );
}

function historyChange(item: HistoryItem): string {
  const from = item.fromStatus ? statusLabelFor(item.track, item.fromStatus) : "처음";
  return `${from} → ${statusLabelFor(item.track, item.toStatus)}`;
}

export function StatusHistorySection({ contractId }: { contractId: number }) {
  return (
    <section aria-labelledby="history-title" className={HISTORY_SECTION_CLASS}>
      <h2 id="history-title" className="sr-only">
        상태 변경 이력
      </h2>
      <ContractHistoryList
        key={contractId}
        as="ul"
        queryKeyForPage={(page, size) => contractKeys.history(contractId, page, size)}
        fetchPage={(page, size) => listStatusHistory(contractId, page, size)}
        loadingLabel="상태 이력을 불러오는 중입니다."
        empty={<EmptyState title="상태 변경 이력이 없습니다." />}
        renderRow={(item) => (
          <li key={item.historyId} className={HISTORY_ROW_CLASS}>
            <span className="flex flex-wrap items-center gap-2.5">
              <Badge tone="gray" statusGroup="neutral">
                {labelOf(TRACK_LABEL, item.track)}
              </Badge>
              <span className="text-body font-semibold text-ink">{historyChange(item)}</span>
              {item.supersedesHistoryId ? (
                <Badge tone="amber" statusGroup="warning">
                  이전 기록 정정
                </Badge>
              ) : null}
            </span>
            <span className="text-caption text-ink-2">
              효력 {formatSeoulDateTime(item.effectiveAt)} · 기록{" "}
              {formatSeoulDateTime(item.createdAt)} · {item.changedByMemberName ?? "시스템 자동"}
            </span>
            {item.reason ? (
              <span className="text-caption text-ink-2">사유: {item.reason}</span>
            ) : null}
          </li>
        )}
      />
    </section>
  );
}
