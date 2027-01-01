"use client";

import { FormNotice } from "@/shared/components/feedback/form-frame";
import { DetailList } from "@/shared/components/feedback/page-parts";
import { Button } from "@/shared/components/ui/button";
import { formatCount, formatKrw } from "@/shared/lib/format";
import type { DealAmounts, ImportReconciliation } from "../api/wire";
import { useImportReconciliation } from "../hooks/migration-queries";
import { dealTypeLabel } from "../model/contract-import";

const AMOUNT_LABEL: ReadonlyArray<readonly [keyof DealAmounts, string]> = [
  ["salePrice", "매매가"],
  ["depositAmount", "보증금"],
  ["monthlyRentAmount", "월세"],
];

function AmountTable({
  caption,
  rows,
}: {
  caption: string;
  rows: Array<{
    dealType: string;
    sourceRows: number;
    savedRows: number;
    source: DealAmounts;
    saved: DealAmounts;
  }>;
}) {
  return (
    <div className="overflow-x-auto rounded-control border border-line">
      <table className="w-full min-w-[32rem] border-collapse text-left text-caption">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-surface">
          <tr>
            {["거래유형", "비교", "원본 파일", "저장 결과"].map((column) => (
              <th key={column} scope="col" className="px-3 py-2 font-semibold text-ink">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.flatMap((row) => [
            <tr key={row.dealType} className="border-t border-line">
              <th scope="row" className="px-3 py-2 text-left font-semibold text-ink">
                {dealTypeLabel(row.dealType)}
              </th>
              <td className="px-3 py-2 text-ink-2">건수</td>
              <td className="px-3 py-2 text-ink">{formatCount(row.sourceRows)}건</td>
              <td className="px-3 py-2 text-ink">{formatCount(row.savedRows)}건</td>
            </tr>,
            ...AMOUNT_LABEL.filter(([key]) => row.source[key] !== 0 || row.saved[key] !== 0).map(
              ([key, label]) => (
                <tr key={`${row.dealType}-${key}`} className="border-t border-line">
                  <td className="px-3 py-2" />
                  <td className="px-3 py-2 text-ink-2">{label} 합계</td>
                  <td className="px-3 py-2 text-ink">{formatKrw(row.source[key])}</td>
                  <td className="px-3 py-2 text-ink">{formatKrw(row.saved[key])}</td>
                </tr>
              ),
            ),
          ])}
        </tbody>
      </table>
    </div>
  );
}

function Comparison({ data }: { data: ImportReconciliation }) {
  const contracts = data.contracts ?? [];
  const offers = data.offers ?? [];
  const sum = (key: "endedContracts" | "sellerLinked" | "buyerLinked") =>
    contracts.reduce((total, item) => total + item[key], 0);
  return (
    <>
      {data.matched ? (
        <p role="status" className="text-caption font-semibold text-primary">
          원본 파일과 저장 결과가 같습니다. 저장한 자료는 {formatCount(data.savedRecords)}건입니다.
        </p>
      ) : (
        <FormNotice>
          {/* 서버는 성공한 줄과 저장된 자료를 비교한다. 실패한 줄 때문에 달라지지는 않는다. */}
          원본과 저장 결과가 다릅니다. 가져온 뒤 완전히 삭제한 자료가 있으면 다를 수 있습니다.
          {data.rows?.failed ? (
            <>
              {" "}
              저장하지 못한 줄은 따로 있습니다.{" "}
              <a href="#import-row-results" className="font-semibold text-primary hover:underline">
                실패한 줄 확인하기
              </a>
            </>
          ) : null}
        </FormNotice>
      )}
      {contracts.length > 0 ? (
        <>
          <AmountTable
            caption="계약 대조"
            rows={contracts.map((item) => ({ ...item, savedRows: item.savedContracts }))}
          />
          <DetailList
            items={[
              { label: "종료된 계약", value: `${formatCount(sum("endedContracts"))}건` },
              { label: "매도인·임대인 고객 연결", value: `${formatCount(sum("sellerLinked"))}건` },
              { label: "매수인·임차인 고객 연결", value: `${formatCount(sum("buyerLinked"))}건` },
            ]}
          />
        </>
      ) : null}
      {offers.length > 0 ? (
        <AmountTable
          caption="매물 거래 조건 대조"
          rows={offers.map((item) => ({ ...item, savedRows: item.savedOffers }))}
        />
      ) : null}
      {data.managers ? (
        <p className="text-caption text-ink-2">
          담당자가 적힌 {formatCount(data.managers.sourceRows)}줄 중{" "}
          {formatCount(data.managers.savedRows)}줄에 담당자를 저장했습니다.
        </p>
      ) : null}
      <p className="text-caption text-ink-2">
        가져온 때의 값을 비교합니다. 그 뒤에 고친 내용은 반영하지 않습니다.
      </p>
    </>
  );
}

/** 원본 파일과 저장 결과의 건수와 금액을 비교한다. 이 조회를 지원하는 서버에서만 보인다. */
export function ReconciliationPanel({ batchId }: { batchId: number }) {
  const query = useImportReconciliation(batchId);
  const outcome = query.data;
  if (outcome?.kind === "unsupported") return null;
  if (outcome?.kind === "ready" && !outcome.data.executed) return null;
  return (
    <section aria-labelledby="import-reconciliation-title" className="flex flex-col gap-3">
      <h3 id="import-reconciliation-title" className="text-body font-semibold text-ink">
        원본과 저장 결과 대조
      </h3>
      {query.isFetching || (outcome === undefined && !query.isError) ? (
        <p role="status" className="text-caption text-ink-2">
          원본 파일과 저장 결과를 비교하고 있습니다.
        </p>
      ) : outcome === undefined || query.isError ? null : outcome.kind === "file-deleted" ? (
        <FormNotice>원본 파일 보관 기간이 지나 저장 결과와 비교할 수 없습니다.</FormNotice>
      ) : (
        <Comparison data={outcome.data} />
      )}
      {query.isError && !query.isFetching ? (
        <div className="flex flex-wrap items-center gap-3">
          <FormNotice>
            원본과 저장 결과를 비교하지 못했습니다. 두 결과가 같은지 아직 알 수 없습니다.
          </FormNotice>
          <Button size="sm" variant="outlined" onClick={() => void query.refetch()}>
            다시 비교
          </Button>
        </div>
      ) : null}
    </section>
  );
}
