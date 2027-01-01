import { http, HttpResponse } from "msw";
import type { CustomerListResponse } from "@/lib/api/contracts/customer.schema";
import type {
  Consultation,
  CustomerDetail as CustomerDetailResponse,
} from "@/features/customer/api/wire";
import type { CustomerFilterParams } from "@/features/customer/api/customer.api";
import { errorResponse, mockErrors } from "../error-responses";
import { mockCountJobHandlers, resetMockCountJobs } from "../count-jobs";
import { resetMockIdempotency, withIdempotency } from "../idempotency";
import { mockSearchUrl } from "../search-request";
import { mockForwardSlice, mockSliceResponse } from "../slice-cursor";
import { getMockPropertyState, setMockPropertyState } from "./property";
import { unknownContactDetail } from "./work-features";

const NOW = "2026-11-10T09:00:00+09:00";

type RevisionItem = {
  previousConsultationType: "FIRST_INQUIRY" | "FOLLOWUP";
  previousContent: string;
  previousOccurredAt: string;
  previousContactMethod?: string | null;
  correctedBy: string;
  correctedAt: string;
  correctionReason: string;
};

export type CustomerMockState = {
  customers: CustomerDetailResponse[];
  consultations: Array<Consultation & { customerId: number }>;
  revisions: Record<number, RevisionItem[]>;
  nextId: number;
};

export function buildMockCustomer(
  partial: Partial<CustomerDetailResponse> & Pick<CustomerDetailResponse, "customerId" | "name">,
): CustomerDetailResponse {
  return {
    consultations: [],
    currentOwnedOccupied: [],
    pastContracts: [],
    relatedProperties: [],
    tasks: [],
    upcomingContracts: [],
    visits: [],
    isCorporation: false,
    managingMembershipId: 2,
    phone: "010-1234-5678",
    secondaryPhone: null,
    email: null,
    memo: null,
    dataSource: "방문상담",
    processingBasis: "CONSENT",
    dataPurpose: "매물 상담 및 계약 관리",
    retentionUntil: "2029-11-10",
    deletedAt: null,
    roles: ["DEMAND"],
    deletable: false,
    status: "ACTIVE",
    mergedIntoCustomerId: null,
    demandConditions: [],
    createdAt: NOW,
    updatedAt: NOW,
    officeId: 12,
    version: 1,
    ...partial,
  };
}

function initialState(): CustomerMockState {
  const consultation = (
    id: number,
    customerId: number,
    type: "FIRST_INQUIRY" | "FOLLOWUP",
    content: string,
    revisionCount = 0,
  ) => ({
    consultationId: id,
    customerId,
    consultationType: type,
    occurredAt: "2026-11-01T14:00:00+09:00",
    content,
    authorMembershipId: 2,
    authorName: "이중개",
    revisionCount,
    officeId: 12,
    version: 1,
  });
  const detailConsultation = (item: ReturnType<typeof consultation>) => ({
    consultationId: item.consultationId,
    consultationType: item.consultationType,
    occurredAt: item.occurredAt,
    content: item.content,
    authorMembershipId: item.authorMembershipId,
    authorName: item.authorName,
    revisionCount: item.revisionCount,
  });
  const c1 = consultation(1, 301, "FIRST_INQUIRY", "역세권 원룸을 찾는다고 문의했다.", 1);
  const c2 = consultation(2, 301, "FOLLOWUP", "예산을 다시 확인했다.");
  const c3 = consultation(3, 302, "FIRST_INQUIRY", "전세 문의");
  return {
    customers: [
      buildMockCustomer({
        customerId: 301,
        name: "김수요",
        roles: ["DEMAND", "OWNER"],
        consultations: [detailConsultation(c1), detailConsultation(c2)],
        relatedProperties: [
          {
            propertyId: 501,
            propertyName: "국민대 앞 아파트",
            role: "OWNER",
            startDate: "2024-01-01",
            endDate: null,
            linkId: 41,
            interestId: null,
            note: null,
          },
          {
            propertyId: 502,
            propertyName: "정릉 상가",
            role: "INTEREST",
            startDate: "2026-10-01",
            endDate: null,
            linkId: null,
            interestId: 61,
            note: "가격 협의 가능",
          },
        ],
        demandConditions: [
          {
            conditionId: 81,
            dealType: "MONTHLY",
            categoryId: 6,
            priceMin: null,
            priceMax: null,
            depositMin: 10_000_000,
            depositMax: 30_000_000,
            rentMin: null,
            rentMax: 1_000_000,
            areaMin: 40,
            areaMax: 80,
            moveInDate: "2026-12-01",
            regions: [{ regionId: 1, regionName: "성북구" }],
            version: 1,
          },
        ],
        upcomingContracts: [
          {
            contractId: 7,
            propertyId: 501,
            propertyName: "국민대 앞 아파트",
            dealType: "JEONSE",
            contractStatus: "DRAFT",
            signedDate: "2026-12-01",
            leaseStartDate: null,
            leaseEndDate: null,
          },
        ],
        pastContracts: [
          {
            contractId: 6,
            propertyId: 504,
            propertyName: "길음역 오피스텔",
            dealType: "MONTHLY",
            contractStatus: "DRAFT",
            signedDate: null,
            leaseStartDate: "2024-11-01",
            leaseEndDate: "2026-10-31",
          },
        ],
        visits: [
          {
            coordinationId: 9,
            status: "CONFIRMED",
            periodStartDate: "2026-11-12",
            periodEndDate: "2026-11-14",
            candidatePropertyCount: 3,
          },
        ],
        tasks: [{ taskId: 4, title: "계약서 초안 확인", dueDate: "2026-11-15", status: "TODO" }],
        createdAt: "2026-10-01T09:00:00+09:00",
      }),
      buildMockCustomer({
        customerId: 302,
        name: "김수요",
        phone: "010-1234-5678",
        memo: "중복 등록",
        managingMembershipId: 1,
        consultations: [detailConsultation(c3)],
        createdAt: "2026-10-05T09:00:00+09:00",
        deletable: true,
      }),
      buildMockCustomer({
        customerId: 303,
        name: "박법인",
        isCorporation: true,
        roles: ["OWNER"],
        phone: "02-123-4567",
        createdAt: "2026-10-06T09:00:00+09:00",
      }),
    ],
    consultations: [c1, c2, c3],
    revisions: {
      1: [
        {
          previousConsultationType: "FOLLOWUP",
          previousContent: "문의 내용",
          previousOccurredAt: "2026-11-01T13:00:00+09:00",
          correctedBy: "이중개",
          correctedAt: "2026-11-02T09:00:00+09:00",
          correctionReason: "유형 오입력 정정",
        },
      ],
    },
    nextId: 900,
  };
}

