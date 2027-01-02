"use client";

import { Badge } from "@/shared/components/ui/badge";
import type { ImportBatchItem } from "../api/wire";
import { BATCH_STATUS } from "../model/labels";

/** 가져오기 이력과 여러 파일 묶음이 함께 쓰는 파일 상태. 처리 전 건수는 새 서버가 알려 줄 때만 보인다. */
export function BatchStatusBadge({ item }: { item: ImportBatchItem }) {
  const label = BATCH_STATUS[item.status];
  const complete = item.status === "COMPLETED";
  const failed = item.failedCount ?? 0;
  const review =
    complete && (failed > 0 || item.succeededCount === null || item.succeededCount === undefined);
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge
        tone={review ? "amber" : (label?.tone ?? "gray")}
        statusGroup={review ? "warning" : (label?.group ?? "neutral")}
      >
        {review
          ? failed > 0
            ? "일부 실패"
            : "결과 확인 필요"
          : (label?.label ?? "상태 확인 필요")}
      </Badge>
      {(complete || item.status === "FAILED" || item.status === "EXECUTING") && (
        <span className="text-caption text-ink-2">
          {item.succeededCount === null || item.succeededCount === undefined
            ? "상세에서 확인"
            : `성공 ${item.succeededCount}건`}
          {item.failedCount !== null &&
            item.failedCount !== undefined &&
            ` · 실패 ${item.failedCount}건`}
          {item.skippedDuplicateCount !== null &&
            item.skippedDuplicateCount !== undefined &&
            ` · 중복 제외 ${item.skippedDuplicateCount}건`}
          {(item.unprocessedCount ?? 0) > 0 && ` · 남음 ${item.unprocessedCount}건`}
        </span>
      )}
    </div>
  );
}
