import { http, HttpResponse } from "msw";
import type { ReceivedOffer, SentOffer } from "@/features/visit/api/cobrokerage.api";
import { errorResponse, mockErrors } from "../error-responses";
import { withIdempotency } from "../idempotency";
import { getMockVisitState } from "./visit";

/** 공동중개 제안의 모의 응답. 배포된 서버와 같이 기본은 꺼져 있고 남은 제안도 없다. */
export type CobrokerageMockState = {
  enabled: boolean;
  sent: SentOffer[];
  received: ReceivedOffer[];
  nextId: number;
};

const DAY = 86_400_000;

function initialState(): CobrokerageMockState {
  return { enabled: false, sent: [], received: [], nextId: 6100 };
}

let state = initialState();

export function resetMockCobrokerageState(): void {
  state = initialState();
}

export function getMockCobrokerageState(): CobrokerageMockState {
  return state;
}

export function setMockCobrokerage(partial: Partial<CobrokerageMockState>): void {
  state = { ...state, ...partial };
}

export function buildMockReceivedOffer(
  partial: Partial<ReceivedOffer> & Pick<ReceivedOffer, "offerId">,
): ReceivedOffer {
  return {
    state: "PENDING",
    ownerOfficeName: "정릉부동산",
    region: "서울특별시 성북구",
    categoryName: "아파트",
    dealTypes: ["SALE"],
    scope: "OFFICE",
    shareItems: ["PRICE"],
    offeredAt: new Date(Date.now() - DAY).toISOString(),
    respondBy: new Date(Date.now() + 6 * DAY).toISOString(),
    expiresAt: null,
    canRespond: true,
    ...partial,
  };
}

const isDeputy = () => getMockVisitState().callerRole === "DEPUTY";
const invalid = () => errorResponse(409, "INVALID_TRANSITION", "지금 상태에서 할 수 없습니다.");
const OFFERS = "/api/properties/:propertyId/access-approvals/:approvalId/cobrokerage-offers";
const page = <T>(items: T[]) => ({
  enabled: state.enabled,
  items,
  page: 0,
  size: 25,
  hasNext: false,
});

const NEXT: Record<string, { from: string; to: string }> = {
  accept: { from: "PENDING", to: "ACCEPTED" },
  decline: { from: "PENDING", to: "DECLINED" },
  withdraw: { from: "ACCEPTED", to: "ENDED" },
};

export const visitCobrokerageHandlers = [
  http.get(OFFERS, () =>
    isDeputy() ? mockErrors.forbidden() : HttpResponse.json(page(state.sent)),
  ),

  http.post(OFFERS, ({ params, request }) =>
    withIdempotency(request, `offer-${String(params.approvalId)}`, async () => {
      if (isDeputy()) return mockErrors.forbidden();
      if (!state.enabled) {
        return errorResponse(403, "FEATURE_NOT_OPEN", "열리지 않은 기능입니다.");
      }
      const body = (await request.clone().json()) as {
        granteeOfficeId: number;
        granteeMembershipId: number | null;
        expiresAt: string | null;
        shareItems: string[];
      };
      const offer: SentOffer = {
        offerId: state.nextId++,
        state: "PENDING",
        granteeOfficeName: `사무소 ${body.granteeOfficeId}`,
        scope: body.granteeMembershipId === null ? "OFFICE" : "MEMBER",
        shareItems: body.shareItems,
        offeredByName: "김대표",
        offeredAt: new Date().toISOString(),
        respondBy: new Date(Date.now() + 7 * DAY).toISOString(),
        expiresAt: body.expiresAt,
        respondedAt: null,
      };
      state.sent = [offer, ...state.sent];
      return HttpResponse.json(offer, { status: 201 });
    }),
  ),

  http.post(`${OFFERS}/:offerId/cancel`, ({ params }) => {
    const found = state.sent.find((item) => String(item.offerId) === params.offerId);
    if (!found) return mockErrors.notFound();
    if (found.state !== "PENDING" && found.state !== "CANCELLED") return invalid();
    const next = { ...found, state: "CANCELLED" };
    state.sent = state.sent.map((item) => (item === found ? next : item));
    return HttpResponse.json(next);
  }),

  http.get(`${OFFERS}/:offerId/events`, ({ params }) => {
    const found = state.sent.find((item) => String(item.offerId) === params.offerId);
    if (!found) return mockErrors.notFound();
    return HttpResponse.json({
      items: [
        {
          eventType: "OFFERED",
          side: "OWNER",
          actorName: found.offeredByName,
          occurredAt: found.offeredAt,
        },
      ],
    });
  }),

  http.get("/api/cobrokerage-offers/received", () =>
    isDeputy() ? mockErrors.forbidden() : HttpResponse.json(page(state.received)),
  ),

  http.get("/api/cobrokerage-offers/:offerId/shared-property", ({ params }) => {
    const found = state.received.find((item) => String(item.offerId) === params.offerId);
    if (found?.state !== "ACCEPTED") return mockErrors.notFound();
    return HttpResponse.json({
      offerId: found.offerId,
      propertyId: 950,
      ownerOfficeName: found.ownerOfficeName,
      propertyName: "정릉 두산 아파트",
      propertyAddress: "서울특별시 성북구 보국문로 30",
      categoryName: found.categoryName,
      shareItems: found.shareItems,
      addressDetail: found.shareItems.includes("ADDRESS_DETAIL") ? "101동 502호" : null,
      deals: [
        {
          dealType: "SALE",
          salePrice: found.shareItems.includes("PRICE") ? 850_000_000 : null,
          depositAmount: null,
          monthlyRentAmount: null,
        },
      ],
    });
  }),

  http.post("/api/cobrokerage-offers/:offerId/:answer", ({ params }) => {
    const step = NEXT[String(params.answer)];
    const found = state.received.find((item) => String(item.offerId) === params.offerId);
    if (!step || !found) return mockErrors.notFound();
    if (!found.canRespond) return mockErrors.forbidden();
    if (found.state !== step.from && found.state !== step.to) return invalid();
    const next = { ...found, state: step.to };
    state.received = state.received.map((item) => (item === found ? next : item));
    return HttpResponse.json(next);
  }),
];