let state = initialState();

export function resetMockCustomerState(): void {
  state = initialState();
  resetMockIdempotency();
  resetMockCountJobs();
}

export function getMockCustomerState(): CustomerMockState {
  return state;
}

export function setMockCustomerState(partial: Partial<CustomerMockState>): void {
  state = { ...state, ...partial };
}

function paged<T>(items: T[], url: URL) {
  const page = Number(url.searchParams.get("page") ?? 0);
  const size = Number(url.searchParams.get("size") ?? 25);
  return {
    items: items.slice(page * size, page * size + size),
    page,
    size,
    totalElements: items.length,
  };
}

function toListItem(customer: CustomerDetailResponse): CustomerListResponse["items"][number] {
  return {
    customerId: customer.customerId,
    name: customer.name,
    isCorporation: customer.isCorporation,
    phone: customer.phone,
    roles: customer.roles,
    deletedAt: customer.deletedAt,
    updatedAt: customer.updatedAt,
    officeId: customer.officeId,
    createdAt: customer.createdAt,
    version: customer.version,
  };
}

function findCustomer(id: string | readonly string[] | undefined) {
  return state.customers.find((item) => String(item.customerId) === String(id));
}

function replaceCustomer(next: CustomerDetailResponse) {
  state.customers = state.customers.map((item) =>
    item.customerId === next.customerId ? next : item,
  );
  return next;
}

/** 희망조건 항목의 version은 백엔드처럼 고객 집계 버전을 그대로 쓴다. */
export function bumpMockCustomer(
  customer: CustomerDetailResponse,
  changes: Partial<CustomerDetailResponse>,
) {
  const version = customer.version + 1;
  const demandConditions = (changes.demandConditions ?? customer.demandConditions).map((item) => ({
    ...item,
    version,
  }));
  return replaceCustomer({
    ...customer,
    ...changes,
    demandConditions,
    updatedAt: NOW,
    version,
  });
}

/** 백엔드는 수정 요청에 If-Match가 없으면 400, 버전이 다르면 409를 돌려준다. */
function versionProblem(request: Request, version: number): Response | null {
  const header = request.headers.get("If-Match");
  if (header === null) {
    return mockErrors.validation([
      { field: "If-Match", code: "REQUIRED", message: "버전 정보가 필요합니다." },
    ]);
  }
  return Number(header) === version ? null : mockErrors.versionConflict(version);
}

