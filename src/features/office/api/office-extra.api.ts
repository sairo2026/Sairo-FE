import { z } from "zod";
import { NotificationListResponseSchema } from "@/lib/api/contracts/work.schema";
import { OfficeUpdateResponseSchema } from "@/lib/api/contracts/office.schema";
import { ApiError, apiFetch, withQuery } from "@/shared/api/client";

const dateTime = z.iso.datetime({ offset: true });

/** 아직 이 기능이 없는 서버는 404로 답한다. 그때는 null을 돌려주고 화면은 지금 모습 그대로 둔다. */
async function nullWhenMissing<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** 사무소에 참여하기 전에도 볼 수 있는 본인 알림. 심사와 참여 결과가 온다. */
export function fetchAccountNotifications(signal?: AbortSignal) {
  return nullWhenMissing(
    apiFetch(withQuery("/api/me/notifications", { page: 0, size: 25 }), {
      schema: NotificationListResponseSchema,
      signal,
    }),
  );
}

export function readAccountNotification(notificationId: number) {
  return apiFetch(`/api/me/notifications/${notificationId}/read`, { method: "POST" });
}

/** 고객과 승인자에게 보이는 사무소 번호. null이면 지우고 대표 번호로 되돌린다. */
export function updateBusinessContact(businessContactPhone: string | null, version: number) {
  return apiFetch("/api/offices/current", {
    method: "PATCH",
    body: { businessContactPhone },
    headers: { "If-Match": String(version) },
    schema: OfficeUpdateResponseSchema.pick({ officeId: true, version: true }),
  });
}

const invitationWire = z.object({
  invitationId: z.number(),
  email: z.string(),
  role: z.string(),
  status: z.string(),
  requestedAt: dateTime,
  expiresAt: dateTime,
});
export type SentInvitationItem = z.infer<typeof invitationWire>;

/** 다음 쪽은 서버가 준 `nextBefore`를 해석하지 않고 그대로 돌려보낸다. */
export function listInvitations(before: string | null, signal?: AbortSignal) {
  return nullWhenMissing(
    apiFetch(
      withQuery("/api/offices/current/invitations", { size: 20, before: before ?? undefined }),
      {
        schema: z.object({
          items: z.array(invitationWire),
          nextBefore: z.string().nullable().optional(),
        }),
        signal,
      },
    ),
  );
}

export function cancelSentInvitation(invitationId: number) {
  return apiFetch(`/api/offices/current/invitations/${invitationId}/cancel`, {
    method: "POST",
    schema: invitationWire,
  });
}

export type CoOwnerPermission = "STAFF" | "CONSENT";

const coOwnerWire = z.object({
  membershipId: z.number(),
  displayName: z.string(),
  status: z.string(),
  permissions: z.array(z.string()),
  suspendedAt: dateTime.nullable().optional(),
  version: z.number(),
});
export type CoOwner = z.infer<typeof coOwnerWire>;

export function fetchCoOwners(signal?: AbortSignal) {
  return nullWhenMissing(
    apiFetch("/api/offices/current/co-owners", {
      schema: z.object({
        enabled: z.boolean(),
        canManage: z.boolean(),
        myPermissions: z.array(z.string()),
        items: z.array(coOwnerWire),
      }),
      signal,
    }),
  );
}

/** 지정하거나 권한을 바꾼다. 이미 공동 대표면 화면이 본 버전을 함께 보낸다. */
export function saveCoOwner({
  membershipId,
  permissions,
  version,
}: {
  membershipId: number;
  permissions: CoOwnerPermission[];
  version?: number;
}) {
  return apiFetch(`/api/offices/current/co-owners/${membershipId}`, {
    method: "PUT",
    body: { permissions },
    headers: version === undefined ? undefined : { "If-Match": String(version) },
    schema: coOwnerWire,
  });
}

export function suspendCoOwner(membershipId: number) {
  return apiFetch(`/api/offices/current/co-owners/${membershipId}/suspend`, {
    method: "POST",
    schema: coOwnerWire,
  });
}

/** 권한이 다시 살아나는 요청이라, 화면에 보인 설정 그대로일 때만 열리게 버전을 함께 보낸다. */
export function resumeCoOwner(membershipId: number, version: number) {
  return apiFetch(`/api/offices/current/co-owners/${membershipId}/resume`, {
    method: "POST",
    headers: { "If-Match": String(version) },
    schema: coOwnerWire,
  });
}

export function removeCoOwner(membershipId: number) {
  return apiFetch(`/api/offices/current/co-owners/${membershipId}`, { method: "DELETE" });
}
