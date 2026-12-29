import { http, HttpResponse } from "msw";
import type { ContactHours, Inquiry } from "@/features/customer/api/inquiry.api";
import type { MatchReason } from "@/features/customer/api/matching.api";
import type { TimelineItem } from "@/features/customer/api/timeline.api";
import type { CustomerDetail } from "@/features/customer/api/wire";
import { errorResponse, mockErrors } from "../error-responses";
import { withIdempotency } from "../idempotency";
import { getMockCustomerState } from "./customer";
import { getMockPropertyState } from "./property";
import { hasMockWorkFeature } from "./work-features";

const NOW = "2026-11-10T09:00:00+09:00";
const NO_HOURS: ContactHours = { windows: [], note: null, updatedAt: null, version: 0 };

type StatusChange = { fromStatus: string; toStatus: string; changedByName: string; at: string };
export type MockInquiry = Inquiry & { customerId: number; history: StatusChange[] };

type ActivityMockState = {
  inquiries: MockInquiry[];
  hours: Record<number, ContactHours>;
  nextId: number;
};

function initialState(): ActivityMockState {
  return { inquiries: [], hours: {}, nextId: 1 };
}

let state = initialState();

export function resetMockCustomerActivity(): void {
  state = initialState();
}

export function getMockCustomerActivity(): ActivityMockState {
  return state;
}

export function setMockCustomerActivity(partial: Partial<ActivityMockState>): void {
  state = { ...state, ...partial };
}

export function buildMockInquiry(
  partial: Partial<MockInquiry> & Pick<MockInquiry, "inquiryId" | "customerId">,
): MockInquiry {
  return {
    role: "DEMAND",
    title: null,
    demandConditionId: null,
    dealType: null,
    propertyId: null,
    propertyName: null,
    status: "INQUIRY",
    statusNote: null,
    statusChangedAt: NOW,
    version: 1,
    history: [],
    ...partial,
  };
}

function findCustomer(id: unknown): CustomerDetail | undefined {
  return getMockCustomerState().customers.find((item) => String(item.customerId) === String(id));
}

function toResponse(inquiry: MockInquiry): Inquiry {
  const response: Partial<MockInquiry> = { ...inquiry };
  delete response.history;
  delete response.customerId;
  return response as Inquiry;
}

const FILTER_KINDS: Record<string, string[]> = {
  CONSULTATION: ["CONSULTATION"],
  VISIT: ["VISIT_STATUS"],
  CONTRACT: ["CONTRACT_STATUS"],
  TASK: ["TASK_CREATED", "TASK_DONE"],
  ASSIGNMENT: ["ASSIGNMENT"],
  CUSTOMER: ["CUSTOMER_CREATED", "CUSTOMER_MERGED"],
};

