import { http, HttpResponse } from "msw";
import type {
  PropertyCategoryListResponse,
  PropertyDetailResponse,
  PropertyFieldDefinitionListResponse,
  PropertyListResponse,
} from "@/lib/api/contracts/property.schema";
import type { PropertyListItem } from "@/features/property/api/property.api";
import { errorResponse, mockErrors } from "../error-responses";
import { mockCountJobHandlers, resetMockCountJobs } from "../count-jobs";
import { mockSliceResponse } from "../slice-cursor";
import { isMockWorkFeatureOn } from "./work-features";
import { resetMockIdempotency, withIdempotency } from "../idempotency";
import { resetMockAddressSearch } from "./address";

const NOW = "2026-11-10T09:00:00+09:00";

type CategoryItem = PropertyCategoryListResponse["items"][number];
type FieldItem = PropertyFieldDefinitionListResponse["items"][number];
type OfferItem = PropertyDetailResponse["offers"][number] & { version: number };
type CustomFieldType = PropertyDetailResponse["customFields"][number]["fieldType"];
type PhotoItem = PropertyDetailResponse["photos"][number];

export type PropertyMockState = {
  categories: CategoryItem[];
  fields: Record<number, FieldItem[]>;
  properties: MockProperty[];
  nextId: number;
};

type MockProperty = PropertyDetailResponse & { buildingName?: string | null };

const SYSTEM_CATEGORY_NAMES = [
  "상업용건물",
  "토지",
  "상가·사무실",
  "공장·창고",
  "단독·다가구",
  "아파트",
  "오피스텔",
  "연립·다세대",
  "숙박시설",
  "분양권",
];

function field(
  id: number,
  name: string,
  type: FieldItem["fieldType"],
  extra: Partial<FieldItem> = {},
): FieldItem {
  return {
    fieldDefinitionId: id,
    fieldName: name,
    fieldType: type,
    numberKind: type === "NUMBER" ? "INTEGER" : null,
    unit: null,
    minValue: null,
    maxValue: null,
    active: true,
    ...extra,
  };
}

export function buildMockProperty(
  partial: Partial<MockProperty> & Pick<MockProperty, "propertyId" | "name">,
): MockProperty {
  return {
    customFields: [],
    offers: [],
    photos: [],
    categoryId: 6,
    categoryName: "아파트",
    registrationStage: "ACTIVE",
    address: "서울특별시 성북구 정릉로 77",
    addressDetail: "101동 1201호",
    managingMembershipId: 2,
    managingMemberName: "이중개",
    exclusiveAreaSqm: 59.8,
    supplyAreaSqm: 75.2,
    landAreaSqm: null,
    grossFloorAreaSqm: null,
    moveInDate: null,
    moveInNegotiable: true,
    maintenanceFeeAmount: 150000,
    maintenanceFeeItems: "수도·인터넷 포함",
    occupancyStatus: "TENANT_OCCUPIED",
    description: "역세권 풀옵션",
    memo: null,
    referenceLeaseEndDate: null,
    referenceLeaseEndSource: null,
    archivedCustomFields: [],
    activeCoordinations: [],
    ownerOccupants: [],
    visits: [],
    contracts: [],
    leaseEndDate: null,
    leaseEndSource: null,
    deletedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    officeId: 12,
    version: 1,
    ...partial,
  };
}

