import { http, HttpResponse } from "msw";
import type { ContactHours, Inquiry } from "@/features/customer/api/inquiry.api";
import type { ExcludedCandidate, MatchReason } from "@/features/customer/api/matching.api";
import type { TimelineItem } from "@/features/customer/api/timeline.api";
import type { CustomerDetail } from "@/features/customer/api/wire";
import { errorResponse, mockErrors } from "../error-responses";
import { withIdempotency } from "../idempotency";
import { getMockCustomerState } from "./customer";
import { getMockPropertyState } from "./property";
import { getMockWorkState } from "./work";
import { hasMockWorkFeature, unknownContactDetail } from "./work-features";

const NOW = "2026-11-10T09:00:00+09:00";
const INQUIRY_LIMIT = 100;
const NO_HOURS: ContactHours = { windows: [], note: null, updatedAt: null, version: 0 };

type StatusChange = { fromStatus: string; toStatus: string; changedByName: string; at: string };
export type MockInquiry = Inquiry & { customerId: number; history: StatusChange[] };

export type MockExclusion = ExcludedCandidate & { conditionId: number };

type ActivityMockState = {
  exclusions: MockExclusion[];
  inquiries: MockInquiry[];
  hours: Record<number, ContactHours>;
  /** 맞는 고객을 찾는 소속 공인중개사. null이면 모든 희망 조건을 보는 대표다. */
  matchingViewerId: number | null;
  nextId: number;
};