const SENSITIVE = /\d{6}-?[1-4]\d{6}/;

function hasSensitive(body: Record<string, unknown>): boolean {
  return Object.values(body).some((value) => typeof value === "string" && SENSITIVE.test(value));
}

export function filteredCustomers(url: URL) {
  const role = url.searchParams.get("role");
  const keyword = url.searchParams.get("keyword");
  const archived = url.searchParams.get("archived") === "true";
  return state.customers.filter((item) => {
    if (item.status === "MERGED") return false;
    if (Boolean(item.deletedAt) !== archived) return false;
    if (role && !item.roles.includes(role)) return false;
    if (keyword && !`${item.name}${item.phone ?? ""}`.includes(keyword)) return false;
    return true;
  });
}

function duplicateCustomerResponse(name: string | null, phone: string | null) {
  if (!name || !phone) {
    return mockErrors.validation([{ field: "name", message: "이름과 연락처가 필요합니다." }]);
  }
  const items = state.customers
    .filter((item) => item.status !== "MERGED" && item.name === name && item.phone === phone)
    .map((item) => ({
      customerId: item.customerId,
      name: item.name,
      isCorporation: item.isCorporation,
      phone: item.phone ?? null,
      roles: item.roles,
      deletedAt: item.deletedAt ?? null,
      managingMembershipId: item.managingMembershipId,
    }));
  return HttpResponse.json({ items });
}

