"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { TaskDialog } from "@/features/home/components/task-dialog";
import type { TaskReload } from "@/features/home/model/task-reload";
import { FormAlert } from "@/shared/components/feedback/form-frame";
import { findCalendarTask } from "../api/calendar.api";
import type { CalendarItem, TaskItem } from "../api/calendar.api";
import { calendarKeys } from "../hooks/calendar-queries";

/** 달력에서 고른 업무를 기존 업무 창으로 연다. 찾지 못하면 업무 목록으로 가는 길을 남긴다. */
export function CalendarTaskOpener({ item, onClose }: { item: CalendarItem; onClose: () => void }) {
  const query = useQuery({
    queryKey: [...calendarKeys.all, "task", item.id],
    queryFn: ({ signal }) => findCalendarTask(item.id, item.title ?? "", signal),
    staleTime: 0,
    gcTime: 0,
  });
  // 창이 열린 뒤에는 창이 업무를 쥔다. 뒤에서 다시 받아도 적던 내용이 바뀌지 않는다.
  const [opened, setOpened] = useState<TaskItem | null>(null);
  const [isGone, setIsGone] = useState(false);
  if (opened === null && query.data?.task && !query.isFetching) setOpened(query.data.task);

  async function reload(_taskId: number, knownVersion: number): Promise<TaskReload> {
    const { data, isSuccess } = await query.refetch();
    if (!isSuccess || (!data.task && !data.isComplete)) return { status: "failed" };
    if (!data.task) {
      setIsGone(true);
      return { status: "gone" };
    }
    if (data.task.version === knownVersion) return { status: "unchanged" };
    return { status: "updated", task: data.task };
  }

  if (opened !== null && !isGone) {
    return <TaskDialog isOpen task={opened} onClose={onClose} onReload={reload} />;
  }
  if (!isGone && query.isFetching) {
    return (
      <p role="status" className="text-caption text-ink-2">
        업무를 여는 중입니다.
      </p>
    );
  }
  return (
    <OpenerAlert onClose={onClose}>
      {isGone || query.data?.isComplete
        ? "이 업무가 삭제되었거나 더 이상 볼 수 없습니다."
        : "업무를 열지 못했습니다. 업무 목록에서 찾아 주세요."}
    </OpenerAlert>
  );
}

function OpenerAlert({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
  }, []);
  return (
    <div ref={ref}>
      <FormAlert>
        {children}{" "}
        <Link href="/tasks" className="underline clickable-link">
          업무 목록 보기
        </Link>{" "}
        <button type="button" className="underline clickable-link" onClick={onClose}>
          닫기
        </button>
      </FormAlert>
    </div>
  );
}
