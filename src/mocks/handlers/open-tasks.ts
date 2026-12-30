import { http, HttpResponse } from "msw";
import { errorResponse, mockErrors } from "../error-responses";
import { withIdempotency } from "../idempotency";
import {
  buildMockTask,
  currentMockOpenTask,
  getMockWorkState,
  mockMemberName,
  parseIfMatch,
  recordMockAssignment,
  setMockWorkState,
} from "./work";
import type { MockOpenTask, MockTask } from "./work";

const NOW = "2026-11-10T09:00:00+09:00";

const invalidTransition = () =>
  errorResponse(409, "INVALID_TRANSITION", "현재 상태에서 할 수 없는 작업입니다.");

/** 담당자와 올림 상태를 함께 바꾸고 version을 올린다. */
function save(task: MockTask, assignee: number, open: MockOpenTask | null, state: string) {
  const work = getMockWorkState();
  const openTasks = { ...work.openTasks };
  if (open) openTasks[task.taskId] = open;
  else delete openTasks[task.taskId];
  setMockWorkState({
    openTasks,
    tasks: work.tasks.map((item) =>
      item.taskId === task.taskId
        ? {
            ...item,
            assigneeMembershipId: assignee,
            assigneeName: mockMemberName(assignee, "담당자"),
            version: item.version + 1,
          }
        : item,
    ),
  });
  return HttpResponse.json({
    taskId: task.taskId,
    state,
    assigneeMembershipId: assignee,
    version: task.version + 1,
  });
}

/** 백엔드처럼 권한, 업무, 자동 업무, 끝난 업무 순서로 막는다. version은 부르는 쪽이 본다. */
function usableTask(taskId: string | readonly string[] | undefined): MockTask | Response {
  const work = getMockWorkState();
  if (work.callerRole === "DEPUTY") return mockErrors.forbidden();
  const task = work.tasks.find((item) => String(item.taskId) === taskId);
  if (!task) return mockErrors.notFound();
  if (task.sourceType !== "MANUAL") {
    return errorResponse(403, "AUTO_TASK_IMMUTABLE", "자동 생성 업무는 고칠 수 없습니다.");
  }
  return task.status === "TODO" ? task : invalidTransition();
}

function canManage(task: MockTask): boolean {
  const { callerRole, callerMembershipId } = getMockWorkState();
  return callerRole === "OWNER" || callerMembershipId === task.assigneeMembershipId;
}

