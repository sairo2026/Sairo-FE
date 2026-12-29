"use client";

import { useListReturnState } from "@/shared/hooks/use-list-return-state";
import { TASK_LIST_DEFAULTS, TaskListScreen } from "./task-list-screen";

const PRIVATE_KEYS = ["q", "trail"] as const;

/** 업무 목록의 조건과 쪽을 방문 기록에 남겨 뒤로 가기에서 되살린다. 제목 검색어는 주소에 남기지 않는다. */
export function TaskListRoute() {
  const { key, restored, save } = useListReturnState({
    path: "/tasks",
    defaults: TASK_LIST_DEFAULTS,
    privateKeys: PRIVATE_KEYS,
  });
  return <TaskListScreen key={key} restored={restored} onStateChange={save} />;
}