function initialState(): PropertyMockState {
  const categories: CategoryItem[] = SYSTEM_CATEGORY_NAMES.map((name, index) => ({
    categoryId: index + 1,
    name,
    isSystem: true,
    active: true,
  }));
  categories.push({ categoryId: 11, name: "주차장", isSystem: false, active: true });
  return {
    categories,
    fields: {
      3: [
        field(41, "해당층", "NUMBER", { minValue: 0, unit: "층" }),
        field(42, "업종 제한", "TEXT"),
        field(43, "전용률", "NUMBER", {
          numberKind: "DECIMAL",
          unit: "%",
          minValue: 0,
          maxValue: 100,
        }),
        field(44, "승강기", "BOOLEAN"),
      ],
      6: [
        field(31, "동·호", "TEXT"),
        field(33, "해당층", "NUMBER", { minValue: 0, unit: "층" }),
        field(34, "준공일", "DATE"),
      ],
      10: [field(51, "프리미엄", "NUMBER", { numberKind: "INTEGER", unit: "원" })],
      11: [field(61, "차량 높이 제한", "NUMBER", { numberKind: "DECIMAL" })],
    },
    properties: [
      buildMockProperty({
        propertyId: 501,
        name: "국민대 앞 아파트",
        customFields: [
          { fieldDefinitionId: 33, fieldName: "해당층", fieldType: "NUMBER", value: 12 },
        ],
        offers: [
          {
            offerId: 701,
            dealType: "MONTHLY",
            status: "AVAILABLE",
            salePrice: null,
            depositAmount: 20_000_000,
            monthlyRentAmount: 900_000,
            premiumAmount: null,
          },
        ],
        ownerOccupants: [
          {
            linkId: 41,
            customerId: 301,
            customerName: "김소유",
            role: "OWNER",
            startDate: "2024-01-01",
            endDate: null,
          },
        ],
        leaseEndDate: "2027-03-31",
        leaseEndSource: "CONTRACT",
      }),
      buildMockProperty({
        propertyId: 502,
        name: "정릉 상가",
        categoryId: 3,
        categoryName: "상가·사무실",
        registrationStage: "DRAFT",
        address: null,
        addressDetail: null,
        managingMembershipId: null,
        managingMemberName: null,
        occupancyStatus: "UNKNOWN",
      }),
    ],
    nextId: 900,
  };
}

let state = initialState();
let groupsEnabled = false;

/** 목록의 면적·대표 사진과 건물 묶음이 있는 서버를 흉내 낼지 정한다. 꺼져 있으면 그 항목과 경로가 없다. */
export function setMockPropertyGroupsEnabled(value: boolean): void {
  groupsEnabled = value;
}

export function isMockPropertyGroupsEnabled(): boolean {
  return groupsEnabled;
}

/** 업무 기능에서 건물명이 꺼진 서버는 응답에 항목이 없고, 보내면 모르는 항목이라 거절한다. */
function buildingNameField(property: MockProperty): { buildingName?: string | null } {
  return isMockWorkFeatureOn("propertyBuildingName")
    ? { buildingName: property.buildingName ?? null }
    : {};
}

function buildingNameFailure(body: { buildingName?: string | null }) {
  if (body.buildingName === undefined) return null;
  const message = !isMockWorkFeatureOn("propertyBuildingName")
    ? "알 수 없는 항목입니다."
    : body.buildingName !== null &&
        (body.buildingName.trim() === "" || body.buildingName.length > 100)
      ? "건물명은 1~100자로 입력해 주세요."
      : null;
  return message ? mockErrors.validation([{ field: "buildingName", message }]) : null;
}

export function resetMockPropertyState(): void {
  state = initialState();
  groupsEnabled = false;
  resetMockIdempotency();
  resetMockCountJobs();
  resetMockAddressSearch();
}

export function getMockPropertyState(): PropertyMockState {
  return state;
}

export function setMockPropertyState(partial: Partial<PropertyMockState>): void {
  state = { ...state, ...partial };
}

function paged<T>(items: T[], page: number, size: number) {
  return {
    items: items.slice(page * size, page * size + size),
    page,
    size,
    totalElements: items.length,
  };
}

/** 시험에서 목록 응답 모양의 행을 만들 때 쓴다. */
export function mockPropertyListItems(): PropertyListResponse["items"] {
  return state.properties.map(toListItem);
}

export function mockCoverPhoto(detail: PropertyDetailResponse) {
  const [first] = [...detail.photos].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.photoId - b.photoId,
  );
  return first
    ? {
        photoId: first.photoId,
        thumbnailUrl: `/api/properties/${detail.propertyId}/photos/${first.photoId}/thumbnail`,
      }
    : null;
}