export const customerHandlers = [
  http.get("/api/customers", ({ request }) => {
    const url = new URL(request.url);
    return HttpResponse.json(paged(filteredCustomers(url).map(toListItem), url));
  }),
  http.post("/api/customers/search", async ({ request }) => {
    const url = await mockSearchUrl(request);
    return HttpResponse.json(paged(filteredCustomers(url).map(toListItem), url));
  }),

  http.post("/api/customers/slice", async ({ request }) => {
    const url = await mockSearchUrl(request);
    return mockSliceResponse(filteredCustomers(url).map(toListItem), {
      page: url.searchParams.has("page") ? Number(url.searchParams.get("page")) : undefined,
      size: Number(url.searchParams.get("size") ?? 25),
      cursor: url.searchParams.get("cursor") ?? undefined,
      edge: url.searchParams.get("edge") ?? undefined,
    });
  }),

  http.post("/api/customers/filter", async ({ request }) => {
    const { criteria, cursor, size } = (await request.json()) as CustomerFilterParams;
    const url = new URL(request.url);
    if (criteria.role) url.searchParams.set("role", criteria.role);
    if (criteria.keyword) url.searchParams.set("keyword", criteria.keyword);
    if (criteria.archived) url.searchParams.set("archived", "true");
    const { managingMembershipId, dealType, categoryId, region, budgetMin, budgetMax } = criteria;
    const hasDemand = [dealType, categoryId, region, budgetMin, budgetMax].some(
      (value) => value !== undefined,
    );
    const rows = filteredCustomers(url)
      .filter((item) => !managingMembershipId || item.managingMembershipId === managingMembershipId)
      .filter(
        (item) =>
          !hasDemand ||
          item.demandConditions.some((condition) => {
            const isSale = condition.dealType === "SALE";
            const low = (isSale ? condition.priceMin : condition.depositMin) ?? 0;
            const high = (isSale ? condition.priceMax : condition.depositMax) ?? Infinity;
            return (
              (!dealType || condition.dealType === dealType) &&
              (!categoryId || condition.categoryId === categoryId) &&
              (!region || condition.regions.some((item) => item.regionName.includes(region))) &&
              low <= (budgetMax ?? Infinity) &&
              high >= (budgetMin ?? 0)
            );
          }),
      )
      .map((item) => {
        const { isCorporation, ...row } = toListItem(item);
        return {
          ...row,
          corporation: isCorporation,
          managingMembershipId: item.managingMembershipId,
          managingMemberName: "이중개",
        };
      });
    const isEmpty = rows.length === 0 && !cursor;
    return mockForwardSlice(rows, cursor, size, {
      partial: false,
      emptyReason: !isEmpty ? null : state.customers.length === 0 ? "NO_CUSTOMERS" : "NO_MATCH",
    });
  }),

  http.post("/api/customers/count", async ({ request }) => {
    const { limit } = (await request.clone().json()) as { limit?: number };
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 10_000)) {
      return mockErrors.validation([
        { field: "limit", message: "건수 상한은 1부터 10,000까지입니다." },
      ]);
    }
    const url = await mockSearchUrl(request);
    const total = filteredCustomers(url).length;
    // 서버처럼 상한을 보내지 않아도 1만 건까지만 세고, 넘으면 상한과 capped를 돌려준다(고객은 조건이 없어도 같다).
    const appliedLimit = limit ?? 10_000;
    const capped = total > appliedLimit;
    return HttpResponse.json({
      totalElements: capped ? appliedLimit : total,
      capped,
      cappedAt: appliedLimit,
      countedAt: new Date().toISOString(),
    });
  }),

  ...mockCountJobHandlers("customers", async (request) => {
    const url = await mockSearchUrl(request);
    return filteredCustomers(url).length;
  }),

  http.get("/api/customers/duplicate-candidates", ({ request }) => {
    const { searchParams } = new URL(request.url);
    return duplicateCustomerResponse(searchParams.get("name"), searchParams.get("phone"));
  }),
  http.post("/api/customers/duplicate-candidates", async ({ request }) => {
    const { name, phone } = (await request.json()) as { name: string; phone: string };
    return duplicateCustomerResponse(name, phone);
  }),

  http.post("/api/customers/merge", async ({ request }) => {
    const body = (await request.json()) as {
      primaryCustomerId: number;
      mergedCustomerId: number;
      keepFirstInquiryId?: number;
      mergedCustomerVersion: number;
      fieldChoices?: Record<string, "PRIMARY" | "MERGED">;
    };
    const primary = state.customers.find((item) => item.customerId === body.primaryCustomerId);
    const merged = state.customers.find((item) => item.customerId === body.mergedCustomerId);
    if (!primary || !merged) return mockErrors.notFound();
    if (primary.status === "MERGED" || merged.status === "MERGED") {
      return errorResponse(409, "INVALID_TRANSITION", "이미 병합되었습니다.");
    }
    if (primary.status === "ARCHIVED" || merged.status === "ARCHIVED") {
      return errorResponse(409, "CUSTOMER_ARCHIVED", "보관된 고객입니다.");
    }
    const mergeVersionProblem = versionProblem(request, primary.version);
    if (mergeVersionProblem) return mergeVersionProblem;
    if (merged.version !== body.mergedCustomerVersion) {
      return mockErrors.versionConflict(primary.version);
    }
    const choices = body.fieldChoices ?? {};
    const picked: Partial<CustomerDetailResponse> = {};
    for (const [field, side] of Object.entries(choices)) {
      if (side === "MERGED") {
        Object.assign(picked, { [field]: (merged as Record<string, unknown>)[field] });
      }
    }
    bumpMockCustomer(primary, picked);
    replaceCustomer({
      ...merged,
      status: "MERGED",
      mergedIntoCustomerId: primary.customerId,
      version: merged.version + 1,
    });
    return HttpResponse.json({
      primaryCustomerId: primary.customerId,
      mergedCustomerId: merged.customerId,
      mergedAt: NOW,
      version: primary.version + 1,
    });
  }),

  http.post("/api/customers", ({ request }) =>
    withIdempotency(request, "customer", async () => {
      const body = (await request.json()) as Record<string, unknown> & { name: string };
      if (hasSensitive(body)) {
        return errorResponse(400, "SENSITIVE_DATA_DETECTED", "민감정보가 감지되었습니다.");
      }
      const created = buildMockCustomer({
        ...(body as Partial<CustomerDetailResponse>),
        customerId: state.nextId++,
        name: body.name,
        roles: ["OTHER"],
        deletable: true,
      });
      state.customers = [created, ...state.customers];
      return HttpResponse.json(
        {
          customerId: created.customerId,
          deletedAt: null,
          officeId: 12,
          createdAt: NOW,
          updatedAt: NOW,
          version: 1,
          processingBasis: created.processingBasis,
        },
        { status: 201 },
      );
    }),
  ),

  http.get("/api/customers/:customerId", ({ params }) => {
    const customer = findCustomer(params.customerId);
    if (!customer) return mockErrors.notFound();
    if (customer.status === "MERGED") {
      return HttpResponse.json({
        ...customer,
        consultations: [],
        relatedProperties: [],
        upcomingContracts: [],
        pastContracts: [],
        visits: [],
        tasks: [],
        demandConditions: [],
        deletable: false,
      });
    }
    return HttpResponse.json(customer);
  }),

  http.patch("/api/customers/:customerId", async ({ params, request }) => {
    const customer = findCustomer(params.customerId);
    if (!customer) return mockErrors.notFound();
    if (customer.status === "MERGED") {
      return errorResponse(409, "INVALID_TRANSITION", "병합된 고객입니다.");
    }
    if (customer.deletedAt) return errorResponse(409, "CUSTOMER_ARCHIVED", "보관된 고객입니다.");
    const customerVersionProblem = versionProblem(request, customer.version);
    if (customerVersionProblem) return customerVersionProblem;
    const body = (await request.json()) as Record<string, unknown>;
    if (hasSensitive(body)) {
      return errorResponse(400, "SENSITIVE_DATA_DETECTED", "민감정보가 감지되었습니다.");
    }
    return HttpResponse.json(bumpMockCustomer(customer, body as Partial<CustomerDetailResponse>));
  }),

  http.delete("/api/customers/:customerId", ({ params }) => {
    const customer = findCustomer(params.customerId);
    if (!customer) return mockErrors.notFound();
    if (customer.deletable) {
      state.customers = state.customers.filter((item) => item !== customer);
    } else {
      bumpMockCustomer(customer, { deletedAt: NOW, status: "ARCHIVED" });
    }
    return new HttpResponse(null, { status: 204 });
  }),

  http.post("/api/customers/:customerId/restore", ({ params }) => {
    const customer = findCustomer(params.customerId);
    if (!customer) return mockErrors.notFound();
    if (!customer.deletedAt) {
      return errorResponse(409, "CUSTOMER_NOT_ARCHIVED", "보관된 고객이 아닙니다.");
    }
    return HttpResponse.json(bumpMockCustomer(customer, { deletedAt: null, status: "ACTIVE" }));
  }),

  http.get("/api/customers/:customerId/consultations", ({ params }) => {
    const customer = findCustomer(params.customerId);
    if (!customer) return mockErrors.notFound();
    const items = state.consultations
      .filter((item) => item.customerId === customer.customerId)
      .map(({ customerId, ...rest }) => {
        void customerId;
        return rest;
      });
    return HttpResponse.json({ items });
  }),

  http.post("/api/customers/:customerId/consultations", async ({ params, request }) => {
    const customer = findCustomer(params.customerId);
    if (!customer) return mockErrors.notFound();
    const body = (await request.json()) as {
      occurredAt: string;
      content: string;
      consultationType: "FIRST_INQUIRY" | "FOLLOWUP";
      contactMethod?: string | null;
    };
    const unknown = unknownContactDetail(body, "contactMethod");
    if (unknown) return unknown;
    if ("authorMembershipId" in body) {
      return errorResponse(400, "INVALID_REQUEST", "작성자는 입력할 수 없습니다.");
    }
    const hasFirst = state.consultations.some(
      (item) =>
        item.customerId === customer.customerId && item.consultationType === "FIRST_INQUIRY",
    );
    if (body.consultationType === "FIRST_INQUIRY" && hasFirst) {
      return errorResponse(409, "FIRST_INQUIRY_ALREADY_EXISTS", "최초문의가 이미 있습니다.");
    }
    const created = {
      consultationId: state.nextId++,
      customerId: customer.customerId,
      consultationType: body.consultationType,
      occurredAt: body.occurredAt,
      content: body.content,
      contactMethod: body.contactMethod ?? null,
      authorMembershipId: 2,
      authorName: "이중개",
      revisionCount: 0,
      officeId: 12,
      version: 1,
    };
    state.consultations = [...state.consultations, created];
    return HttpResponse.json(
      {
        consultationId: created.consultationId,
        customerId: created.customerId,
        occurredAt: created.occurredAt,
        authorMembershipId: 2,
        content: created.content,
        consultationType: created.consultationType,
        createdAt: NOW,
        updatedAt: NOW,
        version: 1,
        officeId: 12,
      },
      { status: 201 },
    );
  }),

  http.patch("/api/customer-consultations/:consultationId", async ({ params, request }) => {
    const target = state.consultations.find(
      (item) => String(item.consultationId) === params.consultationId,
    );
    if (!target) return mockErrors.notFound();
    const consultationVersionProblem = versionProblem(request, target.version);
    if (consultationVersionProblem) return consultationVersionProblem;
    const body = (await request.json()) as {
      occurredAt?: string;
      content?: string;
      consultationType?: "FIRST_INQUIRY" | "FOLLOWUP";
      correctionReason: string;
      contactMethod?: string | null;
    };
    const unknown = unknownContactDetail(body, "contactMethod");
    if (unknown) return unknown;
    if (
      body.consultationType === "FIRST_INQUIRY" &&
      state.consultations.some(
        (item) =>
          item !== target &&
          item.customerId === target.customerId &&
          item.consultationType === "FIRST_INQUIRY",
      )
    ) {
      return errorResponse(409, "FIRST_INQUIRY_ALREADY_EXISTS", "최초문의가 이미 있습니다.");
    }
    state.revisions[target.consultationId] = [
      ...(state.revisions[target.consultationId] ?? []),
      {
        previousConsultationType: target.consultationType as "FIRST_INQUIRY" | "FOLLOWUP",
        previousContent: target.content,
        previousOccurredAt: target.occurredAt,
        previousContactMethod: target.contactMethod ?? null,
        correctedBy: "이중개",
        correctedAt: NOW,
        correctionReason: body.correctionReason,
      },
    ];
    const updated = {
      ...target,
      occurredAt: body.occurredAt ?? target.occurredAt,
      content: body.content ?? target.content,
      contactMethod: body.contactMethod === undefined ? target.contactMethod : body.contactMethod,
      consultationType: body.consultationType ?? target.consultationType,
      revisionCount: target.revisionCount + 1,
      version: target.version + 1,
    };
    state.consultations = state.consultations.map((item) => (item === target ? updated : item));
    return HttpResponse.json({
      consultationId: updated.consultationId,
      customerId: updated.customerId,
      occurredAt: updated.occurredAt,
      authorMembershipId: 2,
      content: updated.content,
      consultationType: updated.consultationType,
      createdAt: NOW,
      updatedAt: NOW,
      version: updated.version,
      officeId: 12,
    });
  }),

  http.get("/api/customer-consultations/:consultationId/revisions", ({ params }) =>
    HttpResponse.json({ items: state.revisions[Number(params.consultationId)] ?? [] }),
  ),

  http.post("/api/customers/:customerId/property-interests", async ({ params, request }) => {
    const customer = findCustomer(params.customerId);
    if (!customer) return mockErrors.notFound();
    const body = (await request.json()) as {
      propertyId: number;
      startDate: string;
      endDate?: string | null;
      note?: string | null;
    };
    if (body.endDate && body.endDate < body.startDate) {
      return errorResponse(400, "INVALID_RANGE", "종료일이 시작일보다 빠릅니다.");
    }
    const interestId = state.nextId++;
    const saved = bumpMockCustomer(customer, {
      relatedProperties: [
        ...customer.relatedProperties,
        {
          propertyId: body.propertyId,
          propertyName: `매물 ${body.propertyId}`,
          role: "INTEREST",
          startDate: body.startDate,
          endDate: body.endDate ?? null,
          linkId: null,
          interestId,
          note: body.note ?? null,
        },
      ],
    });
    return HttpResponse.json(
      {
        interestId,
        officeId: 12,
        customerId: customer.customerId,
        propertyId: body.propertyId,
        startDate: body.startDate,
        endDate: body.endDate ?? null,
        note: body.note ?? null,
        createdAt: NOW,
        updatedAt: NOW,
        version: saved.version,
      },
      { status: 201 },
    );
  }),

  http.patch("/api/customer-property-interests/:interestId", async ({ params, request }) => {
    const owner = state.customers.find((customer) =>
      customer.relatedProperties.some((item) => String(item.interestId) === params.interestId),
    );
    const interest = owner?.relatedProperties.find(
      (item) => String(item.interestId) === params.interestId,
    );
    if (!owner || !interest) return mockErrors.notFound();
    const interestVersionProblem = versionProblem(request, owner.version);
    if (interestVersionProblem) return interestVersionProblem;
    const body = (await request.json()) as { endDate?: string | null; note?: string | null };
    const endDate = body.endDate === undefined ? interest.endDate : body.endDate;
    if (endDate && endDate < interest.startDate) {
      return errorResponse(400, "INVALID_RANGE", "종료일이 시작일보다 빠릅니다.");
    }
    const updated = {
      ...interest,
      endDate,
      note: body.note === undefined ? interest.note : body.note,
    };
    bumpMockCustomer(owner, {
      relatedProperties: owner.relatedProperties.map((item) =>
        item === interest ? updated : item,
      ),
    });
    return HttpResponse.json({
      interestId: updated.interestId,
      officeId: 12,
      customerId: owner.customerId,
      propertyId: updated.propertyId,
      startDate: updated.startDate,
      endDate: updated.endDate,
      note: updated.note,
      createdAt: NOW,
      updatedAt: NOW,
      version: owner.version + 1,
    });
  }),

  http.post("/api/properties/:propertyId/owner-occupants", async ({ params, request }) => {
    const body = (await request.json()) as {
      customerId: number;
      role: "OWNER" | "OCCUPANT";
      startDate: string;
    };
    const customer = state.customers.find((item) => item.customerId === body.customerId);
    if (!customer) return mockErrors.notFound();
    const linkId = state.nextId++;
    const saved = bumpMockCustomer(customer, {
      relatedProperties: [
        ...customer.relatedProperties,
        {
          propertyId: Number(params.propertyId),
          propertyName: `매물 ${params.propertyId}`,
          role: body.role,
          startDate: body.startDate,
          endDate: null,
          linkId,
          interestId: null,
          note: null,
        },
      ],
    });
    setMockPropertyState({
      properties: getMockPropertyState().properties.map((property) =>
        String(property.propertyId) === params.propertyId
          ? {
              ...property,
              ownerOccupants: [
                ...property.ownerOccupants,
                {
                  linkId,
                  customerId: body.customerId,
                  customerName: customer.name,
                  role: body.role,
                  startDate: body.startDate,
                  endDate: null,
                },
              ],
            }
          : property,
      ),
    });
    return HttpResponse.json(
      {
        linkId,
        officeId: 12,
        propertyId: Number(params.propertyId),
        customerId: body.customerId,
        role: body.role,
        startDate: body.startDate,
        endDate: null,
        confirmedByMembershipId: 2,
        confirmedAt: NOW,
        createdAt: NOW,
        updatedAt: NOW,
        version: saved.version,
      },
      { status: 201 },
    );
  }),

  http.patch("/api/owner-occupants/:linkId", async ({ params, request }) => {
    const owner = state.customers.find((customer) =>
      customer.relatedProperties.some((item) => String(item.linkId) === params.linkId),
    );
    const link = owner?.relatedProperties.find((item) => String(item.linkId) === params.linkId);
    if (!owner || !link) return mockErrors.notFound();
    const linkVersionProblem = versionProblem(request, owner.version);
    if (linkVersionProblem) return linkVersionProblem;
    const body = (await request.json()) as { endDate?: string | null };
    if (body.endDate && body.endDate < link.startDate) {
      return errorResponse(400, "INVALID_RANGE", "종료일이 시작일보다 빠릅니다.");
    }
    const updated = { ...link, endDate: body.endDate ?? null };
    const nextOwner = bumpMockCustomer(owner, {
      relatedProperties: owner.relatedProperties.map((item) => (item === link ? updated : item)),
    });
    return HttpResponse.json({
      linkId: updated.linkId ?? 0,
      officeId: 12,
      propertyId: updated.propertyId,
      customerId: owner.customerId,
      role: updated.role === "INTEREST" ? "OWNER" : updated.role,
      startDate: updated.startDate,
      endDate: updated.endDate,
      confirmedByMembershipId: null,
      confirmedAt: null,
      createdAt: NOW,
      updatedAt: NOW,
      version: nextOwner.version,
    });
  }),

  http.post("/api/customers/:customerId/demand-conditions", async ({ params, request }) => {
    const customer = findCustomer(params.customerId);
    if (!customer) return mockErrors.notFound();
    const body = (await request.json()) as Record<string, unknown> & {
      dealType: "SALE" | "JEONSE" | "MONTHLY";
      regions?: string[] | null;
    };
    const rangeError = findRangeError(body);
    if (rangeError) return rangeError;
    const conditionId = state.nextId++;
    const regions = (body.regions ?? []).map((regionName, index) => ({
      regionId: index + 1,
      regionName,
    }));
    const condition = {
      conditionId,
      dealType: body.dealType,
      categoryId: (body.categoryId as number | null | undefined) ?? null,
      priceMin: (body.priceMin as number | null | undefined) ?? null,
      priceMax: (body.priceMax as number | null | undefined) ?? null,
      depositMin: (body.depositMin as number | null | undefined) ?? null,
      depositMax: (body.depositMax as number | null | undefined) ?? null,
      rentMin: (body.rentMin as number | null | undefined) ?? null,
      rentMax: (body.rentMax as number | null | undefined) ?? null,
      areaMin: (body.areaMin as number | null | undefined) ?? null,
      areaMax: (body.areaMax as number | null | undefined) ?? null,
      moveInDate: (body.moveInDate as string | null | undefined) ?? null,
      regions,
      version: 1,
    };
    const savedCustomer = bumpMockCustomer(customer, {
      demandConditions: [...customer.demandConditions, condition],
      roles: customer.roles.includes("DEMAND") ? customer.roles : [...customer.roles, "DEMAND"],
    });
    return HttpResponse.json(
      {
        ...condition,
        version: savedCustomer.version,
        customerId: customer.customerId,
        createdAt: NOW,
        officeId: 12,
        updatedAt: NOW,
        regions: regions.map((item) => ({ ...item, demandConditionId: conditionId })),
      },
      { status: 201 },
    );
  }),

  http.patch("/api/demand-conditions/:conditionId", async ({ params, request }) => {
    const owner = state.customers.find((customer) =>
      customer.demandConditions.some((item) => String(item.conditionId) === params.conditionId),
    );
    const condition = owner?.demandConditions.find(
      (item) => String(item.conditionId) === params.conditionId,
    );
    if (!owner || !condition) return mockErrors.notFound();
    const conditionVersionProblem = versionProblem(request, owner.version);
    if (conditionVersionProblem) return conditionVersionProblem;
    const body = (await request.json()) as Record<string, unknown> & { regions?: string[] | null };
    const rangeError = findRangeError({ ...condition, ...body });
    if (rangeError) return rangeError;
    const { regions: regionNames, ...rest } = body;
    const updated = {
      ...condition,
      ...rest,
      regions:
        regionNames === undefined
          ? condition.regions
          : (regionNames ?? []).map((regionName, index) => ({ regionId: index + 1, regionName })),
      version: owner.version + 1,
    } as typeof condition;
    bumpMockCustomer(owner, {
      demandConditions: owner.demandConditions.map((item) => (item === condition ? updated : item)),
    });
    return HttpResponse.json({
      ...updated,
      customerId: owner.customerId,
      createdAt: NOW,
      officeId: 12,
      updatedAt: NOW,
      regions: updated.regions.map((item) => ({ ...item, demandConditionId: updated.conditionId })),
    });
  }),

  http.get("/api/demand-conditions/:conditionId/candidate-properties", ({ params }) => {
    const owner = state.customers.find((customer) =>
      customer.demandConditions.some((item) => String(item.conditionId) === params.conditionId),
    );
    const condition = owner?.demandConditions.find(
      (item) => String(item.conditionId) === params.conditionId,
    );
    if (!owner || !condition) return mockErrors.notFound();
    return HttpResponse.json({ items: findCandidateProperties(condition) });
  }),
];

