import { http, HttpResponse } from "msw";
import type { PropertyDetailResponse } from "@/lib/api/contracts/property.schema";
import { mockErrors } from "../error-responses";
import {
  buildMockProperty,
  getMockPropertyState,
  isMockPropertyGroupsEnabled,
  mockCoverPhoto,
} from "./property";

const UNIT_LIMIT = 200;
const MOCK_PHONE = "010-0000-0000";

type Unit = { property: PropertyDetailResponse; dong: string | null; ho: string | null };

const addressKey = (address: string) => address.replace(/\s+/g, "").toLowerCase();

function listedProperties() {
  return getMockPropertyState().properties.filter((item) => !item.deletedAt && item.address);
}

function toUnit(property: PropertyDetailResponse): Unit {
  const detail = property.addressDetail ?? "";
  return {
    property,
    dong: /(?:^|\s)(\d{1,4}|[A-Z가-하])동/.exec(detail)?.[1] ?? null,
    ho: /(B?\d{1,5})호/.exec(detail)?.[1] ?? null,
  };
}

/** 번호순이고 읽지 못한 값은 뒤에 둔다. */
function compareNumber(a: string | null, b: string | null): number {
  if (a === null || b === null) return Number(a === null) - Number(b === null);
  return a.localeCompare(b, "ko", { numeric: true });
}

/** 같은 건물의 세 호실. 사진이 두 장인 호실, 없는 호실, 작은 그림을 만들 수 없는 호실이 하나씩 있다. */
export function mockBuildingProperties(): PropertyDetailResponse[] {
  const address = "서울특별시 마포구 월드컵북로 1 합성아파트";
  const photo = (propertyId: number, photoId: number, sortOrder: number, description: string) => ({
    photoId,
    objectKey: `properties/${propertyId}/photo-${photoId}.jpg`,
    description,
    sortOrder,
    url: `/api/properties/${propertyId}/photos/${photoId}/original`,
    urlExpiresAt: "2026-11-10T09:10:00+09:00",
  });
  return [
    buildMockProperty({
      propertyId: 8101,
      name: "합성아파트 1201호",
      address,
      addressDetail: "101동 1201호",
      photos: [photo(8101, 8201, 1, "거실"), photo(8101, 8202, 2, "주방")],
      ownerOccupants: [
        {
          linkId: 8301,
          customerId: 301,
          customerName: "김소유",
          role: "OWNER",
          startDate: "2024-01-01",
          endDate: null,
        },
      ],
      offers: [
        {
          offerId: 8401,
          dealType: "JEONSE",
          status: "AVAILABLE",
          salePrice: null,
          depositAmount: 300_000_000,
          monthlyRentAmount: null,
          premiumAmount: null,
        },
      ],
    }),
    buildMockProperty({
      propertyId: 8102,
      name: "합성아파트 1203호",
      address,
      addressDetail: "101동 1203호",
      exclusiveAreaSqm: null,
      supplyAreaSqm: null,
    }),
    buildMockProperty({
      propertyId: 8103,
      name: "합성아파트 301호",
      address,
      addressDetail: "102동 301호",
      photos: [photo(8103, 8203, 1, "현관")],
    }),
  ];
}

function mockImage(width: number, height: number) {
  return new HttpResponse(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#c7d2fe"/></svg>`,
    { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "private, no-cache" } },
  );
}

export const propertyBuildingHandlers = [
  http.get("/api/properties/:propertyId/photos/:photoId/thumbnail", ({ params }) => {
    const exists = getMockPropertyState().properties.some(
      (item) =>
        String(item.propertyId) === params.propertyId &&
        item.photos.some((photo) => String(photo.photoId) === params.photoId),
    );
    if (!isMockPropertyGroupsEnabled() || !exists || params.photoId === "8203") {
      return mockErrors.notFound();
    }
    return mockImage(320, 240);
  }),

  // 실제 서버의 원본 주소는 저장소의 서명된 주소다. 작은 그림과 구분되도록 크기를 다르게 준다.
  http.get("/api/properties/:propertyId/photos/:photoId/original", () => mockImage(1600, 1200)),

  http.post("/api/property-buildings/slice", async ({ request }) => {
    if (!isMockPropertyGroupsEnabled()) return mockErrors.notFound();
    const { size, cursor } = (await request.json()) as {
      size?: number | null;
      cursor?: string | null;
    };
    const groups = new Map<string, { address: string; propertyCount: number }>();
    for (const { address } of listedProperties()) {
      if (!address) continue;
      const key = addressKey(address);
      const group = groups.get(key) ?? { address, propertyCount: 0 };
      groups.set(key, { ...group, propertyCount: group.propertyCount + 1 });
    }
    const sorted = [...groups].sort(([a], [b]) => a.localeCompare(b, "ko"));
    const start = cursor ? Number(cursor.replace("building.", "")) : 0;
    const end = start + (size ?? 25);
    const hasNext = end < sorted.length;
    return HttpResponse.json({
      items: sorted.slice(start, end).map(([, group]) => ({ ...group, countCapped: false })),
      size: size ?? 25,
      hasNext,
      nextCursor: hasNext ? `building.${end}` : null,
    });
  }),

  http.post("/api/property-buildings/units", async ({ request }) => {
    if (!isMockPropertyGroupsEnabled()) return mockErrors.notFound();
    const { address, dong } = (await request.json()) as { address: string; dong?: string | null };
    if (!address.trim()) {
      return mockErrors.validation([{ field: "address", message: "주소를 입력해 주세요." }]);
    }
    const units = listedProperties()
      .filter((item) => addressKey(item.address ?? "") === addressKey(address))
      .map(toUnit)
      .sort(
        (a, b) =>
          compareNumber(a.dong, b.dong) ||
          compareNumber(a.ho, b.ho) ||
          a.property.propertyId - b.property.propertyId,
      );
    const dongs = new Map<string | null, number>();
    for (const unit of units) dongs.set(unit.dong, (dongs.get(unit.dong) ?? 0) + 1);
    const chosen = units.filter(
      (unit) => dong === undefined || dong === null || unit.dong === (dong || null),
    );
    return HttpResponse.json({
      address,
      propertyCount: units.length,
      countCapped: false,
      dongs: [...dongs].map(([name, propertyCount]) => ({ dong: name, propertyCount })),
      units: chosen.slice(0, UNIT_LIMIT).map(({ property, dong: unitDong, ho }) => ({
        propertyId: property.propertyId,
        name: property.name,
        addressDetail: property.addressDetail ?? null,
        dong: unitDong,
        ho,
        floor: null,
        registrationStage: property.registrationStage,
        occupancyStatus: property.occupancyStatus,
        exclusiveAreaSqm: property.exclusiveAreaSqm ?? null,
        offers: property.offers.filter(
          (offer) => offer.status === "AVAILABLE" || offer.status === "NEGOTIATING",
        ),
        coverPhoto: mockCoverPhoto(property),
        people: property.ownerOccupants
          .filter((item) => !item.endDate)
          .map((item) => ({
            customerId: item.customerId,
            name: item.customerName,
            phone: MOCK_PHONE,
            role: item.role,
          })),
      })),
      unitsTruncated: chosen.length > UNIT_LIMIT,
    });
  }),
];
