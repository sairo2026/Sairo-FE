"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { WorkHistoryResponseSchema } from "@/lib/api/contracts/work-transfer.schema";
import type { WorkHistoryResponse } from "@/lib/api/contracts/work-transfer.schema";
import { ApiError, apiFetch, withQuery } from "@/shared/api/client";
import { describeWait } from "@/shared/components/feedback/wait-button";
import { Button } from "@/shared/components/ui/button";
import { formatSeoulDateTime } from "@/shared/lib/format";
import { useOfficeAccess } from "@/shared/session/office-access-context";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { useWorkFeature } from "@/shared/session/work-features";

type Target = { targetType: "CUSTOMER" | "PROPERTY" | "TASK"; targetId: number };
type Entry = WorkHistoryResponse["items"][number];

const ACTION_LABEL: Record<string, string> = {
  ASSIGN: "담당 지정",
  HANDOVER: "업무 인계",
  RECALL: "담당 되돌림",
  CLAIM: "직접 맡음",
  SHARE: "공동 담당 추가",
  UNSHARE: "공동 담당 해제",
};

function nameOf(name: string | null): string {
  return name ? `${name}님` : "이전 구성원";
}

function changeText(entry: Entry): string {
  const to = nameOf(entry.toName);
  if (entry.action === "SHARE" || entry.action === "UNSHARE") return to;
  return entry.fromMembershipId === null ? to : `${nameOf(entry.fromName)} → ${to}`;
}

function describeFailure(error: unknown): string {
  if (error instanceof ApiError && error.status === 403) {
    return "담당 변경 이력을 볼 권한이 없습니다.";
  }
  if (error instanceof ApiError && error.status === 429) {
    const seconds = error.retryAfterSeconds ?? 0;
    return `요청이 많아 이력을 불러오지 못했습니다. ${seconds > 0 ? describeWait(seconds) : "잠시"} 뒤에 다시 시도해 주세요.`;
  }
  return "담당 변경 이력을 불러오지 못했습니다.";
}

/** 담당자와 공동 담당자가 언제 누구에게서 누구로 바뀌었는지. 이력을 제공하는 서버에서 대표와 직원에게만 보인다. */
export function WorkHistory(props: Target) {
  const { role, context } = useOfficeAccess();
  const { status } = useWorkFeature("handoverPreview");
  const allowed = role === "OWNER" || role === "AGENT";
  if (!allowed || context.officeId === null || status !== "on") return null;
  return <HistoryPanel key={`${props.targetType}:${props.targetId}`} {...props} />;
}

function HistoryPanel(target: Target) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <section
      aria-label="담당 변경 이력"
      className="flex min-w-0 flex-col items-start gap-3 rounded-control border border-line p-4"
    >
      <Button
        variant="outlined"
        size="sm"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen(!open)}
      >
        {open ? "담당 변경 이력 접기" : "담당 변경 이력 보기"}
      </Button>
      {open ? (
        <div id={panelId} className="flex w-full min-w-0 flex-col items-start gap-3">
          <HistoryList {...target} />
        </div>
      ) : null}
    </section>
  );
}

function HistoryList({ targetType, targetId }: Target) {
  const { context } = useOfficeAccess();
  const [epoch] = useState(() => readTabPrincipalEpoch("member"));
  const query = useInfiniteQuery({
    queryKey: ["work-history", epoch, context.officeId, targetType, targetId],
    queryFn: ({ pageParam, signal }) =>
      apiFetch(
        withQuery("/api/work/history", { targetType, targetId, cursor: pageParam, size: 25 }),
        {
          schema: WorkHistoryResponseSchema,
          signal,
        },
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasNext ? (last.nextCursor ?? undefined) : undefined),
    // 접었다 펴면 그사이 바뀐 담당까지 새로 받는다.
    gcTime: 0,
    staleTime: 0,
  });
  if (query.isPending) {
    return (
      <p role="status" className="text-caption text-ink-2">
        담당 변경 이력을 불러오고 있습니다.
      </p>
    );
  }
  const entries = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      {entries.length > 0 ? (
        <ol
          aria-label="담당 변경 이력"
          className="flex w-full min-w-0 flex-col divide-y divide-line"
        >
          {entries.map((entry) => (
            <li key={entry.id} className="flex min-w-0 flex-col gap-1 py-3 text-caption text-ink-2">
              <p className="min-w-0 break-words text-body text-ink">
                <span className="font-semibold">{ACTION_LABEL[entry.action] ?? "담당 변경"}</span>{" "}
                {changeText(entry)}
              </p>
              <p className="min-w-0 break-words">
                {formatSeoulDateTime(entry.at)} · {nameOf(entry.actorName)}이 처리
              </p>
            </li>
          ))}
        </ol>
      ) : query.isError ? null : (
        <p role="status" className="text-caption text-ink-2">
          남아 있는 담당 변경 이력이 없습니다.
        </p>
      )}
      {query.isError ? (
        <p role="alert" className="text-caption text-status-danger-text">
          {describeFailure(query.error)}{" "}
          <button
            type="button"
            className="underline clickable-link"
            onClick={() =>
              void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())
            }
          >
            다시 불러오기
          </button>
        </p>
      ) : query.hasNextPage ? (
        <Button
          variant="ghost"
          size="sm"
          isLoading={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          이전 이력 더 보기
        </Button>
      ) : null}
    </>
  );
}