type DemandConditionLike = (typeof state.customers)[number]["demandConditions"][number];

function inRange(value: number | null, min: number | null, max: number | null): boolean {
  if (min !== null && (value === null || value < min)) return false;
  if (max !== null && (value === null || value > max)) return false;
  return true;
}

/**
 * 실제 서버와 같은 단순 필터. 삭제되지 않은 매물의 진행 중(AVAILABLE, NEGOTIATING) 제안 가운데
 * 거래유형이 같고, 카테고리·금액 범위·전용면적·주소 속 희망 지역이 모두 맞는 것만 돌려준다.
 */
function findCandidateProperties(condition: DemandConditionLike) {
  const regions = condition.regions.map((item) => item.regionName.toLowerCase());
  const items = [];
  for (const property of getMockPropertyState().properties) {
    if (property.deletedAt) continue;
    if (condition.categoryId !== null && property.categoryId !== condition.categoryId) continue;
    const area = property.exclusiveAreaSqm ?? null;
    if (!inRange(area, condition.areaMin, condition.areaMax)) continue;
    if (regions.length > 0) {
      const address = (property.address ?? "").toLowerCase();
      if (!regions.some((region) => address.includes(region))) continue;
    }
    for (const offer of property.offers) {
      if (offer.dealType !== condition.dealType) continue;
      if (offer.status !== "AVAILABLE" && offer.status !== "NEGOTIATING") continue;
      if (!inRange(offer.salePrice, condition.priceMin, condition.priceMax)) continue;
      if (!inRange(offer.depositAmount, condition.depositMin, condition.depositMax)) continue;
      if (!inRange(offer.monthlyRentAmount, condition.rentMin, condition.rentMax)) continue;
      items.push({
        propertyId: property.propertyId,
        name: property.name,
        dealType: offer.dealType,
        depositAmount: offer.depositAmount,
        salePrice: offer.salePrice,
        monthlyRentAmount: offer.monthlyRentAmount,
      });
    }
  }
  return items;
}

function findRangeError(body: Record<string, unknown>) {
  const pairs: Array<[string, string]> = [
    ["priceMin", "priceMax"],
    ["depositMin", "depositMax"],
    ["rentMin", "rentMax"],
    ["areaMin", "areaMax"],
  ];
  for (const [low, high] of pairs) {
    const lowValue = body[low];
    const highValue = body[high];
    if (typeof lowValue === "number" && typeof highValue === "number" && lowValue > highValue) {
      return errorResponse(400, "INVALID_RANGE", "하한이 상한보다 큽니다.");
    }
  }
  return null;
}