function groupFields(detail: PropertyDetailResponse): Partial<PropertyListItem> {
  if (!groupsEnabled) return {};
  return {
    exclusiveAreaSqm: detail.exclusiveAreaSqm ?? null,
    commonAreaSqm: detail.commonAreaSqm ?? null,
    supplyAreaSqm: detail.supplyAreaSqm ?? null,
    landAreaSqm: detail.landAreaSqm ?? null,
    grossFloorAreaSqm: detail.grossFloorAreaSqm ?? null,
    coverPhoto: mockCoverPhoto(detail),
  };
}

function toListItem(detail: MockProperty): PropertyListResponse["items"][number] {
  return {
    ...groupFields(detail),
    ...buildingNameField(detail),
    activeOfferSummary: detail.offers
      .filter((offer) => offer.status === "AVAILABLE" || offer.status === "NEGOTIATING")
      .map((offer) => ({
        dealType: offer.dealType,
        status: offer.status,
        salePrice: offer.salePrice,
        depositAmount: offer.depositAmount,
        monthlyRentAmount: offer.monthlyRentAmount,
        premiumAmount: offer.premiumAmount,
      })),
    updatedAt: detail.updatedAt,
    propertyId: detail.propertyId,
    name: detail.name,
    address: detail.address ?? null,
    addressDetail: detail.addressDetail,
    categoryId: detail.categoryId,
    categoryName: detail.categoryName,
    registrationStage: detail.registrationStage,
    managingMembershipId: detail.managingMembershipId,
    managingMemberName: detail.managingMemberName,
    occupancyStatus: detail.occupancyStatus,
    ownerNames: detail.ownerOccupants
      .filter((item) => item.role === "OWNER")
      .map((item) => item.customerName),
    occupantNames: detail.ownerOccupants
      .filter((item) => item.role === "OCCUPANT")
      .map((item) => item.customerName),
    leaseEndDate: detail.leaseEndDate,
    leaseEndSource: detail.leaseEndSource,
    memo: detail.memo,
    officeId: detail.officeId,
    createdAt: detail.createdAt,
    version: detail.version,
  };
}

/** 목록에는 나오지 않고 번호로만 열리는 화면 대조용 매물이다. 보관할 수 없는 상태를 보여 준다. */
function showcaseProperties(): MockProperty[] {
  return [
    buildMockProperty({
      propertyId: 9001,
      name: "방문 조율 중인 매물",
      activeCoordinations: [{ coordinationId: 801, status: "APPLYING", customerName: "김손님" }],
    }),
    buildMockProperty({
      propertyId: 9002,
      name: "계약 중인 매물",
      contracts: [
        {
          contractId: 901,
          dealType: "MONTHLY",
          contractStatus: "SIGNED",
          signedDate: "2026-11-01",
          leaseStartDate: "2026-12-01",
          leaseEndDate: "2027-11-30",
        },
      ],
    }),
  ];
}

function findProperty(id: string | readonly string[] | undefined) {
  return (
    state.properties.find((item) => String(item.propertyId) === String(id)) ??
    showcaseProperties().find((item) => String(item.propertyId) === String(id))
  );
}

function replaceProperty(next: MockProperty) {
  state.properties = state.properties.map((item) =>
    item.propertyId === next.propertyId ? next : item,
  );
  return next;
}

export function bumpMockProperty(property: MockProperty, changes: Partial<MockProperty>) {
  return replaceProperty({
    ...property,
    ...changes,
    updatedAt: NOW,
    version: property.version + 1,
  });
}

type VersionCheck = "ok" | "missing" | "conflict";

function checkVersion(request: Request, version: number): VersionCheck {
  const header = request.headers.get("If-Match");
  if (header === null || header.trim() === "" || Number.isNaN(Number(header))) return "missing";
  return Number(header) === version ? "ok" : "conflict";
}

function versionFailure(check: VersionCheck, version: number) {
  if (check === "missing")
    return mockErrors.validation([{ field: "If-Match", message: "매물 버전이 필요합니다." }]);
  return mockErrors.versionConflict(version);
}

function categoryOf(id: number) {
  return state.categories.find((item) => item.categoryId === id);
}

