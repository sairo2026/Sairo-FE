import { z } from "zod";
import { apiFetch } from "@/shared/api/client";

const InquirySchema = z.object({
  inquiryId: z.number(),
  role: z.string(),
  title: z.string().nullish(),
  demandConditionId: z.number().nullish(),
  dealType: z.string().nullish(),
  propertyId: z.number().nullish(),
  propertyName: z.string().nullish(),
  status: z.string(),
  statusNote: z.string().nullish(),
  visitMethod: z.string().nullish(),
  statusChangedAt: z.iso.datetime({ offset: true }),
  version: z.number(),
});
export type Inquiry = z.infer<typeof InquirySchema>;

const InquiryListSchema = z.object({ items: z.array(InquirySchema), hasMore: z.boolean() });

const InquiryHistorySchema = z.object({
  items: z.array(
    z.object({
      fromStatus: z.string().nullish(),
      toStatus: z.string(),
      changedByName: z.string().nullish(),
      at: z.iso.datetime({ offset: true }),
    }),
  ),
  // 더 오래된 기록이 남았는지. 없으면 남았는지 알 수 없다.
  hasMore: z.boolean().nullish(),
});

const ContactHoursSchema = z.object({
  windows: z.array(z.object({ day: z.string(), from: z.string(), to: z.string() })),
  note: z.string().nullish(),
  updatedAt: z.iso.datetime({ offset: true }).nullish(),
  // 저장한 적이 없으면 0이다.
  version: z.number(),
});
export type ContactHours = z.infer<typeof ContactHoursSchema>;
export type ContactWindow = ContactHours["windows"][number];

export type InquiryFields = {
  title: string | null;
  demandConditionId: number | null;
  propertyId: number | null;
  status: string;
  statusNote: string | null;
  /** 방문 방법을 받는 서버에만 보낸다. 이전 서버는 모르는 항목이 있으면 null이어도 거절한다. */
  visitMethod?: string | null;
};
export type InquiryCreateRequest = InquiryFields & { role: string };
export type InquiryUpdateRequest = Partial<InquiryFields>;
export type ContactHoursRequest = { windows: ContactWindow[]; note: string | null };

export function listInquiries(customerId: number, signal?: AbortSignal) {
  return apiFetch(`/api/customers/${customerId}/inquiries`, { schema: InquiryListSchema, signal });
}

export function createInquiry(
  customerId: number,
  request: InquiryCreateRequest,
  idempotencyKey: string,
  signal?: AbortSignal,
) {
  return apiFetch(`/api/customers/${customerId}/inquiries`, {
    method: "POST",
    body: request,
    idempotencyKey,
    signal,
    schema: InquirySchema,
  });
}

export function updateInquiry(
  customerId: number,
  inquiryId: number,
  request: InquiryUpdateRequest,
  version: number,
  signal?: AbortSignal,
) {
  return apiFetch(`/api/customers/${customerId}/inquiries/${inquiryId}`, {
    method: "PATCH",
    body: request,
    headers: { "If-Match": String(version) },
    signal,
    schema: InquirySchema,
  });
}

export function fetchInquiryHistory(customerId: number, inquiryId: number, signal?: AbortSignal) {
  return apiFetch(`/api/customers/${customerId}/inquiries/${inquiryId}/history`, {
    schema: InquiryHistorySchema,
    signal,
  });
}

export function fetchContactHours(customerId: number, signal?: AbortSignal) {
  return apiFetch(`/api/customers/${customerId}/contact-hours`, {
    schema: ContactHoursSchema,
    signal,
  });
}

/** 처음 저장할 때(version 0)는 If-Match를 보내지 않는다. */
export function saveContactHours(
  customerId: number,
  request: ContactHoursRequest,
  version: number,
  signal?: AbortSignal,
) {
  return apiFetch(`/api/customers/${customerId}/contact-hours`, {
    method: "PUT",
    body: request,
    headers: version === 0 ? undefined : { "If-Match": String(version) },
    signal,
    schema: ContactHoursSchema,
  });
}
