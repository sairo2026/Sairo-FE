import { http, HttpResponse } from "msw";
import { isPageSize } from "@/lib/api/contracts/pagination";
import { errorResponse, mockErrors } from "../error-responses";
import { withIdempotency } from "../idempotency";
import { getMockCustomerState } from "./customer";
import { getMockOfficeState } from "./office";
import { getMockPropertyState } from "./property";
import {
  buildMockTask,
  getMockWorkState,
  mockMemberName,
  paged,
  parseIfMatch,
  recordMockAssignment,
  setMockWorkState,
} from "./work";
import type { MockTask } from "./work";

/** 고객별 공동 담당자 번호. */
const INITIAL_CUSTOMER_SHARES: Record<number, number[]> = { 302: [2] };
let customerShares = INITIAL_CUSTOMER_SHARES;

export function setMockCustomerShares(next: Record<number, number[]>): void {
  customerShares = next;
}

export function resetMockCustomerShares(): void {
  customerShares = INITIAL_CUSTOMER_SHARES;
}

const invalidTransition = () =>
  errorResponse(409, "INVALID_TRANSITION", "현재 상태에서 할 수 없는 작업입니다.");

function approvedMember(membershipId: number) {
  return getMockOfficeState().members.find(
    (item) => item.membershipId === membershipId && item.status === "APPROVED",
  );
}

/** 바뀐 담당자를 저장하고 version을 올린 뒤 서버와 같은 결과 한 줄을 만든다. */
function reassign(task: MockTask, toId: number, action: "CLAIM" | "RECALL") {
  const state = getMockWorkState();
  const next: MockTask = {
    ...task,
    assigneeMembershipId: toId,
    assigneeName: mockMemberName(toId, "담당자"),
    version: task.version + 1,
  };
  setMockWorkState({ tasks: state.tasks.map((item) => (item === task ? next : item)) });
  recordMockAssignment(task.taskId, {
    action,
    actorId: state.callerMembershipId,
    fromId: task.assigneeMembershipId,
    toId,
  });
  return {
    targetType: "TASK",
    targetId: task.taskId,
    previousMembershipId: task.assigneeMembershipId,
    assigneeMembershipId: toId,
    version: next.version,
    changed: true,
  };
}

/** 백엔드 lockUsable과 같은 순서로 막는다. 없음, 자동 업무, 끝난 업무, version이다. */
function usableTask(taskId: number, version: number): MockTask | Response {
  const task = getMockWorkState().tasks.find((item) => item.taskId === taskId);
  if (!task) return mockErrors.notFound();
  if (task.sourceType !== "MANUAL") {
    return errorResponse(403, "AUTO_TASK_IMMUTABLE", "자동 생성 업무는 고칠 수 없습니다.");
  }
  if (task.status !== "TODO") return invalidTransition();
  if (task.version !== version) return mockErrors.versionConflict(task.version);
  return task;
}

/** 담당자가 그 뒤에 다른 길로 바뀌었으면 서버는 배정 이력을 쓰지 않는다. */
function currentAssignment(task: MockTask) {
  const last = getMockWorkState().taskAssignments[task.taskId];
  return last && last.toId === task.assigneeMembershipId ? last : undefined;
}

function recall(ref: { targetId: number; version: number }) {
  const state = getMockWorkState();
  const task = usableTask(ref.targetId, ref.version);
  if (task instanceof Response) return task;
  const last = currentAssignment(task);
  if (!last || last.action === "RECALL") return invalidTransition();
  if (state.callerRole !== "OWNER" && last.actorId !== state.callerMembershipId) {
    return mockErrors.forbidden();
  }
  const canReturn =
    last.fromId !== null &&
    (last.action === "CLAIM" || last.fromId !== task.assigneeMembershipId) &&
    approvedMember(last.fromId) !== undefined;
  if (canReturn && last.fromId !== null) return reassign(task, last.fromId, "RECALL");
  if (state.callerMembershipId === task.assigneeMembershipId) return invalidTransition();
  return reassign(task, state.callerMembershipId, "RECALL");
}

