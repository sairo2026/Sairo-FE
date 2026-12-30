import { http, HttpResponse } from "msw";
import type { CustomerDefaults, PendingRecord } from "@/features/quick-records/api/wire";
import { mockErrors } from "../error-responses";
import { withIdempotency } from "../idempotency";
import { buildMockCustomer, getMockCustomerState, setMockCustomerState } from "./customer";
import { isMockWorkFeatureOn } from "./work-features";
import { buildMockProperty, getMockPropertyState, setMockPropertyState } from "./property";

const NOW = "2026-11-10T09:00:00+09:00";
const UNKNOWN_NAME = "이름 미확인";
const PAGE_SIZE_DEFAULT = 25;

export type MockQuickRecord = PendingRecord & { mine: boolean };

type QuickRecordMockState = {
  defaults: CustomerDefaults;
  records: MockQuickRecord[];
  nextId: number;
};

const NOT_CONFIGURED: CustomerDefaults = {
  configured: false,
  dataSource: null,
  processingBasis: null,
  dataPurpose: null,
  retentionMonths: null,
  updatedAt: null,
  version: null,
};

export const MOCK_CUSTOMER_DEFAULTS: CustomerDefaults = {
  configured: true,
  dataSource: "전화 문의",
  processingBasis: "CONTRACT_PERFORMANCE",
  dataPurpose: "매물 상담",
  retentionMonths: 12,
  updatedAt: NOW,
  version: 1,
};

function initialState(): QuickRecordMockState {
  return { defaults: NOT_CONFIGURED, records: [], nextId: 1 };
}

let state = initialState();

export function resetMockQuickRecords(): void {
  state = initialState();
}

export function getMockQuickRecords(): QuickRecordMockState {
  return state;
}

export function setMockQuickRecords(partial: Partial<QuickRecordMockState>): void {
  state = { ...state, ...partial };
}

export function buildMockQuickRecord(
  partial: Partial<MockQuickRecord> & Pick<MockQuickRecord, "quickRecordId">,
): MockQuickRecord {
  return {
    targetType: "CUSTOMER",
    targetId: 301,
    name: UNKNOWN_NAME,
    missing: ["NAME"],
    createdByName: "이중개",
    createdAt: NOW,
    mine: true,
    ...partial,
  };
}

function addRecord(partial: Partial<MockQuickRecord>): void {
  const record = buildMockQuickRecord({ quickRecordId: state.nextId, ...partial });
  state = { ...state, records: [record, ...state.records], nextId: state.nextId + 1 };
}

const digits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");

export const quickRecordHandlers = [
  http.get("/api/quick-records/customer-defaults", () => HttpResponse.json(state.defaults)),

  http.put("/api/quick-records/customer-defaults", async ({ request }) => {
    const sent = request.headers.get("If-Match");
    const current = state.defaults.version ?? null;
    if ((sent === null ? null : Number(sent)) !== current) {
      return mockErrors.versionConflict(current ?? 0);
    }
    const body = (await request.json()) as Partial<CustomerDefaults>;
    state = {
      ...state,
      defaults: { ...body, configured: true, updatedAt: NOW, version: (current ?? 0) + 1 },
    };
    return HttpResponse.json(state.defaults);
  }),

  http.post("/api/quick-records/customers", ({ request }) =>
    withIdempotency(request, "quick-customer", async () => {
      const body = (await request.json()) as { name?: string; phone?: string; memo?: string };
      if (!body.name && !body.phone) {
        return mockErrors.validation([{ field: "name", code: "REQUIRED", message: "필수" }]);
      }
      if (!state.defaults.configured) {
        return mockErrors.validation(
          ["dataSource", "processingBasis", "dataPurpose", "retentionUntil"].map((field) => ({
            field,
            code: "REQUIRED",
            message: "필수 입력입니다.",
          })),
        );
      }
      const customers = getMockCustomerState();
      const created = buildMockCustomer({
        customerId: customers.nextId,
        name: body.name ?? UNKNOWN_NAME,
        phone: body.phone ?? null,
        memo: body.memo ?? null,
        roles: [],
      });
      const samePhone = body.phone
        ? customers.customers.filter((item) => digits(item.phone) === digits(body.phone))
        : [];
      setMockCustomerState({
        customers: [created, ...customers.customers],
        nextId: customers.nextId + 1,
      });
      addRecord({
        targetType: "CUSTOMER",
        targetId: created.customerId,
        name: created.name,
        missing: [...(body.name ? [] : ["NAME"]), ...(body.phone ? [] : ["PHONE"])],
      });
      return HttpResponse.json(
        {
          customerId: created.customerId,
          version: 1,
          name: created.name,
          phone: created.phone,
          createdAt: NOW,
          dataSource: state.defaults.dataSource,
          processingBasis: state.defaults.processingBasis,
          dataPurpose: state.defaults.dataPurpose,
          retentionUntil: "2027-11-10",
          samePhoneCustomers: samePhone
            .slice(0, 5)
            .map(({ customerId, name }) => ({ customerId, name })),
          samePhoneHasMore: samePhone.length > 5,
        },
        { status: 201 },
      );
    }),
  ),

  http.post("/api/quick-records/properties", ({ request }) =>
    withIdempotency(request, "quick-property", async () => {
      const body = (await request.json()) as { name?: string; categoryId?: number; memo?: string };
      if (!body.name) {
        return mockErrors.validation([{ field: "name", code: "REQUIRED", message: "필수" }]);
      }
      const properties = getMockPropertyState();
      const category = properties.categories.find((item) => item.categoryId === body.categoryId);
      if (!category && (body.categoryId || !isMockWorkFeatureOn("unclassifiedProperty"))) {
        return mockErrors.validation([{ field: "categoryId", code: "REQUIRED", message: "필수" }]);
      }
      const created = buildMockProperty({
        propertyId: properties.nextId,
        name: body.name,
        categoryId: category?.categoryId ?? 99,
        categoryName: category?.name ?? "미분류",
        registrationStage: "DRAFT",
        address: null,
        addressDetail: null,
      });
      setMockPropertyState({
        properties: [created, ...properties.properties],
        nextId: properties.nextId + 1,
      });
      addRecord({
        targetType: "PROPERTY",
        targetId: created.propertyId,
        name: created.name,
        missing: [...(category ? [] : ["CATEGORY"]), "ADDRESS", "ACTIVATION"],
      });
      return HttpResponse.json(
        {
          propertyId: created.propertyId,
          version: 1,
          name: created.name,
          categoryId: created.categoryId,
          unclassified: !category,
          registrationStage: "DRAFT",
          createdAt: NOW,
        },
        { status: 201 },
      );
    }),
  ),

  http.get("/api/quick-records", ({ request }) => {
    const query = new URL(request.url).searchParams;
    const size = Number(query.get("size") ?? PAGE_SIZE_DEFAULT);
    const before = query.get("cursor");
    const rows = state.records
      .filter((item) => query.get("mine") !== "true" || item.mine)
      .filter((item) => before === null || item.quickRecordId < Number(before))
      .sort((a, b) => b.quickRecordId - a.quickRecordId);
    const items = rows.slice(0, size);
    const hasNext = rows.length > size;
    return HttpResponse.json({
      items,
      nextCursor: hasNext ? String(items[items.length - 1]?.quickRecordId) : null,
      hasNext,
    });
  }),

  http.post("/api/quick-records/:quickRecordId/complete", ({ params }) => {
    const id = Number(params.quickRecordId);
    state = { ...state, records: state.records.filter((item) => item.quickRecordId !== id) };
    return new HttpResponse(null, { status: 204 });
  }),
];