export function matchingProperties(params: URLSearchParams) {
  const keyword = params.get("keyword");
  const categoryId = params.get("categoryId");
  const dealType = params.get("dealType");
  const dealStatus = isMockWorkFeatureOn("listFilters") ? params.get("dealStatus") : null;
  const stage = params.get("registrationStage");
  const manager = params.get("managingMembershipId");
  const archived = params.get("archived") === "true";
  const areaMin = params.get("areaMin");
  const areaMax = params.get("areaMax");
  if ((areaMin || areaMax) && !params.get("areaType")) {
    return mockErrors.validation([{ field: "areaType", message: "면적 종류를 선택해 주세요." }]);
  }
  if ((params.get("priceMin") || params.get("priceMax")) && !dealType) {
    return mockErrors.validation([{ field: "dealType", message: "거래유형을 선택해 주세요." }]);
  }
  return state.properties.filter((item) => {
    if ((item.deletedAt !== null && item.deletedAt !== undefined) !== archived) return false;
    const searched = `${item.name}${item.address ?? ""}${buildingNameField(item).buildingName ?? ""}`;
    if (keyword && !searched.includes(keyword)) return false;
    if (categoryId && String(item.categoryId) !== categoryId) return false;
    if (stage && item.registrationStage !== stage) return false;
    if (manager && String(item.managingMembershipId) !== manager) return false;
    if (dealType && !item.offers.some((offer) => offer.dealType === dealType)) return false;
    if (dealStatus && !item.offers.some((offer) => offer.status === dealStatus)) return false;
    return true;
  });
}

type PropertyListBody = {
  criteria: Record<string, string | number | boolean>;
  page?: number;
  size?: number;
  cursor?: string;
  edge?: string;
};

function propertySearchParams(criteria: PropertyListBody["criteria"]) {
  return new URLSearchParams(Object.entries(criteria).map(([key, value]) => [key, String(value)]));
}