function initialState(): ActivityMockState {
  return { exclusions: [], inquiries: [], hours: {}, matchingViewerId: null, nextId: 1 };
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
  VISIT: ["VISIT_STATUS", "VISIT_APPOINTMENT"],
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
        detail: [...item.content].slice(0, 200).join(""),
        detailTruncated: [...item.content].length > 200,
        contactMethod: item.contactMethod ?? null,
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
      taskKind:
        getMockWorkState().tasks.find((task) => task.taskId === item.taskId)?.taskKind ?? null,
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

function activeExclusion(conditionId: unknown, propertyId: unknown): MockExclusion | undefined {
  return state.exclusions.find(
    (item) =>
      String(item.conditionId) === String(conditionId) &&
      String(item.propertyId) === String(propertyId) &&
      !item.restoredAt,
  );
}

type MatchingRow = { conditionId: number | null; customerId: number; [field: string]: unknown };

/** 이 매물에 맞는 희망 조건을 최근에 등록한 것부터 준다. 담당이 아닌 고객은 번호·이름·전화번호만 준다. */
function matchingCustomersOf(property: Property, includeExcluded: boolean) {
  const open = openOffersOf(property);
  return getMockCustomerState()
    .customers.filter((customer) => !customer.deletedAt)
    .flatMap((customer) => customer.demandConditions.map((condition) => ({ customer, condition })))
    .sort((a, b) => b.condition.conditionId - a.condition.conditionId)
    .flatMap(({ customer, condition }): MatchingRow[] => {
      const reasons = open
        .map((offer) => reasonsFor(condition, property, offer))
        .find((item) => item !== null);
      if (!reasons) return [];
      const found = activeExclusion(condition.conditionId, property.propertyId);
      const isVisible =
        state.matchingViewerId === null || state.matchingViewerId === customer.managingMembershipId;
      if (found && (!includeExcluded || !isVisible)) return [];
      const person = {
        customerId: customer.customerId,
        customerName: customer.name,
        phone: customer.phone,
      };
      if (!isVisible) return [{ ...HIDDEN_DEMAND, ...person, ...exclusionFields(null) }];
      const { categories } = getMockPropertyState();
      return [
        {
          ...condition,
          ...person,
          categoryId: undefined,
          version: undefined,
          categoryName:
            categories.find((item) => item.categoryId === condition.categoryId)?.name ?? null,
          regions: condition.regions.map((item) => item.regionName),
          reasons,
          ...exclusionFields(found),
        },
      ];
    });
}

const HIDDEN_DEMAND = {
  conditionId: null,
  dealType: null,
  categoryName: null,
  priceMin: null,
  priceMax: null,
  depositMin: null,
  depositMax: null,
  rentMin: null,
  rentMax: null,
  areaMin: null,
  areaMax: null,
  moveInDate: null,
  regions: [],
  reasons: [],
};

/** 빼기를 제공하는 서버만 두 칸을 붙인다. 담당이 아닌 고객(null)은 둘 다 null이다. */
function exclusionFields(found: MockExclusion | undefined | null) {
  if (!hasMockWorkFeature("matchExclusion")) return {};
  if (found === null) return { excluded: null, exclusion: null };
  return {
    excluded: found !== undefined,
    exclusion: found
      ? {
          reason: found.reason,
          excludedAt: found.excludedAt,
          excludedByName: found.excludedByName,
        }
      : null,
  };
}

function openOffersOf(property: Property): Offer[] {
  return property.offers.filter(
    (offer) => offer.status === "AVAILABLE" || offer.status === "NEGOTIATING",
  );
}

function unavailableReasonOf(property: Property): string | null {
  if (property.deletedAt) return "ARCHIVED";
  if (property.registrationStage === "DRAFT") return "DRAFT";
  return openOffersOf(property).length === 0 ? "NO_OPEN_OFFER" : null;
}

function notOpen() {
  return errorResponse(403, "FEATURE_NOT_OPEN", "아직 열리지 않은 기능입니다.");
}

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

  http.get("/api/customers/:customerId/inquiries", ({ params, request }) => {
    const customer = findCustomer(params.customerId);
    if (!hasMockWorkFeature("inquiryStatus") || !customer) return mockErrors.notFound();
    const start = Number(new URL(request.url).searchParams.get("cursor") ?? 0);
    const rows = state.inquiries.filter((item) => item.customerId === customer.customerId);
    const end = start + INQUIRY_LIMIT;
    return HttpResponse.json({
      customerId: customer.customerId,
      items: rows.slice(start, end).map(toResponse),
      hasMore: rows.length > end,
      nextCursor: rows.length > end ? String(end) : null,
    });
  }),

  http.post("/api/customers/:customerId/inquiries", ({ params, request }) =>
    withIdempotency(request, `inquiry-${String(params.customerId)}`, async () => {
      const customer = findCustomer(params.customerId);
      if (!hasMockWorkFeature("inquiryStatus")) return notOpen();
      if (!customer) return mockErrors.notFound();
      if (customer.deletedAt) return errorResponse(409, "CUSTOMER_ARCHIVED", "보관된 고객입니다.");
      const body = (await request.json()) as Partial<Inquiry>;
      const unknown = unknownContactDetail(body, "visitMethod");
      if (unknown) return unknown;
      const owned = state.inquiries.filter((item) => item.customerId === customer.customerId);
      if (owned.length >= INQUIRY_LIMIT) {
        return mockErrors.validation([
          { field: "inquiries", code: "OUT_OF_RANGE", message: "범위를 벗어났습니다." },
        ]);
      }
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
    const unknown = unknownContactDetail(body, "visitMethod");
    if (unknown) return unknown;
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
    return found
      ? HttpResponse.json({ items: found.history.slice(0, 50), hasMore: found.history.length > 50 })
      : mockErrors.notFound();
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
    if (!hasMockWorkFeature("inquiryStatus")) return notOpen();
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
    if (!hasMockWorkFeature("recommendationReasons")) return mockErrors.notFound();
    const condition = getMockCustomerState()
      .customers.flatMap((customer) => customer.demandConditions)
      .find((item) => String(item.conditionId) === params.conditionId);
    if (!condition) return mockErrors.notFound();
    const items = getMockPropertyState()
      .properties.filter((item) => !item.deletedAt && item.registrationStage === "ACTIVE")
      .filter((item) => !activeExclusion(condition.conditionId, item.propertyId))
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
                    ...(hasMockWorkFeature("matchExclusion")
                      ? { excluded: false, exclusion: null }
                      : {}),
                  },
                ]
              : [];
          }),
      );
    return HttpResponse.json({ items, size: 25, hasNext: false, nextCursor: null });
  }),

  http.get("/api/properties/:propertyId/matching-customers", ({ params, request }) => {
    if (!hasMockWorkFeature("recommendationReasons")) return mockErrors.notFound();
    const property = getMockPropertyState().properties.find(
      (item) => String(item.propertyId) === params.propertyId,
    );
    if (!property) return mockErrors.notFound();
    const query = new URL(request.url).searchParams;
    const size = Number(query.get("size") ?? 25);
    const start = Number(query.get("cursor") ?? 0);
    const unavailableReason = unavailableReasonOf(property);
    const rows = unavailableReason
      ? []
      : matchingCustomersOf(property, query.get("includeExcluded") === "true");
    const hasNext = rows.length > start + size;
    // 담당이 아닌 고객은 맞는 조건이 여러 개여도 한 응답 안에서 한 번만 준다.
    const shown = new Set<number>();
    const items = rows.slice(start, start + size).filter((item) => {
      if (item.conditionId !== null) return true;
      if (shown.has(item.customerId)) return false;
      shown.add(item.customerId);
      return true;
    });
    return HttpResponse.json({
      items,
      size,
      hasNext,
      nextCursor: hasNext ? String(start + size) : null,
      unavailableReason,
    });
  }),

  http.get("/api/demand-conditions/:conditionId/excluded-properties", ({ params, request }) => {
    if (!hasMockWorkFeature("matchExclusion")) return mockErrors.notFound();
    const query = new URL(request.url).searchParams;
    const start = Number(query.get("cursor") ?? 0);
    const size = Number(query.get("size") ?? 25);
    const rows = state.exclusions.filter((item) => String(item.conditionId) === params.conditionId);
    return HttpResponse.json({
      items: rows.slice(start, start + size),
      size,
      hasNext: rows.length > start + size,
      nextCursor: rows.length > start + size ? String(start + size) : null,
    });
  }),

  http.put(
    "/api/demand-conditions/:conditionId/excluded-properties/:propertyId",
    async ({ params, request }) => {
      if (!hasMockWorkFeature("matchExclusion")) return mockErrors.notFound();
      const { reason = null } = (await request.json()) as { reason?: string | null };
      const property = getMockPropertyState().properties.find(
        (item) => String(item.propertyId) === params.propertyId,
      );
      if (!property) return mockErrors.notFound();
      let exclusion = activeExclusion(params.conditionId, params.propertyId);
      if (!exclusion) {
        exclusion = {
          conditionId: Number(params.conditionId),
          propertyId: property.propertyId,
          propertyName: property.name,
          reason,
          excludedAt: NOW,
          excludedByName: "이중개",
          restoredAt: null,
          restoredByName: null,
        };
        state = { ...state, exclusions: [exclusion, ...state.exclusions] };
      }
      return HttpResponse.json({
        conditionId: exclusion.conditionId,
        propertyId: exclusion.propertyId,
        excluded: true,
        exclusion: {
          reason: exclusion.reason,
          excludedAt: exclusion.excludedAt,
          excludedByName: exclusion.excludedByName,
        },
      });
    },
  ),

  http.delete(
    "/api/demand-conditions/:conditionId/excluded-properties/:propertyId",
    ({ params }) => {
      if (!hasMockWorkFeature("matchExclusion")) return mockErrors.notFound();
      const current = activeExclusion(params.conditionId, params.propertyId);
      state = {
        ...state,
        exclusions: state.exclusions.map((item) =>
          item === current ? { ...item, restoredAt: NOW, restoredByName: "김대표" } : item,
        ),
      };
      return HttpResponse.json({
        conditionId: Number(params.conditionId),
        propertyId: Number(params.propertyId),
        excluded: false,
        exclusion: null,
      });
    },
  ),

  http.post("/api/field-search", async ({ request }) => {
    if (!hasMockWorkFeature("propertyFieldSearch")) return mockErrors.notFound();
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