/** 고객 모의 자료에 있는 상담·방문·계약·업무로 이력을 만든다. */
function timelineOf(customer: CustomerDetail): TimelineItem[] {
  const contracts = [...customer.upcomingContracts, ...customer.pastContracts];
  const items: TimelineItem[] = [
    { kind: "CUSTOMER_CREATED", at: customer.createdAt, sourceId: customer.customerId },
    ...getMockCustomerState()
      .consultations.filter((item) => item.customerId === customer.customerId)
      .map((item) => ({
        kind: "CONSULTATION",
        at: item.occurredAt,
        sourceId: item.consultationId,
        detail: item.content,
        toStatus: item.consultationType,
        actorName: "이중개",
      })),
    ...customer.visits.map((item) => ({
      kind: "VISIT_STATUS",
      at: "2026-11-08T15:00:00+09:00",
      sourceId: item.coordinationId,
      fromStatus: "TIME_COLLECTING",
      toStatus: item.status,
      actorName: "이중개",
    })),
    ...contracts.map((item) => ({
      kind: "CONTRACT_STATUS",
      at: "2026-11-05T11:00:00+09:00",
      sourceId: item.contractId,
      title: item.propertyName,
      toStatus: item.contractStatus,
      actorName: "이중개",
    })),
    ...customer.tasks.map((item) => ({
      kind: "TASK_CREATED",
      at: NOW,
      sourceId: item.taskId,
      title: item.title,
      subjectName: "이중개",
    })),
  ];
  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

type Condition = CustomerDetail["demandConditions"][number];
type Property = ReturnType<typeof getMockPropertyState>["properties"][number];
type Offer = Property["offers"][number];

function rangeReason(
  criterion: string,
  value: number | null | undefined,
  min: number | null,
  max: number | null,
): MatchReason | "MISMATCH" | null {
  if (min === null && max === null) return null;
  if (value === null || value === undefined) return { criterion, result: "CHECK" };
  if ((min !== null && value < min) || (max !== null && value > max)) return "MISMATCH";
  return { criterion, result: "MATCH" };
}

/** 어긋나는 조건이 하나라도 있으면 null이다. 값이 없어 판단할 수 없는 조건은 CHECK로 남긴다. */
function reasonsFor(condition: Condition, property: Property, offer: Offer): MatchReason[] | null {
  if (offer.dealType !== condition.dealType) return null;
  if (condition.categoryId !== null && property.categoryId !== condition.categoryId) return null;
  const reasons = [
    { criterion: "DEAL_TYPE", result: "MATCH" },
    condition.categoryId === null ? null : { criterion: "CATEGORY", result: "MATCH" },
    rangeReason("SALE_PRICE", offer.salePrice, condition.priceMin, condition.priceMax),
    rangeReason("DEPOSIT", offer.depositAmount, condition.depositMin, condition.depositMax),
    rangeReason("MONTHLY_RENT", offer.monthlyRentAmount, condition.rentMin, condition.rentMax),
    rangeReason("AREA", property.exclusiveAreaSqm, condition.areaMin, condition.areaMax),
    regionReason(condition, property),
    condition.moveInDate === null || property.moveInDate
      ? null
      : { criterion: "MOVE_IN", result: "CHECK" },
  ];
  if (reasons.includes("MISMATCH")) return null;
  return reasons.filter((item): item is MatchReason => item !== null && item !== "MISMATCH");
}

function regionReason(condition: Condition, property: Property): MatchReason | "MISMATCH" | null {
  if (condition.regions.length === 0) return null;
  if (!property.address) return { criterion: "REGION", result: "CHECK" };
  const address = property.address;
  return condition.regions.some((item) => address.includes(item.regionName))
    ? { criterion: "REGION", result: "MATCH" }
    : "MISMATCH";
}

const compact = (value: string | null | undefined) =>
  (value ?? "").replace(/\s/gu, "").toLowerCase();

function sentVersion(request: Request): number {
  return Number(request.headers.get("If-Match") ?? 0);
}

export const customerActivityHandlers = [
  http.get("/api/customers/:customerId/timeline", ({ params, request }) => {
    const customer = findCustomer(params.customerId);
    if (!hasMockWorkFeature("customerTimeline") || !customer) return mockErrors.notFound();
    const query = new URL(request.url).searchParams;
    const kinds = query
      .get("types")
      ?.split(",")
      .flatMap((type) => FILTER_KINDS[type] ?? []);
    const size = Number(query.get("size") ?? 25);
    const start = Number(query.get("cursor") ?? 0);
    const rows = timelineOf(customer).filter((item) => !kinds || kinds.includes(item.kind));
    const hasNext = rows.length > start + size;
    return HttpResponse.json({
      customerId: customer.customerId,
      items: rows.slice(start, start + size),
      nextCursor: hasNext ? String(start + size) : null,
      hasNext,
    });
  }),

  http.get("/api/customers/:customerId/inquiries", ({ params }) => {
    const customer = findCustomer(params.customerId);
    if (!hasMockWorkFeature("inquiryStatus") || !customer) return mockErrors.notFound();
    return HttpResponse.json({
      customerId: customer.customerId,
      items: state.inquiries
        .filter((item) => item.customerId === customer.customerId)
        .map(toResponse),
      hasMore: false,
    });
  }),

  http.post("/api/customers/:customerId/inquiries", ({ params, request }) =>
    withIdempotency(request, `inquiry-${String(params.customerId)}`, async () => {
      const customer = findCustomer(params.customerId);
      if (!customer) return mockErrors.notFound();
      if (customer.deletedAt) return errorResponse(409, "CUSTOMER_ARCHIVED", "보관된 고객입니다.");
      const body = (await request.json()) as Partial<Inquiry>;
      const created = buildMockInquiry({
        ...body,
        inquiryId: state.nextId,
        customerId: customer.customerId,
        ...linkedNames(customer, body),
      });
      state = {
        ...state,
        inquiries: [created, ...state.inquiries],
        nextId: state.nextId + 1,
      };
      return HttpResponse.json(toResponse(created), { status: 201 });
    }),
  ),

  http.patch("/api/customers/:customerId/inquiries/:inquiryId", async ({ params, request }) => {
    const customer = findCustomer(params.customerId);
    const current = state.inquiries.find((item) => String(item.inquiryId) === params.inquiryId);
    if (!customer || !current) return mockErrors.notFound();
    if (sentVersion(request) !== current.version) {
      return mockErrors.versionConflict(current.version);
    }
    const body = (await request.json()) as Partial<Inquiry>;
    const merged = { ...current, ...body };
    const isMoved = merged.status !== current.status;
    const updated: MockInquiry = {
      ...merged,
      ...linkedNames(customer, merged),
      version: current.version + 1,
      statusChangedAt: isMoved ? NOW : current.statusChangedAt,
      history: isMoved
        ? [
            {
              fromStatus: current.status,
              toStatus: merged.status,
              changedByName: "이중개",
              at: NOW,
            },
            ...current.history,
          ]
        : current.history,
    };
    state = {
      ...state,
      inquiries: state.inquiries.map((item) => (item === current ? updated : item)),
    };
    return HttpResponse.json(toResponse(updated));
  }),

  http.get("/api/customers/:customerId/inquiries/:inquiryId/history", ({ params }) => {
    const found = state.inquiries.find((item) => String(item.inquiryId) === params.inquiryId);
    return found ? HttpResponse.json({ items: found.history }) : mockErrors.notFound();
  }),

  http.get("/api/customers/:customerId/contact-hours", ({ params }) => {
    const customer = findCustomer(params.customerId);
    if (!hasMockWorkFeature("inquiryStatus") || !customer) return mockErrors.notFound();
    return HttpResponse.json({
      customerId: customer.customerId,
      ...(state.hours[customer.customerId] ?? NO_HOURS),
    });
  }),

  http.put("/api/customers/:customerId/contact-hours", async ({ params, request }) => {
    const customer = findCustomer(params.customerId);
    if (!customer) return mockErrors.notFound();
    const current = state.hours[customer.customerId] ?? NO_HOURS;
    if (sentVersion(request) !== current.version) {
      return mockErrors.versionConflict(current.version);
    }
    const body = (await request.json()) as Pick<ContactHours, "windows" | "note">;
    const saved: ContactHours = { ...body, updatedAt: NOW, version: current.version + 1 };
    state = { ...state, hours: { ...state.hours, [customer.customerId]: saved } };
    return HttpResponse.json({ customerId: customer.customerId, ...saved });
  }),

  http.get("/api/demand-conditions/:conditionId/matching-properties", ({ params }) => {
    if (!hasMockWorkFeature("matchingProperties")) return mockErrors.notFound();
    const condition = getMockCustomerState()
      .customers.flatMap((customer) => customer.demandConditions)
      .find((item) => String(item.conditionId) === params.conditionId);
    if (!condition) return mockErrors.notFound();
    const items = getMockPropertyState()
      .properties.filter((item) => !item.deletedAt && item.registrationStage === "ACTIVE")
      .flatMap((property) =>
        property.offers
          .filter((offer) => offer.status === "AVAILABLE" || offer.status === "NEGOTIATING")
          .flatMap((offer) => {
            const reasons = reasonsFor(condition, property, offer);
            return reasons
              ? [
                  {
                    propertyId: property.propertyId,
                    name: property.name,
                    dealType: offer.dealType,
                    reasons,
                  },
                ]
              : [];
          }),
      );
    return HttpResponse.json({ items, size: 25, hasNext: false, nextCursor: null });
  }),

  http.post("/api/field-search", async ({ request }) => {
    if (!hasMockWorkFeature("fieldSearch")) return mockErrors.notFound();
    const { query } = (await request.json()) as { query: string };
    const text = compact(query);
    if (text.length < 2) {
      return mockErrors.validation([
        { field: "query", code: "TOO_SHORT", message: "두 글자 이상 입력해 주세요." },
      ]);
    }
    const { customers } = getMockCustomerState();
    const properties = getMockPropertyState()
      .properties.filter((item) => !item.deletedAt)
      .filter((item) =>
        [item.name, item.address, item.addressDetail].some((value) =>
          compact(value).includes(text),
        ),
      )
      .slice(0, 10)
      .map((item) => ({
        propertyId: item.propertyId,
        name: item.name,
        address: item.address,
        addressDetail: item.addressDetail,
        people: item.ownerOccupants
          .filter((link) => !link.endDate)
          .map((link) => {
            const customer = customers.find((row) => row.customerId === link.customerId);
            return {
              customerId: link.customerId,
              name: customer?.name ?? link.customerName,
              phone: customer?.phone ?? null,
              role: link.role,
            };
          }),
      }));
    return HttpResponse.json({
      properties,
      moreProperties: false,
      customers: [],
      moreCustomers: false,
      incomplete: false,
    });
  }),
];

/** 문의가 가리키는 희망조건의 거래유형과 매물 이름. 서버는 저장된 연결에서 읽어 응답에 붙인다. */
function linkedNames(customer: CustomerDetail, inquiry: Partial<Inquiry>) {
  return {
    dealType:
      customer.demandConditions.find((item) => item.conditionId === inquiry.demandConditionId)
        ?.dealType ?? null,
    propertyName:
      getMockPropertyState().properties.find((item) => item.propertyId === inquiry.propertyId)
        ?.name ?? null,
  };
}
