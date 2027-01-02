import { z } from "zod";
import { ApiError, apiFetch, withQuery } from "@/shared/api/client";

const dateTime = z.iso.datetime({ offset: true });

const sentOfferWire = z.object({
  offerId: z.number(),
  state: z.string(),
  granteeOfficeName: z.string(),
  scope: z.string(),
  shareItems: z.array(z.string()),
  offeredByName: z.string().nullable().optional(),
  offeredAt: dateTime,
  respondBy: dateTime,
  expiresAt: dateTime.nullable().optional(),
  respondedAt: dateTime.nullable().optional(),
});
export type SentOffer = z.infer<typeof sentOfferWire>;

const receivedOfferWire = z.object({
  offerId: z.number(),
  state: z.string(),
  ownerOfficeName: z.string(),
  region: z.string(),
  categoryName: z.string(),
  dealTypes: z.array(z.string()),
  scope: z.string(),
  shareItems: z.array(z.string()),
  offeredAt: dateTime,
  respondBy: dateTime,
  expiresAt: dateTime.nullable().optional(),
  canRespond: z.boolean(),
});
export type ReceivedOffer = z.infer<typeof receivedOfferWire>;

const sentPageWire = z.object({
  enabled: z.boolean(),
  items: z.array(sentOfferWire),
  hasNext: z.boolean(),
});
const receivedPageWire = z.object({
  enabled: z.boolean(),
  items: z.array(receivedOfferWire),
  hasNext: z.boolean(),
});

const eventsWire = z.object({
  items: z.array(
    z.object({
      eventType: z.string(),
      side: z.string(),
      actorName: z.string().nullable().optional(),
      occurredAt: dateTime,
    }),
  ),
});

const sharedPropertyWire = z.object({
  offerId: z.number(),
  ownerOfficeName: z.string(),
  propertyName: z.string(),
  propertyAddress: z.string(),
  categoryName: z.string(),
  shareItems: z.array(z.string()),
  addressDetail: z.string().nullable().optional(),
  deals: z.array(
    z.object({
      dealType: z.string(),
      salePrice: z.number().nullable().optional(),
      depositAmount: z.number().nullable().optional(),
      monthlyRentAmount: z.number().nullable().optional(),
    }),
  ),
});
export type SharedProperty = z.infer<typeof sharedPropertyWire>;

export type CobrokerageOfferRequest = {
  granteeOfficeId: number;
  granteeMembershipId: number | null;
  expiresAt: string | null;
  shareItems: string[];
};

const EMPTY_PAGE = { enabled: false, items: [], hasNext: false };

/** 제안 기능이 없는 이전 서버는 404로 답한다. 꺼진 기능과 똑같이 보고 지금 화면을 그대로 쓴다. */
async function emptyWhenMissing<T>(request: Promise<T>): Promise<T | typeof EMPTY_PAGE> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return EMPTY_PAGE;
    throw error;
  }
}

function offersPath(propertyId: number, approvalId: number): string {
  return `/api/properties/${propertyId}/access-approvals/${approvalId}/cobrokerage-offers`;
}

export function listSentOffers(
  propertyId: number,
  approvalId: number,
  page: number,
  signal?: AbortSignal,
) {
  return emptyWhenMissing(
    apiFetch(withQuery(offersPath(propertyId, approvalId), { page, size: 25 }), {
      schema: sentPageWire,
      signal,
    }),
  );
}

export function createOffer(
  propertyId: number,
  approvalId: number,
  request: CobrokerageOfferRequest,
  idempotencyKey: string,
  signal: AbortSignal,
) {
  return apiFetch(offersPath(propertyId, approvalId), {
    method: "POST",
    body: request,
    idempotencyKey,
    signal,
    schema: sentOfferWire,
  });
}

export function cancelOffer(propertyId: number, approvalId: number, offerId: number) {
  return apiFetch(`${offersPath(propertyId, approvalId)}/${offerId}/cancel`, {
    method: "POST",
    schema: sentOfferWire,
  });
}

export function listOfferEvents(
  propertyId: number,
  approvalId: number,
  offerId: number,
  signal?: AbortSignal,
) {
  return apiFetch(`${offersPath(propertyId, approvalId)}/${offerId}/events`, {
    schema: eventsWire,
    signal,
  });
}

export function listReceivedOffers(page: number, signal?: AbortSignal) {
  return emptyWhenMissing(
    apiFetch(withQuery("/api/cobrokerage-offers/received", { page, size: 25 }), {
      schema: receivedPageWire,
      signal,
    }),
  );
}

export type OfferAnswer = "accept" | "decline" | "withdraw";

export function answerOffer(offerId: number, answer: OfferAnswer) {
  return apiFetch(`/api/cobrokerage-offers/${offerId}/${answer}`, {
    method: "POST",
    schema: receivedOfferWire,
  });
}

export function fetchSharedProperty(offerId: number, signal?: AbortSignal) {
  return apiFetch(`/api/cobrokerage-offers/${offerId}/shared-property`, {
    schema: sharedPropertyWire,
    signal,
  });
}
