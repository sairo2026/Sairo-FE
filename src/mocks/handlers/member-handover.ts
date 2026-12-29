import { http, HttpResponse } from "msw";
import { errorResponse, mockErrors } from "../error-responses";
import { withIdempotency } from "../idempotency";
import { getMockOfficeState, setMockOfficeState } from "./office";
import { getMockWorkState, mockMemberName, setMockWorkState } from "./work";
import type { MockTask } from "./work";

type Kind = "CUSTOMER" | "PROPERTY" | "TASK";

function notAllowed(message: string) {
  return mockErrors.validation([{ field: "toMembershipId", code: "NOT_ALLOWED", message }]);
}

/** 백엔드처럼 직접 만든 미완료 업무만 넘긴다. 자동 업무는 원래 담당자에게 남는다. */
function isHandedOver(task: MockTask, from: number): boolean {
  return (
    task.assigneeMembershipId === from && task.status === "TODO" && task.sourceType === "MANUAL"
  );
}

export const memberHandoverHandlers = [
  http.post("/api/offices/current/memberships/:membershipId/work-handover", ({ request, params }) =>
    withIdempotency(request, `work-handover-${String(params.membershipId)}`, async () => {
      const body = (await request.clone().json()) as { toMembershipId?: number; kinds?: Kind[] };
      const kinds = body.kinds ?? ["CUSTOMER", "PROPERTY", "TASK"];
      if (kinds.length === 0) {
        return mockErrors.validation([{ field: "kinds", message: "넘길 종류를 골라 주세요." }]);
      }
      const { detail, members } = getMockOfficeState();
      const from = Number(params.membershipId);
      if (body.toMembershipId === from) return notAllowed("자기 자신에게 넘길 수 없습니다.");
      const receiver = members.find((item) => item.membershipId === body.toMembershipId);
      if (from !== detail.membershipId || !receiver) return mockErrors.notFound();
      if (detail.status !== "APPROVED") {
        return errorResponse(409, "INVALID_TRANSITION", "승인된 구성원만 넘길 수 있습니다.");
      }
      if (receiver.status !== "APPROVED" || receiver.role === "DEPUTY") {
        return notAllowed("승인된 대표 또는 중개사에게만 넘길 수 있습니다.");
      }
      const counts = detail.assignedCounts;
      const has = (kind: Kind) => kinds.includes(kind);
      const { tasks } = getMockWorkState();
      const moved = has("TASK") ? tasks.filter((task) => isHandedOver(task, from)).length : 0;
      if (moved > 0) {
        setMockWorkState({
          tasks: tasks.map((task) =>
            isHandedOver(task, from)
              ? {
                  ...task,
                  assigneeMembershipId: receiver.membershipId,
                  assigneeName: mockMemberName(receiver.membershipId, receiver.displayName),
                  version: task.version + 1,
                }
              : task,
          ),
        });
      }
      setMockOfficeState({
        detail: {
          ...detail,
          assignedCounts: {
            ...counts,
            customers: has("CUSTOMER") ? 0 : counts.customers,
            properties: has("PROPERTY") ? 0 : counts.properties,
            tasks: counts.tasks - moved,
          },
        },
      });
      return HttpResponse.json({
        fromMembershipId: from,
        toMembershipId: receiver.membershipId,
        handedOver: {
          ...(has("CUSTOMER") ? { CUSTOMER: counts.customers } : {}),
          ...(has("PROPERTY") ? { PROPERTY: counts.properties } : {}),
          ...(has("TASK") ? { TASK: moved } : {}),
        },
        contractsNotHandedOver: counts.contracts,
        visitsNotHandedOver: counts.confirmedVisits,
      });
    }),
  ),
];