export const propertyHandlers = [
  http.get("/api/properties", ({ request }) => {
    const params = new URL(request.url).searchParams;
    const filtered = matchingProperties(params);
    if (!Array.isArray(filtered)) return filtered;
    const page = Number(params.get("page") ?? 0);
    const size = Number(params.get("size") ?? 25);
    return HttpResponse.json(paged(filtered.map(toListItem), page, size));
  }),

  http.post("/api/properties/slice", async ({ request }) => {
    const { criteria, page, size = 25, cursor, edge } = (await request.json()) as PropertyListBody;
    const filtered = matchingProperties(propertySearchParams(criteria));
    if (!Array.isArray(filtered)) return filtered;
    return mockSliceResponse(filtered.map(toListItem), { page, size, cursor, edge });
  }),

  http.post("/api/properties/count", async ({ request }) => {
    const { criteria, limit } = (await request.json()) as PropertyListBody & { limit?: number };
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 10_000)) {
      return mockErrors.validation([
        { field: "limit", message: "건수 상한은 1부터 10,000까지입니다." },
      ]);
    }
    const filtered = matchingProperties(propertySearchParams(criteria));
    if (!Array.isArray(filtered)) return filtered;
    // 서버처럼 검색어·필터가 없으면 상한을 보내도 정확한 전체 건수를 돌려준다.
    const hasCriteria = Object.values(criteria ?? {}).some((value) => value !== undefined);
    const appliedLimit = limit ?? 10_000;
    const capped = hasCriteria && filtered.length > appliedLimit;
    return HttpResponse.json({
      totalElements: capped ? appliedLimit : filtered.length,
      capped,
      cappedAt: appliedLimit,
      countedAt: new Date().toISOString(),
    });
  }),

  ...mockCountJobHandlers("properties", async (request) => {
    const { criteria } = (await request.json()) as PropertyListBody;
    const filtered = matchingProperties(propertySearchParams(criteria));
    return Array.isArray(filtered) ? filtered.length : 0;
  }),

  http.post("/api/properties/duplicate-check", async ({ request }) => {
    const { address = "" } = (await request.json()) as { address?: string };
    const matches = state.properties
      .filter((item) => address !== "" && item.address === address)
      .map((item) => ({
        propertyId: item.propertyId,
        address: item.address ?? null,
        addressDetail: item.addressDetail,
        categoryName: item.categoryName,
        registrationStage: item.registrationStage,
      }));
    return HttpResponse.json({ matches });
  }),

  http.post("/api/properties", ({ request }) =>
    withIdempotency(request, "property", async () => {
      const body = (await request.json()) as {
        name: string;
        categoryId: number;
        address?: string | null;
        managingMembershipId?: number | null;
        buildingName?: string | null;
      };
      const nameFailure = buildingNameFailure(body);
      if (nameFailure) return nameFailure;
      const category = categoryOf(body.categoryId);
      if (!category || !category.active) {
        return mockErrors.validation([
          { field: "categoryId", message: "선택할 수 없는 카테고리입니다." },
        ]);
      }
      const created = buildMockProperty({
        ...(body as Partial<MockProperty>),
        propertyId: state.nextId++,
        name: body.name,
        categoryId: category.categoryId,
        categoryName: category.name,
        registrationStage: "DRAFT",
        address: body.address ?? null,
        managingMembershipId: body.managingMembershipId ?? null,
        managingMemberName: body.managingMembershipId ? "이중개" : null,
        moveInNegotiable: false,
        occupancyStatus: "UNKNOWN",
        customFields: [],
        offers: [],
      });
      state.properties = [created, ...state.properties];
      return HttpResponse.json(
        {
          propertyId: created.propertyId,
          registrationStage: "DRAFT",
          officeId: 12,
          createdAt: NOW,
          updatedAt: NOW,
          version: 1,
        },
        { status: 201 },
      );
    }),
  ),

  http.get("/api/properties/:propertyId", ({ params }) => {
    const property = findProperty(params.propertyId);
    if (!property) return mockErrors.notFound();
    const { buildingName, ...rest } = property;
    return HttpResponse.json({ ...rest, ...buildingNameField({ ...rest, buildingName }) });
  }),

  http.patch("/api/properties/:propertyId/category", async ({ params, request }) => {
    const property = findProperty(params.propertyId);
    if (!property) return mockErrors.notFound();
    if (property.deletedAt) return errorResponse(409, "PROPERTY_ARCHIVED", "보관된 매물입니다.");
    const check = checkVersion(request, property.version);
    if (check !== "ok") return versionFailure(check, property.version);
    const { categoryId } = (await request.json()) as { categoryId: number };
    const category = categoryOf(categoryId);
    if (!category) return mockErrors.notFound();
    const archivedCustomFields = [
      ...property.archivedCustomFields,
      ...property.customFields.map((item) => ({
        ...item,
        previousCategoryId: property.categoryId,
        previousCategoryName: property.categoryName,
      })),
    ];
    const next = bumpMockProperty(property, {
      categoryId,
      categoryName: category.name,
      customFields: [],
      archivedCustomFields,
    });
    return HttpResponse.json(next);
  }),

  http.patch("/api/properties/:propertyId", async ({ params, request }) => {
    const property = findProperty(params.propertyId);
    if (!property) return mockErrors.notFound();
    if (property.deletedAt) return errorResponse(409, "PROPERTY_ARCHIVED", "보관된 매물입니다.");
    const check = checkVersion(request, property.version);
    if (check !== "ok") return versionFailure(check, property.version);
    const body = (await request.json()) as Partial<MockProperty>;
    const nameFailure = buildingNameFailure(body);
    if (nameFailure) return nameFailure;
    if (body.registrationStage === "ACTIVE") {
      const address = body.address ?? property.address;
      const manager = body.managingMembershipId ?? property.managingMembershipId;
      if (!address || !manager) {
        return errorResponse(400, "INCOMPLETE_FOR_ACTIVATION", "주소와 담당자가 필요합니다.");
      }
    }
    const next = bumpMockProperty(property, {
      ...body,
      managingMemberName: body.managingMembershipId ? "이중개" : property.managingMemberName,
    });
    return HttpResponse.json(next);
  }),

  http.delete("/api/properties/:propertyId", ({ request, params }) => {
    const property = findProperty(params.propertyId);
    if (!property) return mockErrors.notFound();
    if (request.headers.has("If-Match")) {
      const version = checkVersion(request, property.version);
      if (version !== "ok") return versionFailure(version, property.version);
    }
    if (property.activeCoordinations.length > 0) {
      return errorResponse(409, "PROPERTY_HAS_ACTIVE_COORDINATION", "진행 중인 조율이 있습니다.");
    }
    if (property.contracts.some((item) => item.contractStatus === "SIGNED")) {
      return errorResponse(409, "PROPERTY_HAS_ACTIVE_CONTRACT", "진행 중인 계약이 있습니다.");
    }
    if (
      property.registrationStage === "DRAFT" &&
      property.visits.length === 0 &&
      property.contracts.length === 0
    ) {
      state.properties = state.properties.filter((item) => item !== property);
    } else {
      bumpMockProperty(property, { deletedAt: NOW });
    }
    return new HttpResponse(null, { status: 204 });
  }),

  http.post("/api/properties/:propertyId/restore", ({ params }) => {
    const property = findProperty(params.propertyId);
    if (!property) return mockErrors.notFound();
    if (!property.deletedAt)
      return errorResponse(409, "PROPERTY_NOT_ARCHIVED", "보관된 매물이 아닙니다.");
    return HttpResponse.json(bumpMockProperty(property, { deletedAt: null }));
  }),

  http.put("/api/properties/:propertyId/fields/:fieldId", async ({ params, request }) => {
    const property = findProperty(params.propertyId);
    if (!property) return mockErrors.notFound();
    const fieldId = Number(params.fieldId);
    const definition = (state.fields[property.categoryId] ?? []).find(
      (item) => item.fieldDefinitionId === fieldId,
    );
    if (!definition) return mockErrors.notFound();
    if (!definition.active) return errorResponse(409, "FIELD_INACTIVE", "보관된 입력 항목입니다.");
    const check = checkVersion(request, property.version);
    if (check !== "ok") return versionFailure(check, property.version);
    const { value } = (await request.json()) as { value: string | number | boolean | null };
    const others = property.customFields.filter((item) => item.fieldDefinitionId !== fieldId);
    const customFields =
      value === null
        ? others
        : [
            ...others,
            {
              fieldDefinitionId: fieldId,
              fieldName: definition.fieldName,
              fieldType: definition.fieldType as CustomFieldType,
              value,
            },
          ];
    const next = bumpMockProperty(property, { customFields });
    return HttpResponse.json({
      fieldDefinitionId: fieldId,
      value,
      officeId: 12,
      updatedAt: NOW,
      version: next.version,
    });
  }),

  http.post("/api/properties/:propertyId/photos", ({ params }) => {
    const property = findProperty(params.propertyId);
    if (!property) return mockErrors.notFound();
    if (property.photos.length >= 20) {
      return mockErrors.validation([
        { field: "file", message: "사진은 20장까지 올릴 수 있습니다." },
      ]);
    }
    const photoId = state.nextId++;
    const photo: PhotoItem = {
      photoId,
      objectKey: `properties/${property.propertyId}/photo-${photoId}.jpg`,
      description: null,
      sortOrder: property.photos.length + 1,
      url: `https://storage.example.com/signed/photo-${photoId}.jpg`,
      urlExpiresAt: "2026-11-10T09:10:00+09:00",
    };
    const next = bumpMockProperty(property, { photos: [...property.photos, photo] });
    return HttpResponse.json(
      { ...photo, officeId: 12, updatedAt: NOW, version: next.version },
      { status: 201 },
    );
  }),

  http.patch("/api/properties/:propertyId/photos/:photoId", async ({ params, request }) => {
    const property = findProperty(params.propertyId);
    const photo = property?.photos.find((item) => String(item.photoId) === params.photoId);
    if (!property || !photo) return mockErrors.notFound();
    const check = checkVersion(request, property.version);
    if (check !== "ok") return versionFailure(check, property.version);
    const body = (await request.json()) as { description?: string | null; sortOrder?: number };
    const updated = { ...photo, ...body };
    const next = bumpMockProperty(property, {
      photos: property.photos.map((item) => (item === photo ? updated : item)),
    });
    return HttpResponse.json({ ...updated, officeId: 12, updatedAt: NOW, version: next.version });
  }),

  http.put("/api/properties/:propertyId/cover-photo", async ({ params, request }) => {
    const property = findProperty(params.propertyId);
    const { photoId } = (await request.json()) as { photoId?: number };
    const ordered = [...(property?.photos ?? [])].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.photoId - b.photoId,
    );
    const chosen = ordered.find((photo) => photo.photoId === photoId);
    if (!isMockWorkFeatureOn("coverPhoto") || !property || !chosen) return mockErrors.notFound();
    const respond = (photos: typeof ordered, version: number) =>
      HttpResponse.json({
        propertyId: property.propertyId,
        photos: photos.map((photo) => ({ photoId: photo.photoId, sortOrder: photo.sortOrder })),
        version,
      });
    // 이미 맨 앞이면 예전 버전으로 다시 보내도 아무것도 바꾸지 않는다.
    if (ordered[0] === chosen) return respond(ordered, property.version);
    const check = checkVersion(request, property.version);
    if (check !== "ok") return versionFailure(check, property.version);
    const photos = [chosen, ...ordered.filter((photo) => photo !== chosen)].map((photo, index) => ({
      ...photo,
      sortOrder: index + 1,
    }));
    return respond(photos, bumpMockProperty(property, { photos }).version);
  }),

  http.delete("/api/properties/:propertyId/photos/:photoId", ({ params }) => {
    const property = findProperty(params.propertyId);
    if (!property) return mockErrors.notFound();
    bumpMockProperty(property, {
      photos: property.photos.filter((item) => String(item.photoId) !== params.photoId),
    });
    return new HttpResponse(null, { status: 204 });
  }),

  http.get("/api/properties/:propertyId/offers", ({ params }) => {
    const property = findProperty(params.propertyId);
    if (!property) return mockErrors.notFound();
    return HttpResponse.json({
      items: property.offers.map((offer) => ({
        ...offer,
        officeId: 12,
        version: property.version,
      })),
    });
  }),

  http.post("/api/properties/:propertyId/offers", async ({ params, request }) => {
    const property = findProperty(params.propertyId);
    if (!property) return mockErrors.notFound();
    if (property.deletedAt) return errorResponse(409, "PROPERTY_ARCHIVED", "보관된 매물입니다.");
    const body = (await request.json()) as Omit<OfferItem, "offerId" | "status" | "version">;
    const duplicate = property.offers.some(
      (offer) =>
        offer.dealType === body.dealType &&
        (offer.status === "AVAILABLE" || offer.status === "NEGOTIATING"),
    );
    if (duplicate)
      return errorResponse(409, "OFFER_ALREADY_ACTIVE", "이미 진행 중인 제안이 있습니다.");
    const offerId = state.nextId++;
    const offer = {
      offerId,
      dealType: body.dealType,
      status: "AVAILABLE" as const,
      salePrice: body.salePrice ?? null,
      depositAmount: body.depositAmount ?? null,
      monthlyRentAmount: body.monthlyRentAmount ?? null,
      premiumAmount: body.premiumAmount ?? null,
    };
    const next = bumpMockProperty(property, { offers: [...property.offers, offer] });
    return HttpResponse.json(
      { ...offer, officeId: 12, updatedAt: NOW, version: next.version },
      { status: 201 },
    );
  }),

  http.patch("/api/properties/:propertyId/offers/:offerId", async ({ params, request }) => {
    const property = findProperty(params.propertyId);
    const offer = property?.offers.find((item) => String(item.offerId) === params.offerId);
    if (!property || !offer) return mockErrors.notFound();
    if (property.deletedAt) return errorResponse(409, "PROPERTY_ARCHIVED", "보관된 매물입니다.");
    const check = checkVersion(request, property.version);
    if (check !== "ok") return versionFailure(check, property.version);
    const body = (await request.json()) as Partial<OfferItem>;
    if (offer.status === "COMPLETED" || offer.status === "WITHDRAWN") {
      return errorResponse(409, "INVALID_TRANSITION", "종료된 제안은 바꿀 수 없습니다.");
    }
    const updated = { ...offer, ...body } as PropertyDetailResponse["offers"][number];
    const next = bumpMockProperty(property, {
      offers: property.offers.map((item) => (item === offer ? updated : item)),
    });
    return HttpResponse.json({ ...updated, officeId: 12, updatedAt: NOW, version: next.version });
  }),

  http.get("/api/property-categories", () => HttpResponse.json({ items: state.categories })),

  http.post("/api/property-categories", async ({ request }) => {
    const { name } = (await request.json()) as { name: string };
    if (state.categories.some((item) => item.name === name)) {
      return errorResponse(409, "CATEGORY_NAME_DUPLICATED", "같은 이름이 있습니다.");
    }
    if (state.categories.filter((item) => !item.isSystem && item.active).length >= 20) {
      return errorResponse(409, "CATEGORY_LIMIT_EXCEEDED", "상한을 넘었습니다.");
    }
    const created = { categoryId: state.nextId++, name, isSystem: false, active: true };
    state.categories = [...state.categories, created];
    return HttpResponse.json({ ...created, officeId: 12, createdAt: NOW }, { status: 201 });
  }),

  http.patch("/api/property-categories/:categoryId", async ({ params, request }) => {
    const category = state.categories.find((item) => String(item.categoryId) === params.categoryId);
    if (!category) return mockErrors.notFound();
    if (category.isSystem) {
      return errorResponse(403, "SYSTEM_CATEGORY_IMMUTABLE", "기본 카테고리는 바꿀 수 없습니다.");
    }
    const body = (await request.json()) as { name?: string; active?: boolean };
    if (
      body.name &&
      state.categories.some((item) => item !== category && item.name === body.name)
    ) {
      return errorResponse(409, "CATEGORY_NAME_DUPLICATED", "같은 이름이 있습니다.");
    }
    const updated = { ...category, ...body };
    state.categories = state.categories.map((item) => (item === category ? updated : item));
    return HttpResponse.json({ ...updated, officeId: 12, createdAt: NOW });
  }),

  http.get("/api/property-categories/:categoryId/fields", ({ params }) =>
    HttpResponse.json({ items: state.fields[Number(params.categoryId)] ?? [] }),
  ),

  http.post("/api/property-categories/:categoryId/fields", async ({ params, request }) => {
    const categoryId = Number(params.categoryId);
    const body = (await request.json()) as { fieldName: string; fieldType: FieldItem["fieldType"] };
    const existing = state.fields[categoryId] ?? [];
    if (existing.some((item) => item.fieldName === body.fieldName)) {
      return errorResponse(409, "FIELD_NAME_DUPLICATED", "같은 이름이 있습니다.");
    }
    if (existing.filter((item) => item.active).length >= 50) {
      return errorResponse(409, "FIELD_LIMIT_EXCEEDED", "상한을 넘었습니다.");
    }
    const created = field(state.nextId++, body.fieldName, body.fieldType, {
      numberKind: body.fieldType === "NUMBER" ? "DECIMAL" : null,
    });
    state.fields = { ...state.fields, [categoryId]: [...existing, created] };
    return HttpResponse.json(
      {
        fieldDefinitionId: created.fieldDefinitionId,
        categoryId,
        fieldName: created.fieldName,
        fieldType: created.fieldType,
        active: true,
        createdAt: NOW,
      },
      { status: 201 },
    );
  }),

  http.patch(
    "/api/property-categories/:categoryId/fields/:fieldId",
    async ({ params, request }) => {
      const categoryId = Number(params.categoryId);
      const existing = state.fields[categoryId] ?? [];
      const target = existing.find((item) => String(item.fieldDefinitionId) === params.fieldId);
      if (!target) return mockErrors.notFound();
      const body = (await request.json()) as { fieldName?: string; active?: boolean };
      if (
        body.fieldName &&
        existing.some((item) => item !== target && item.fieldName === body.fieldName)
      ) {
        return errorResponse(409, "FIELD_NAME_DUPLICATED", "같은 이름이 있습니다.");
      }
      const updated = { ...target, ...body };
      state.fields = {
        ...state.fields,
        [categoryId]: existing.map((item) => (item === target ? updated : item)),
      };
      return HttpResponse.json({
        fieldDefinitionId: updated.fieldDefinitionId,
        categoryId,
        fieldName: updated.fieldName,
        fieldType: updated.fieldType,
        active: updated.active,
        createdAt: NOW,
      });
    },
  ),
];
