"use client";

import Link from "next/link";
import { QueryGate } from "@/shared/components/feedback/query-gate";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { OpsScreen } from "../components/common/ops-screen";
import { OpsTable, useOpsPaging } from "../components/common/ops-table";
import { useRequesterNoticeQueue } from "./privacy-api";
import { REQUESTER_NOTICE_ACTION_LABELS, REQUESTER_NOTICE_CHANNEL_LABELS } from "./privacy-model";

function RequesterNoticeQueue() {
  const paging = useOpsPaging();
  const query = useRequesterNoticeQueue({ page: paging.page, size: paging.size });

  return (
    <QueryGate query={query} loadingLabel="요청자 안내 대기를 불러오는 중입니다.">
      {() => (
        <OpsTable
          caption="요청자 안내 대기 목록"
          query={query}
          paging={paging}
          getRowId={(row) => `${row.requestId}-${row.action}`}
          emptyMessage="안내 수행을 확인할 요청이 없습니다."
          columns={[
            {
              key: "requestId",
              header: "요청 번호",
              render: (row) => (
                <Link
                  href={`/ops/privacy-requests/${row.requestId}`}
                  className="font-semibold text-primary underline clickable-link"
                  aria-label={`개인정보 요청 ${row.requestId} 상세`}
                >
                  {row.requestId}
                </Link>
              ),
            },
            {
              key: "action",
              header: "안내 업무",
              render: (row) => REQUESTER_NOTICE_ACTION_LABELS[row.action],
            },
            {
              key: "scheduledAt",
              header: "안내 예정 시각",
              render: (row) => formatSeoulDateTime(row.scheduledAt),
            },
            {
              key: "resultDueAt",
              header: "결과 제공 기한",
              render: (row) => (row.resultDueAt ? formatSeoulDateTime(row.resultDueAt) : "—"),
            },
            {
              key: "verifiedChannel",
              header: "확인된 연락 방법",
              render: (row) => REQUESTER_NOTICE_CHANNEL_LABELS[row.verifiedChannel],
            },
          ]}
        />
      )}
    </QueryGate>
  );
}

export function RequesterNoticeQueueScreen() {
  return (
    <OpsScreen
      title="요청자 안내 대기"
      description="요청 상세에서 예정된 안내를 확인하고 실제로 안내한 뒤 이력을 기록합니다."
      roles={["PRIVACY"]}
      actions={
        <Link
          href="/ops/privacy-requests"
          className="text-body font-semibold text-primary underline clickable-link"
        >
          개인정보 요청 목록
        </Link>
      }
    >
      <RequesterNoticeQueue />
    </OpsScreen>
  );
}
