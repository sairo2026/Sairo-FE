import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { operatorQueryKey } from "@/features/auth/hooks/use-auth-context";
import {
  OperatorDisableResponseSchema,
  OperatorEnableResponseSchema,
  OperatorInvitationCancelResponseSchema,
  OperatorInvitationCreateResponseSchema,
  OperatorInvitationListResponseSchema,
  OperatorRoleAssignResponseSchema,
  OpsAuditLogResponseSchema,
  OpsOperatorListResponseSchema,
} from "@/lib/api/contracts/ops.schema";
import { getStepUpHandler } from "@/shared/api/auth-events";
import { ApiError, apiFetch } from "@/shared/api/client";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { ifMatch, opsKeys, opsPath } from "../api/ops-api";
import type { OpsListParams } from "../api/ops-api";
import { OperatorMeSchema } from "../model/operator-me";

const SCOPE = "operators";
const OPERATOR_CHANGED = "표시 이름을 변경하는 동안 운영자 계정이 바뀌었습니다.";

/** 대표 지정·회수 응답. 대상의 모든 세션과 신뢰 기기는 끝나며, 종료한 세션 수와 남은 활성 대표 수를 준다. */
const OperatorRepresentativeResponseSchema = z.object({
  operatorId: z.number(),
  representative: z.boolean(),
  roles: z.array(z.string()),
  terminatedSessionCount: z.number(),
  activeRepresentativeCount: z.number(),
});
export type OperatorRepresentativeResponse = z.infer<typeof OperatorRepresentativeResponseSchema>;

export function useOperatorList(operatorId: number, params: { page: number; size: number }) {
  return useQuery({
    queryKey: opsKeys.scope(SCOPE, "list", operatorId, params),
    queryFn: () =>
      apiFetch(opsPath("/api/ops/operators", params), { schema: OpsOperatorListResponseSchema }),
  });
}

export function useOperatorActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: opsKeys.scope(SCOPE) });
  const base = (operatorId: number) => `/api/ops/operators/${operatorId}`;

  // 확인하는 사이 로그인이 바뀌면 이전 운영자의 늦은 응답으로 새 운영자의 이름을 바꾸지 않는다.
  async function verifyOperator(expectedOperatorId: number) {
    const epoch = readTabPrincipalEpoch("operator");
    const current = await apiFetch("/api/ops/me", {
      schema: OperatorMeSchema,
      cache: "no-store",
      skipStepUp: true,
    });
    if (readTabPrincipalEpoch("operator") !== epoch) throw new Error(OPERATOR_CHANGED);
    if (current.operatorId === expectedOperatorId) return;

    await client.cancelQueries({ queryKey: operatorQueryKey });
    // 취소를 기다리는 사이 다시 바뀌었으면 이전 운영자 정보를 새 로그인에 쓰지 않는다.
    if (readTabPrincipalEpoch("operator") === epoch) client.setQueryData(operatorQueryKey, current);
    throw new Error(OPERATOR_CHANGED);
  }

  return {
    changeDisplayName: useMutation({
      mutationFn: async ({ operatorId, name }: { operatorId: number; name: string }) => {
        const send = () =>
          apiFetch("/api/ops/operators/me/display-name", {
            method: "POST",
            body: { name },
            schema: OpsOperatorListResponseSchema.shape.items.element,
            skipStepUp: true,
          });

        await verifyOperator(operatorId);
        try {
          return await send();
        } catch (error) {
          const stepUp = getStepUpHandler();
          if (
            !(error instanceof ApiError) ||
            !error.isStepUpRequired ||
            !stepUp ||
            !(await stepUp())
          ) {
            throw error;
          }
          await verifyOperator(operatorId);
          return send();
        }
      },
      onSuccess: () =>
        Promise.all([
          refresh(),
          client.invalidateQueries({ queryKey: operatorQueryKey }),
          client.invalidateQueries({ queryKey: opsKeys.scope("operator-options") }),
          client.invalidateQueries({ queryKey: opsKeys.scope("audit-log") }),
        ]),
    }),
    assignRoles: useMutation({
      mutationFn: (input: { operatorId: number; roles: string[] }) =>
        apiFetch(`${base(input.operatorId)}/roles`, {
          method: "POST",
          body: { roles: input.roles },
          schema: OperatorRoleAssignResponseSchema,
        }),
      onSuccess: refresh,
    }),
    disable: useMutation({
      mutationFn: (input: { operatorId: number; reason: string }) =>
        apiFetch(`${base(input.operatorId)}/disable`, {
          method: "POST",
          body: { reason: input.reason },
          schema: OperatorDisableResponseSchema,
        }),
      onSuccess: refresh,
    }),
    enable: useMutation({
      mutationFn: (operatorId: number) =>
        apiFetch(`${base(operatorId)}/enable`, {
          method: "POST",
          schema: OperatorEnableResponseSchema,
        }),
      onSuccess: refresh,
    }),
    // 대표 지정·회수는 지금 대표인 운영자만 할 수 있고 5분 이내 재인증이 필요하다. 서버가 결정 시점에 다시 확인한다.
    grantRepresentative: useMutation({
      mutationFn: (input: { operatorId: number; reason: string }) =>
        apiFetch(`${base(input.operatorId)}/representative`, {
          method: "POST",
          body: { reason: input.reason },
          schema: OperatorRepresentativeResponseSchema,
        }),
      onSuccess: refresh,
    }),
    revokeRepresentative: useMutation({
      mutationFn: (input: { operatorId: number; reason: string }) =>
        apiFetch(`${base(input.operatorId)}/representative/revoke`, {
          method: "POST",
          body: { reason: input.reason },
          schema: OperatorRepresentativeResponseSchema,
        }),
      onSuccess: refresh,
    }),
  };
}

export function useInvitationList(params: { status: string; page: number; size: number }) {
  return useQuery({
    queryKey: opsKeys.scope(SCOPE, "invitations", params),
    queryFn: () =>
      apiFetch(opsPath("/api/ops/operator-invitations", params), {
        schema: OperatorInvitationListResponseSchema,
      }),
  });
}

export function useInvitationActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: opsKeys.scope(SCOPE, "invitations") });
  return {
    create: useMutation({
      mutationFn: (body: { inviteeName: string; inviteeEmail: string; roles: string[] }) =>
        apiFetch("/api/ops/operator-invitations", {
          method: "POST",
          body,
          schema: OperatorInvitationCreateResponseSchema,
        }),
      onSuccess: refresh,
    }),
    cancel: useMutation({
      mutationFn: (input: { invitationId: number; version: number }) =>
        apiFetch(`/api/ops/operator-invitations/${input.invitationId}/cancel`, {
          method: "POST",
          headers: ifMatch(input.version),
          schema: OperatorInvitationCancelResponseSchema,
        }),
      onSettled: refresh,
    }),
  };
}

export function useAuditLog(params: OpsListParams) {
  return useQuery({
    queryKey: opsKeys.scope("audit-log", params),
    queryFn: () =>
      apiFetch(opsPath("/api/ops/audit-log", params), { schema: OpsAuditLogResponseSchema }),
  });
}
