"use client";

import { Card } from "@/shared/components/ui/card";
import { TableScroll } from "@/shared/components/ui/table-scroll";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useSubprocessingEvents } from "../hooks/subprocessing-queries";
import { EVENT_TYPE_LABEL, SUBPROCESSING_COPY as COPY } from "../model/copy";
import { REQUIREMENT } from "../model/consent-model";

const HEADERS = ["일시", "항목", "구분", "처리자", "기준 버전"] as const;

/** 대표에게만 보이는 동의·철회 이력. 서버가 최근 순으로 준 순서를 그대로 쓴다. */
export function SubprocessingHistory() {
  const query = useSubprocessingEvents(true);
  return (
    <Card title={COPY.historyCard}>
      {query.isPending ? (
        <p role="status" className="text-caption text-ink-2">
          이력을 불러오는 중입니다.
        </p>
      ) : query.isError ? (
        <p role="alert" className="text-caption text-danger">
          {COPY.historyError}
        </p>
      ) : query.data.items.length === 0 ? (
        <p className="text-caption text-ink-2">{COPY.historyEmpty}</p>
      ) : (
        <TableScroll label={COPY.historyCard}>
          <table className="w-full min-w-[640px] border-collapse text-left text-caption">
            <caption className="sr-only">{COPY.historyCard}</caption>
            <thead>
              <tr className="border-b border-line text-ink-2">
                {HEADERS.map((header) => (
                  <th key={header} scope="col" className="px-3 py-2 font-semibold">
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {query.data.items.map((event) => (
                <tr key={event.id} className="border-b border-line text-ink">
                  <td className="px-3 py-2 whitespace-nowrap">
                    {formatSeoulDateTime(event.recordedAt)}
                  </td>
                  <td className="px-3 py-2">
                    {event.requirementType === REQUIREMENT.required ? "필수" : "선택"}
                  </td>
                  <td className="px-3 py-2 font-semibold">
                    {EVENT_TYPE_LABEL[event.eventType] ?? "기록"}
                  </td>
                  <td className="px-3 py-2">{event.recordedByName ?? "-"}</td>
                  <td className="px-3 py-2">
                    안내 {event.noticeVersion} · 수탁사 목록 {event.providerListVersion} · 문구{" "}
                    {event.copyVersion}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </Card>
  );
}
