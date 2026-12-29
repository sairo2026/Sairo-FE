import { http, HttpResponse } from "msw";
import { TRANSFER_KINDS } from "@/lib/api/contracts/work-transfer.schema";
import type {
  Delegation,
  TransferKind,
  WorkHistoryResponse,
} from "@/lib/api/contracts/work-transfer.schema";
import { errorResponse, mockErrors } from "../error-responses";
import { withIdempotency } from "../idempotency";
import { getMockOfficeState } from "./office";
import { getMockWorkState, mockMemberName } from "./work";

const NOW = "2026-11-10T09:00:00+09:00";
const TODAY = "2026-11-10";
const BATCH_LIMIT = 100;

export type MockTransferItem = {
  targetType: TransferKind;
  targetId: number;
  title: string | null;
  version: number;
  assignee: number;
  /** false면 원래 담당자가 돌려받을 수 없는 업무라 휴가 위임에서 이 항목만 빠진다. */
  returnable?: boolean;
};

type MockDelegation = Delegation & { items: { targetType: TransferKind; targetId: number }[] };

type TransferMockState = {
  /** 고객·매물·업무 모의 상태와 별개로, 항목별 인계 화면만 쓰는 담당 목록이다. */
  items: MockTransferItem[];
  delegations: MockDelegation[];
  history: Record<string, WorkHistoryResponse["items"]>;
  nextId: number;
};

function initialState(): TransferMockState {
  return {
    items: [
      { targetType: "CUSTOMER", targetId: 301, title: "김수요", version: 1, assignee: 2 },
      { targetType: "CUSTOMER", targetId: 302, title: "박법인", version: 1, assignee: 2 },
      { targetType: "PROPERTY", targetId: 101, title: "정릉 푸른빌라", version: 1, assignee: 2 },
      { targetType: "TASK", targetId: 6001, title: "방문 안내 문자 확인", version: 1, assignee: 2 },
      { targetType: "VISIT", targetId: 801, title: "김수요", version: 1, assignee: 2 },
    ],
    delegations: [],
    history: {},
    nextId: 1,
  };
}

let state = initialState();

export function getMockTransferState(): TransferMockState {
  return state;
}

export function setMockTransferState(partial: Partial<TransferMockState>): void {
  state = { ...state, ...partial };
}

export function resetMockTransferState(): void {
  state = initialState();
}

function memberOf(membershipId: number) {
  return getMockOfficeState().members.find((item) => item.membershipId === membershipId);
}

/** 한 항목의 담당을 바꾸고 서버와 같은 결과 한 줄을 만든다. */
function move(
  ref: { targetType: string; targetId: number; version?: number },
  from: number,
  to: number,
  isLeave = false,
) {
  const found = state.items.find(
    (item) => item.targetType === ref.targetType && item.targetId === ref.targetId,
  );
  const line = (result: string, version: number | null) => ({
    targetType: ref.targetType,
    targetId: ref.targetId,
    result,
    version,
    title: found?.title ?? null,
  });
  if (!found) return line("NOT_FOUND", null);
  if (isLeave && found.returnable === false) return line("NOT_RETURNABLE", null);
  if (found.assignee === to) return line("ALREADY_ASSIGNED", found.version);
  if (found.assignee !== from) return line("ASSIGNEE_CHANGED", found.version);
  if (ref.version !== undefined && ref.version !== found.version) {
    return line("VERSION_CONFLICT", found.version);
  }
  const next = { ...found, assignee: to, version: found.version + 1 };
  state = { ...state, items: state.items.map((item) => (item === found ? next : item)) };
  return line("MOVED", next.version);
}

const isOwner = () => getMockWorkState().callerRole === "OWNER";

function sliced<T>(rows: T[], url: URL) {
  const size = Number(url.searchParams.get("size") ?? 25);
  const start = Number(url.searchParams.get("cursor") ?? 0);
  const hasNext = rows.length > start + size;
  return {
    items: rows.slice(start, start + size),
    nextCursor: hasNext ? String(start + size) : null,
    hasNext,
  };
}