export const openTaskHandlers = [
  http.get("/api/tasks/open", ({ request }) => {
    const { tasks, callerRole } = getMockWorkState();
    if (callerRole === "DEPUTY") return mockErrors.forbidden();
    const url = new URL(request.url);
    const size = Number(url.searchParams.get("size") ?? 25);
    const cursor = url.searchParams.get("cursor");
    const rows = [...tasks]
      .sort((a, b) => b.taskId - a.taskId)
      .flatMap((task) => {
        const open = currentMockOpenTask(task);
        if (!open || open.claimedBy !== null || task.status !== "TODO") return [];
        return [
          {
            taskId: task.taskId,
            title: task.title,
            dueDate: task.dueDate,
            dueTime: task.dueTime ?? null,
            relatedCustomerId: task.relatedCustomerId ?? null,
            relatedCustomerName: task.relatedCustomerName ?? null,
            relatedPropertyId: task.relatedPropertyId ?? null,
            relatedPropertyName: task.relatedPropertyName ?? null,
            openedByMembershipId: open.openedBy,
            openedByName: mockMemberName(open.openedBy, "이전 구성원"),
            openedAt: open.openedAt,
            version: task.version,
          },
        ];
      })
      .filter((item) => cursor === null || item.taskId < Number(cursor));
    const items = rows.slice(0, size);
    const hasNext = rows.length > size;
    return HttpResponse.json({
      items,
      nextCursor: hasNext ? String(items.at(-1)?.taskId) : null,
      hasNext,
    });
  }),

  http.post("/api/tasks/open", ({ request }) =>
    withIdempotency(request, "tasks-open", async () => {
      const work = getMockWorkState();
      if (work.callerRole === "DEPUTY") return mockErrors.forbidden();
      const body = (await request.clone().json()) as Partial<MockTask>;
      if ("assigneeMembershipId" in body) {
        return mockErrors.validation([
          { field: "assigneeMembershipId", message: "허용되지 않은 필드입니다." },
        ]);
      }
      if (!body.title?.trim()) {
        return mockErrors.validation([{ field: "title", message: "제목은 필수입니다." }]);
      }
      const me = work.callerMembershipId;
      const created = buildMockTask({
        taskId: work.nextId,
        title: body.title,
        assigneeMembershipId: me,
        assigneeName: mockMemberName(me, "담당자"),
        ...(body.dueDate ? { dueDate: body.dueDate } : {}),
        dueTime: body.dueTime ?? null,
        memo: body.memo ?? null,
      });
      setMockWorkState({
        nextId: work.nextId + 1,
        tasks: [...work.tasks, created],
        openTasks: {
          ...work.openTasks,
          [created.taskId]: { openedBy: me, claimedBy: null, openedAt: NOW },
        },
      });
      return HttpResponse.json(
        { taskId: created.taskId, state: "OPEN", assigneeMembershipId: me, version: 1 },
        { status: 201 },
      );
    }),
  ),

  http.post("/api/tasks/:taskId/open", ({ request, params }) => {
    const version = parseIfMatch(request.headers.get("If-Match"));
    if (typeof version !== "number") return version;
    const task = usableTask(params.taskId);
    if (task instanceof Response) return task;
    if (task.version !== version) return mockErrors.versionConflict(task.version);
    if (!canManage(task)) return mockErrors.forbidden();
    const isShared = (getMockWorkState().taskShares[task.taskId] ?? []).length > 0;
    if (isShared || currentMockOpenTask(task)?.claimedBy === null) return invalidTransition();
    const openedBy = task.assigneeMembershipId;
    return save(task, openedBy, { openedBy, claimedBy: null, openedAt: NOW }, "OPEN");
  }),

  http.delete("/api/tasks/:taskId/open", ({ request, params }) => {
    const version = parseIfMatch(request.headers.get("If-Match"));
    if (typeof version !== "number") return version;
    const task = usableTask(params.taskId);
    if (task instanceof Response) return task;
    if (task.version !== version) return mockErrors.versionConflict(task.version);
    if (!canManage(task)) return mockErrors.forbidden();
    if (currentMockOpenTask(task)?.claimedBy !== null) return invalidTransition();
    return save(task, task.assigneeMembershipId, null, "CLOSED");
  }),

  http.post("/api/tasks/:taskId/take", ({ request, params }) => {
    const version = parseIfMatch(request.headers.get("If-Match"));
    if (typeof version !== "number") return version;
    if (getMockWorkState().callerRole === "DEPUTY") return mockErrors.forbidden();
    return withIdempotency(request, `take-${String(params.taskId)}-${version}`, () => {
      const task = usableTask(params.taskId);
      if (task instanceof Response) return task;
      const open = getMockWorkState().openTasks[task.taskId];
      // 백엔드는 이미 맡은 사람이 있는지를 version보다 먼저 본다.
      if (open && open.claimedBy !== null) {
        return errorResponse(409, "TASK_ALREADY_CLAIMED", "다른 구성원이 먼저 맡은 업무입니다.");
      }
      if (!open || !currentMockOpenTask(task)) return invalidTransition();
      if (task.version !== version) return mockErrors.versionConflict(task.version);
      const me = getMockWorkState().callerMembershipId;
      recordMockAssignment(task.taskId, {
        action: "CLAIM",
        actorId: me,
        fromId: task.assigneeMembershipId,
        toId: me,
      });
      return save(task, me, { ...open, claimedBy: me }, "CLAIMED");
    });
  }),

  http.post("/api/tasks/:taskId/put-back", ({ request, params }) => {
    const version = parseIfMatch(request.headers.get("If-Match"));
    if (typeof version !== "number") return version;
    const task = usableTask(params.taskId);
    if (task instanceof Response) return task;
    const open = currentMockOpenTask(task);
    if (!open || open.claimedBy === null) return invalidTransition();
    if (task.version !== version) return mockErrors.versionConflict(task.version);
    if (!canManage(task)) return mockErrors.forbidden();
    recordMockAssignment(task.taskId, {
      action: "RECALL",
      actorId: getMockWorkState().callerMembershipId,
      fromId: task.assigneeMembershipId,
      toId: open.openedBy,
    });
    return save(task, open.openedBy, { ...open, claimedBy: null, openedAt: NOW }, "OPEN");
  }),
];
