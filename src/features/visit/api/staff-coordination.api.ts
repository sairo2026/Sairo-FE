import { z } from "zod";
import { ApiError, apiFetch } from "@/shared/api/client";

const dateTime = z.iso.datetime({ offset: true });
const slot = z.object({ startsAt: dateTime, endsAt: dateTime });

export const staffCoordinationWire = z.object({
  enabled: z.boolean(),
  customerAvailability: z
    .object({
      contactMethod: z.string(),
      heardAt: dateTime,
      recordedAt: dateTime,
      recordedByName: z.string().nullable().optional(),
      inUse: z.boolean(),
      timeSlots: z.array(slot),
    })
    .nullable()
    .optional(),
  companions: z.array(z.object({ customerId: z.number(), customerName: z.string() })).optional(),
  skippedCandidates: z
    .array(
      z.object({
        candidatePropertyId: z.number(),
        reasonCode: z.string().nullable().optional(),
        skippedAt: dateTime.nullable().optional(),
      }),
    )
    .optional(),
  phoneConfirmations: z
    .array(
      z.object({
        scheduleItemId: z.number(),
        candidatePropertyId: z.number(),
        recordKind: z.string(),
        approverConsentMethod: z.string(),
        approverConsentedAt: dateTime,
        customerConsentMethod: z.string().nullable().optional(),
        customerConsentedAt: dateTime.nullable().optional(),
        outsideApprovedTime: z.boolean(),
        recordedByName: z.string().nullable().optional(),
      }),
    )
    .optional(),
});
export type StaffCoordination = z.infer<typeof staffCoordinationWire>;

const changeWire = z.object({
  coordinationId: z.number(),
  status: z.string(),
  version: z.number(),
});

const phoneConfirmationWire = z.object({
  coordinationId: z.number(),
  coordinationStatus: z.string(),
  version: z.number(),
  scheduleItemId: z.number(),
  candidatePropertyId: z.number(),
  startAt: dateTime,
  endAt: dateTime,
  replacedScheduleItemId: z.number().nullable().optional(),
  closedRequestCount: z.number().optional(),
});
export type PhoneConfirmationResult = z.infer<typeof phoneConfirmationWire>;

export type CustomerAvailabilityRequest = {
  contactMethod: string;
  heardAt: string;
  timeSlots: Array<{ startsAt: string; endsAt: string }>;
};

export type PhoneConfirmationRequest = {
  candidatePropertyId: number;
  startAt: string;
  endAt: string;
  recordKind: string;
  approverConsentMethod: string;
  approverConsentedAt: string;
  customerConsentMethod: string | null;
  customerConsentedAt: string | null;
  outsideApprovedTime: boolean;
  replacesScheduleItemId: number | null;
  memo: string | null;
};

function path(coordinationId: number, rest: string) {
  return `/api/visit-coordinations/${coordinationId}/${rest}`;
}

function ifMatch(version: number) {
  return { "If-Match": String(version) };
}

/** 이 기능이 없는 이전 서버는 404로 답한다. 꺼진 기능과 똑같이 보고 화면에 아무것도 더하지 않는다. */
export async function fetchStaffCoordination(
  coordinationId: number,
  signal?: AbortSignal,
): Promise<StaffCoordination> {
  try {
    return await apiFetch(path(coordinationId, "staff-coordination"), {
      schema: staffCoordinationWire,
      signal,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { enabled: false };
    throw error;
  }
}

export function recordCustomerAvailability(
  coordinationId: number,
  request: CustomerAvailabilityRequest,
  idempotencyKey: string,
  signal: AbortSignal,
) {
  return apiFetch(path(coordinationId, "customer-availability"), {
    method: "POST",
    body: request,
    idempotencyKey,
    signal,
    schema: changeWire,
  });
}

export function confirmByPhone(
  coordinationId: number,
  request: PhoneConfirmationRequest,
  idempotencyKey: string,
  signal: AbortSignal,
) {
  return apiFetch(path(coordinationId, "phone-confirmations"), {
    method: "POST",
    body: request,
    idempotencyKey,
    signal,
    schema: phoneConfirmationWire,
  });
}

export function skipCandidate(
  coordinationId: number,
  candidatePropertyId: number,
  reasonCode: string,
  version: number,
) {
  return apiFetch(path(coordinationId, `candidate-properties/${candidatePropertyId}/skip`), {
    method: "POST",
    body: { reasonCode },
    headers: ifMatch(version),
    schema: changeWire,
  });
}

export function restoreCandidate(
  coordinationId: number,
  candidatePropertyId: number,
  version: number,
) {
  return apiFetch(path(coordinationId, `candidate-properties/${candidatePropertyId}/skip`), {
    method: "DELETE",
    headers: ifMatch(version),
    schema: changeWire,
  });
}

export function addCompanion(coordinationId: number, customerId: number, version: number) {
  return apiFetch(path(coordinationId, "companions"), {
    method: "POST",
    body: { customerId },
    headers: ifMatch(version),
    schema: changeWire,
  });
}

export function removeCompanion(coordinationId: number, customerId: number, version: number) {
  return apiFetch(path(coordinationId, `companions/${customerId}`), {
    method: "DELETE",
    headers: ifMatch(version),
    schema: changeWire,
  });
}