export const workSharingHandlers = [
  http.post("/api/tasks/shared", ({ request }) =>
    withIdempotency(request, "tasks-shared", async () => {
      const state = getMockWorkState();
      if (state.callerRole === "DEPUTY") return mockErrors.forbidden();
      const body = (await request.clone().json()) as Partial<MockTask> & {
        participantMembershipIds?: number[];
      };
      const ids = [...new Set(body.participantMembershipIds ?? [])];
      if (ids.length < 1 || ids.length > 20) {
        return mockErrors.validation([
          { field: "participantMembershipIds", message: "참여자는 1명 이상 20명 이하입니다." },
        ]);
      }
      if (!body.title?.trim()) {
        return mockErrors.validation([{ field: "title", message: "제목은 필수입니다." }]);
      }
      const members = ids.map((id) =>
        getMockOfficeState().members.find((item) => item.membershipId === id),
      );
      if (members.some((item) => item === undefined)) return mockErrors.notFound();
      if (members.some((item) => item?.status !== "APPROVED" || item.role === "DEPUTY")) {
        return mockErrors.validation([
          {
            field: "membershipIds",
            code: "NOT_ALLOWED",
            message: "승인된 대표와 소속공인중개사만 참여할 수 있습니다.",
          },
        ]);
      }
      const me = state.callerMembershipId;
      const participants = [...new Set([...ids, me])].sort((a, b) => a - b);
      const created = buildMockTask({
        taskId: state.nextId,
        title: body.title,
        assigneeMembershipId: me,
        assigneeName: mockMemberName(me, "담당자"),
        ...(body.dueDate ? { dueDate: body.dueDate } : {}),
        dueTime: body.dueTime ?? null,
        memo: body.memo ?? null,
      });
      setMockWorkState({
        nextId: state.nextId + 1,
        tasks: [...state.tasks, created],
        taskShares: { ...state.taskShares, [created.taskId]: participants },
      });
      return HttpResponse.json(
        { task: { ...created, sourceId: null }, participantMembershipIds: participants },
        { status: 201 },
      );
    }),
  ),

  http.post("/api/tasks/:taskId/claim", ({ request, params }) => {
    const version = parseIfMatch(request.headers.get("If-Match"));
    if (typeof version !== "number") return version;
    const state = getMockWorkState();
    if (state.callerRole === "DEPUTY") return mockErrors.forbidden();
    return withIdempotency(request, `claim-${String(params.taskId)}-${version}`, () => {
      const task = usableTask(Number(params.taskId), version);
      if (task instanceof Response) return task;
      const participants = state.taskShares[task.taskId] ?? [];
      if (participants.length === 0) return invalidTransition();
      if (!participants.includes(state.callerMembershipId)) return mockErrors.forbidden();
      if (currentAssignment(task)?.action === "CLAIM") return invalidTransition();
      const item = reassign(task, state.callerMembershipId, "CLAIM");
      return HttpResponse.json({ changed: 1, unchanged: 0, items: [item] });
    });
  }),

  http.post("/api/work/recall", ({ request }) =>
    withIdempotency(request, "work-recall", async () => {
      if (getMockWorkState().callerRole === "DEPUTY") return mockErrors.forbidden();
      const body = (await request.clone().json()) as {
        items?: { targetType: string; targetId: number; version: number }[];
      };
      const refs = body.items ?? [];
      if (refs.length < 1 || refs.length > 100) {
        return mockErrors.validation([{ field: "items", message: "1건 이상 100건 이하입니다." }]);
      }
      // 서버는 한 건이라도 실패하면 모두 되돌린다.
      const { tasks, taskAssignments } = getMockWorkState();
      const items = [];
      for (const ref of refs) {
        const result = recall(ref);
        if (result instanceof Response) {
          setMockWorkState({ tasks, taskAssignments });
          return result;
        }
        items.push(result);
      }
      return HttpResponse.json({ changed: items.length, unchanged: 0, items });
    }),
  ),

  http.get("/api/work/lookup", ({ request }) => {
    const url = new URL(request.url);
    const state = getMockWorkState();
    if (state.callerRole === "DEPUTY") return mockErrors.forbidden();
    const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean).map(Number);
    if (ids.length < 1 || ids.length > 100) {
      return mockErrors.validation([{ field: "ids", message: "1건 이상 100건 이하입니다." }]);
    }
    // 고객·매물 조회는 아직 모의로 만들지 않아 빈 결과를 돌려준다.
    const tasks = url.searchParams.get("targetType") === "TASK" ? state.tasks : [];
    const items = ids.flatMap((id) => {
      const task = tasks.find((item) => item.taskId === id);
      if (!task) return [];
      const last = currentAssignment(task);
      const members = state.taskShares[id] ?? [];
      const origin = last && last.originId !== task.assigneeMembershipId ? last.originId : null;
      return [
        {
          targetType: "TASK",
          targetId: id,
          assigneeMembershipId: task.assigneeMembershipId,
          assigneeName: task.assigneeName,
          assignedByMembershipId: last?.actorId ?? null,
          assignedByName: last ? mockMemberName(last.actorId, "이전 구성원") : null,
          assignedAt: last ? task.updatedAt : null,
          action: last?.action ?? null,
          originMembershipId: origin,
          originName: origin === null ? null : mockMemberName(origin, "이전 구성원"),
          shared: members.length > 0,
          sharedMembers: members.map((member) => ({
            membershipId: member,
            name: mockMemberName(member, "이전 구성원"),
          })),
        },
      ];
    });
    return HttpResponse.json({ items });
  }),

  http.get("/api/work/customers", ({ request }) => {
    if (getMockWorkState().callerRole === "DEPUTY") return mockErrors.forbidden();
    const url = new URL(request.url);
    const size = url.searchParams.get("size");
    if (size !== null && !isPageSize(Number(size))) {
      return mockErrors.validation([{ field: "size", message: "size는 25, 50, 100만 받습니다." }]);
    }
    const keyword = url.searchParams.get("q")?.trim() ?? "";
    if (keyword.length > 100) {
      return mockErrors.validation([{ field: "q", message: "100자까지 입력할 수 있습니다." }]);
    }
    const manager = url.searchParams.get("managingMembershipId");
    const sharedWith = url.searchParams.get("sharedWithMembershipId");
    const rows = getMockCustomerState()
      .customers.filter((item) => item.status === "ACTIVE")
      .map((item) => ({
        customerId: item.customerId,
        name: item.name,
        managingMembershipId: item.managingMembershipId ?? 2,
        managingName: mockMemberName(item.managingMembershipId ?? 2, "담당자"),
        version: item.version,
        updatedAt: item.updatedAt,
      }))
      .filter((item) => manager === null || String(item.managingMembershipId) === manager)
      .filter(
        (item) =>
          sharedWith === null ||
          (customerShares[item.customerId] ?? []).includes(Number(sharedWith)),
      )
      .filter((item) => item.name.includes(keyword))
      .sort((a, b) => a.name.localeCompare(b.name, "ko") || a.customerId - b.customerId);
    return HttpResponse.json(paged(rows, url));
  }),

  http.get("/api/offices/current/work-status", () => {
    const state = getMockWorkState();
    if (state.callerRole !== "OWNER") return mockErrors.forbidden();
    const today = new Date(new Date().getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
    const customers = getMockCustomerState().customers.filter((item) => item.status === "ACTIVE");
    const { properties } = getMockPropertyState();
    const members = getMockOfficeState()
      .members.filter((item) => item.status === "APPROVED")
      .sort((a, b) => a.membershipId - b.membershipId)
      .map(({ membershipId, displayName, role }) => {
        const todo = state.tasks.filter((item) => item.status === "TODO");
        const mine = todo.filter((item) => item.assigneeMembershipId === membershipId);
        return {
          membershipId,
          name: displayName,
          role,
          customers: customers.filter((item) => (item.managingMembershipId ?? 2) === membershipId)
            .length,
          properties: properties.filter((item) => item.managingMembershipId === membershipId)
            .length,
          tasksTodo: mine.length,
          tasksOverdue: mine.filter((item) => item.dueDate < today).length,
          sharedTasks: todo.filter((item) =>
            (state.taskShares[item.taskId] ?? []).includes(membershipId),
          ).length,
          contractsOpen: 0,
          visitsOpen: 0,
        };
      });
    return HttpResponse.json({ members });
  }),
];