export const workTransferHandlers = [
  http.get("/api/work/handover/preview", ({ request }) => {
    if (!isOwner()) return mockErrors.forbidden();
    const from = Number(new URL(request.url).searchParams.get("fromMembershipId"));
    const member = memberOf(from);
    if (!member) return mockErrors.notFound();
    return HttpResponse.json({
      fromMembershipId: from,
      fromName: member.displayName,
      kinds: TRANSFER_KINDS.map((targetType) => ({
        targetType,
        count: state.items.filter(
          (item) => item.targetType === targetType && item.assignee === from,
        ).length,
        capped: false,
      })),
    });
  }),

  http.get("/api/work/handover/items", ({ request }) => {
    if (!isOwner()) return mockErrors.forbidden();
    const url = new URL(request.url);
    const from = Number(url.searchParams.get("fromMembershipId"));
    const kind = url.searchParams.get("targetType");
    const rows = state.items
      .filter((item) => item.targetType === kind && item.assignee === from)
      .map(({ targetType, targetId, title, version }) => ({
        targetType,
        targetId,
        title,
        version,
      }));
    return HttpResponse.json(sliced(rows, url));
  }),

  http.post("/api/work/handover/transfer", ({ request }) => {
    if (!isOwner()) return mockErrors.forbidden();
    return withIdempotency(request, "work-transfer", async () => {
      const body = (await request.clone().json()) as {
        fromMembershipId: number;
        toMembershipId: number;
        mode: string;
        returnOn: string | null;
        delegationId: number | null;
        items: { targetType: string; targetId: number; version: number }[];
      };
      const { fromMembershipId: from, toMembershipId: to, returnOn, delegationId, items } = body;
      const refuse = (field: string, code: string) =>
        mockErrors.validation([{ field, code, message: "입력값을 확인해 주세요." }]);
      if (items.length < 1 || items.length > BATCH_LIMIT) return refuse("items", "OUT_OF_RANGE");
      const isLeave = body.mode === "LEAVE";
      if (!isLeave && returnOn !== null) return refuse("returnOn", "NOT_ALLOWED");
      if (!isLeave && delegationId !== null) return refuse("delegationId", "NOT_ALLOWED");
      if (isLeave && returnOn === null && delegationId === null) {
        return refuse("returnOn", "REQUIRED");
      }
      const receiver = memberOf(to);
      if (!memberOf(from) || !receiver) return mockErrors.notFound();
      if (from === to || receiver.status !== "APPROVED" || receiver.role === "DEPUTY") {
        return refuse("toMembershipId", "NOT_ALLOWED");
      }
      if (isLeave && delegationId === null && returnOn !== null && returnOn <= TODAY) {
        return refuse("returnOn", "OUT_OF_RANGE");
      }
      const current = state.delegations.find((item) => item.delegationId === delegationId);
      if (delegationId !== null && current?.status !== "ACTIVE") {
        return refuse("delegationId", "NOT_ALLOWED");
      }
      const results = items.map((item) => move(item, from, to, isLeave));
      const movedRefs = items.filter((_, index) => results[index]?.result === "MOVED");
      let id = delegationId;
      if (isLeave && movedRefs.length > 0) {
        const refs = movedRefs.map(({ targetType, targetId }) => ({
          targetType: targetType as TransferKind,
          targetId,
        }));
        if (current) {
          const next = {
            ...current,
            items: [...current.items, ...refs],
            total: current.total + refs.length,
            remaining: current.remaining + refs.length,
          };
          state = {
            ...state,
            delegations: state.delegations.map((item) => (item === current ? next : item)),
          };
        } else {
          id = state.nextId;
          state = {
            ...state,
            nextId: state.nextId + 1,
            delegations: [
              {
                delegationId: id,
                fromMembershipId: from,
                fromName: mockMemberName(from, "이전 구성원"),
                toMembershipId: to,
                toName: mockMemberName(to, "이전 구성원"),
                returnOn: returnOn ?? TODAY,
                due: false,
                status: "ACTIVE",
                total: refs.length,
                remaining: refs.length,
                createdAt: NOW,
                closedAt: null,
                items: refs,
              },
              ...state.delegations,
            ],
          };
        }
      }
      return HttpResponse.json({
        moved: movedRefs.length,
        failed: items.length - movedRefs.length,
        delegationId: id,
        items: results,
      });
    });
  }),

  http.get("/api/work/handover/delegations", ({ request }) => {
    if (!isOwner()) return mockErrors.forbidden();
    const url = new URL(request.url);
    const status = url.searchParams.get("status") ?? "ACTIVE";
    const rows = state.delegations
      .filter((item) => item.status === status)
      .map((item) => ({ ...item, items: undefined }));
    return HttpResponse.json(sliced(rows, url));
  }),

  http.post("/api/work/handover/delegations/:delegationId/return", ({ request, params }) => {
    if (!isOwner()) return mockErrors.forbidden();
    return withIdempotency(request, `delegation-return-${String(params.delegationId)}`, () => {
      const found = state.delegations.find(
        (item) => String(item.delegationId) === params.delegationId,
      );
      if (!found) return mockErrors.notFound();
      // 위임한 뒤 역할이 바뀌어 남은 업무를 하나도 돌려받을 수 없어도 거절한다.
      const isNoneReturnable = found.items.every((ref) =>
        state.items.some(
          (item) =>
            item.targetType === ref.targetType &&
            item.targetId === ref.targetId &&
            item.returnable === false,
        ),
      );
      if (
        found.status !== "ACTIVE" ||
        isNoneReturnable ||
        memberOf(found.fromMembershipId)?.status !== "APPROVED"
      ) {
        return errorResponse(409, "INVALID_TRANSITION", "현재 상태에서 할 수 없는 작업입니다.");
      }
      const batch = found.items.slice(0, BATCH_LIMIT);
      const results = batch.map((item) => move(item, found.toMembershipId, found.fromMembershipId));
      const moved = results.filter((item) => item.result === "MOVED").length;
      const remaining = found.remaining - batch.length;
      const next = {
        ...found,
        items: found.items.slice(batch.length),
        remaining,
        status: remaining === 0 ? "RETURNED" : "ACTIVE",
        closedAt: remaining === 0 ? NOW : null,
      };
      state = {
        ...state,
        delegations: state.delegations.map((item) => (item === found ? next : item)),
      };
      return HttpResponse.json({
        moved,
        failed: batch.length - moved,
        remaining,
        status: next.status,
        items: results,
      });
    });
  }),

  http.get("/api/work/history", ({ request }) => {
    if (getMockWorkState().callerRole === "DEPUTY") return mockErrors.forbidden();
    const url = new URL(request.url);
    const key = `${url.searchParams.get("targetType")}:${url.searchParams.get("targetId")}`;
    return HttpResponse.json(sliced(state.history[key] ?? [], url));
  }),
];
