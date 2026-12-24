import type { CustomerDetail } from "@/features/customer/api/wire";
import type { PropertyDetailResponse } from "@/lib/api/contracts/property.schema";
import { buildMockContract } from "../handlers/contract";
import type { MockContract } from "../handlers/contract";
import { buildMockFee, buildMockSchedule } from "../handlers/contract-extra";
import type { MockFee, MockFollowup, MockSchedule } from "../handlers/contract-extra";
import { buildMockCustomer } from "../handlers/customer";
import { buildMockProperty } from "../handlers/property";
import { kstAt, kstDate, kstDayOfMonth } from "./clock";

/** 시연 데이터의 모든 값은 가상이다. 이름은 시연 접두, 전화는 010-0000-xxxx, 주소는 존재하지 않는 시연구다. */
export const DEMO_OFFICE_NAME = "시연 공인중개사사무소";

export type DemoRole = "OWNER" | "AGENT" | "DEPUTY";

export const DEMO_STAFF: ReadonlyArray<{
  membershipId: number;
  name: string;
  role: DemoRole;
  phone: string;
  email: string;
  qualificationNumber: string | null;
}> = [
  {
    membershipId: 1,
    name: "김대표",
    role: "OWNER",
    phone: "010-0000-0001",
    email: "demo-owner@example.com",
    qualificationNumber: "시연-0001",
  },
  {
    membershipId: 2,
    name: "이중개",
    role: "AGENT",
    phone: "010-0000-0002",
    email: "demo-agent@example.com",
    qualificationNumber: "시연-0002",
  },
  {
    membershipId: 3,
    name: "박보조",
    role: "AGENT",
    phone: "010-0000-0003",
    email: "demo-agent3@example.com",
    qualificationNumber: "시연-0003",
  },
  {
    membershipId: 4,
    name: "한중개",
    role: "AGENT",
    phone: "010-0000-0004",
    email: "demo-agent2@example.com",
    qualificationNumber: "시연-0004",
  },
];

export function staffName(membershipId: number): string {
  return DEMO_STAFF.find((item) => item.membershipId === membershipId)?.name ?? "담당자";
}

type CustomerRole = CustomerDetail["roles"][number];

type CustomerSpec = {
  id: number;
  name: string;
  roles: CustomerRole[];
  manager: number;
  createdDaysAgo: number;
  corporation?: boolean;
};

const CUSTOMER_SPECS: CustomerSpec[] = [
  { id: 301, name: "시연고객01", roles: ["DEMAND"], manager: 2, createdDaysAgo: 120 },
  { id: 302, name: "시연고객02", roles: ["DEMAND"], manager: 4, createdDaysAgo: 98 },
  { id: 303, name: "정수민", roles: ["DEMAND"], manager: 2, createdDaysAgo: 80 },
  { id: 304, name: "시연고객04", roles: ["DEMAND"], manager: 4, createdDaysAgo: 61 },
  { id: 305, name: "시연고객05", roles: ["DEMAND"], manager: 1, createdDaysAgo: 44 },
  { id: 306, name: "시연고객06", roles: ["DEMAND"], manager: 2, createdDaysAgo: 29 },
  { id: 307, name: "시연고객07", roles: ["OWNER"], manager: 2, createdDaysAgo: 150 },
  { id: 308, name: "시연고객08", roles: ["OWNER"], manager: 4, createdDaysAgo: 140 },
  { id: 309, name: "시연고객09", roles: ["OWNER", "DEMAND"], manager: 2, createdDaysAgo: 110 },
  { id: 310, name: "시연고객10", roles: ["OWNER"], manager: 1, createdDaysAgo: 90 },
  { id: 311, name: "시연고객11", roles: ["OWNER"], manager: 4, createdDaysAgo: 0 },
  {
    id: 312,
    name: "시연법인 가나다",
    roles: ["OWNER"],
    manager: 2,
    createdDaysAgo: 1,
    corporation: true,
  },
];

type OfferSpec = {
  dealType: "SALE" | "JEONSE" | "MONTHLY";
  status: "AVAILABLE" | "NEGOTIATING" | "COMPLETED";
  salePrice?: number;
  deposit?: number;
  rent?: number;
};

type PropertySpec = {
  id: number;
  name: string;
  categoryId: number;
  categoryName: string;
  address: string;
  detail: string;
  exclusive: number;
  supply: number;
  owner: number;
  manager: number;
  occupancy: "TENANT_OCCUPIED" | "VACANT" | "OWNER_OCCUPIED";
  createdDaysAgo: number;
  floor: number;
  offer?: OfferSpec;
};

const PROPERTY_SPECS: PropertySpec[] = [
  {
    id: 501,
    name: "시연 가나아파트 101동",
    categoryId: 6,
    categoryName: "아파트",
    address: "시연구 가나로 12",
    detail: "101동 1201호",
    exclusive: 59.8,
    supply: 75.2,
    owner: 307,
    manager: 2,
    occupancy: "TENANT_OCCUPIED",
    createdDaysAgo: 148,
    floor: 12,
    offer: { dealType: "MONTHLY", status: "AVAILABLE", deposit: 20_000_000, rent: 900_000 },
  },
  {
    id: 502,
    name: "시연 나다오피스텔",
    categoryId: 7,
    categoryName: "오피스텔",
    address: "시연구 다라로 34",
    detail: "502호",
    exclusive: 24.5,
    supply: 38.1,
    owner: 308,
    manager: 4,
    occupancy: "TENANT_OCCUPIED",
    createdDaysAgo: 138,
    floor: 5,
    offer: { dealType: "JEONSE", status: "NEGOTIATING", deposit: 150_000_000 },
  },
  {
    id: 503,
    name: "시연 다라빌",
    categoryId: 8,
    categoryName: "연립·다세대",
    address: "시연구 마바로 56",
    detail: "301호",
    exclusive: 49.3,
    supply: 61.7,
    owner: 309,
    manager: 2,
    occupancy: "TENANT_OCCUPIED",
    createdDaysAgo: 120,
    floor: 3,
    offer: { dealType: "JEONSE", status: "AVAILABLE", deposit: 250_000_000 },
  },
  {
    id: 504,
    name: "시연 라마타워",
    categoryId: 7,
    categoryName: "오피스텔",
    address: "시연구 사아로 78",
    detail: "1503호",
    exclusive: 29.1,
    supply: 44.6,
    owner: 310,
    manager: 1,
    occupancy: "TENANT_OCCUPIED",
    createdDaysAgo: 100,
    floor: 15,
    offer: { dealType: "MONTHLY", status: "AVAILABLE", deposit: 30_000_000, rent: 1_200_000 },
  },
  {
    id: 505,
    name: "성북 장위동 래미안 107동 503호",
    categoryId: 6,
    categoryName: "아파트",
    address: "서울특별시 성북구 장월로 60",
    detail: "107동 503호",
    exclusive: 84.9,
    supply: 112.3,
    owner: 311,
    manager: 4,
    occupancy: "TENANT_OCCUPIED",
    createdDaysAgo: 95,
    floor: 5,
  },
  {
    id: 506,
    name: "시연 바사아파트 202동",
    categoryId: 6,
    categoryName: "아파트",
    address: "시연구 카타로 21",
    detail: "202동 802호",
    exclusive: 84.9,
    supply: 112.3,
    owner: 312,
    manager: 2,
    occupancy: "VACANT",
    createdDaysAgo: 90,
    floor: 8,
    offer: { dealType: "SALE", status: "COMPLETED", salePrice: 780_000_000 },
  },
  {
    id: 507,
    name: "시연 사아주택",
    categoryId: 5,
    categoryName: "단독·다가구",
    address: "시연구 파하로 43",
    detail: "2층",
    exclusive: 66.0,
    supply: 66.0,
    owner: 307,
    manager: 2,
    occupancy: "VACANT",
    createdDaysAgo: 75,
    floor: 2,
    offer: { dealType: "JEONSE", status: "COMPLETED", deposit: 280_000_000 },
  },
  {
    id: 508,
    name: "시연 아자빌라",
    categoryId: 8,
    categoryName: "연립·다세대",
    address: "시연구 거너로 65",
    detail: "102호",
    exclusive: 41.2,
    supply: 52.8,
    owner: 308,
    manager: 4,
    occupancy: "VACANT",
    createdDaysAgo: 60,
    floor: 1,
    offer: { dealType: "MONTHLY", status: "NEGOTIATING", deposit: 15_000_000, rent: 700_000 },
  },
  {
    id: 509,
    name: "시연 자차아파트 303동",
    categoryId: 6,
    categoryName: "아파트",
    address: "시연구 더러로 87",
    detail: "303동 1004호",
    exclusive: 74.5,
    supply: 98.1,
    owner: 309,
    manager: 2,
    occupancy: "VACANT",
    createdDaysAgo: 50,
    floor: 10,
    offer: { dealType: "JEONSE", status: "AVAILABLE", deposit: 200_000_000 },
  },
  {
    id: 510,
    name: "시연 차카오피스텔",
    categoryId: 7,
    categoryName: "오피스텔",
    address: "시연구 머버로 19",
    detail: "810호",
    exclusive: 26.8,
    supply: 41.0,
    owner: 310,
    manager: 4,
    occupancy: "OWNER_OCCUPIED",
    createdDaysAgo: 35,
    floor: 8,
    offer: { dealType: "MONTHLY", status: "AVAILABLE", deposit: 10_000_000, rent: 650_000 },
  },
  {
    id: 511,
    name: "시연 카타타워",
    categoryId: 3,
    categoryName: "상가·사무실",
    address: "시연구 서어로 31",
    detail: "3층",
    exclusive: 112.6,
    supply: 140.2,
    owner: 311,
    manager: 1,
    occupancy: "VACANT",
    createdDaysAgo: 0,
    floor: 3,
    offer: { dealType: "SALE", status: "AVAILABLE", salePrice: 1_150_000_000 },
  },
  {
    id: 512,
    name: "시연 타파주택",
    categoryId: 5,
    categoryName: "단독·다가구",
    address: "시연구 저처로 53",
    detail: "전체",
    exclusive: 132.0,
    supply: 132.0,
    owner: 312,
    manager: 2,
    occupancy: "OWNER_OCCUPIED",
    createdDaysAgo: 1,
    floor: 1,
    offer: { dealType: "SALE", status: "AVAILABLE", salePrice: 920_000_000 },
  },
];

type ContractSpec = {
  id: number;
  propertyId: number;
  deal: "SALE" | "JEONSE" | "MONTHLY";
  status: "DRAFT" | "SIGNED";
  /** 임대 만기까지 남은 일수. 음수면 이미 지난 만기. */
  leaseEndOffset?: number;
  termDays?: number;
  /** 체결일을 이번 달 안에 둔다. start는 월 첫날, mid는 월 중간. */
  signedThisMonth?: "start" | "mid";
  /** 임대 시작이 앞으로 올 때 오늘부터의 일수. */
  leaseStartOffset?: number;
  deposit?: number;
  rent?: number;
  salePrice?: number;
  balanceOffset?: number;
  manager: number;
  tenant: string;
  /** 합의 수수료와 이미 받은 금액. */
  fee: number;
  received: number;
  buyerFee?: number;
  documents: Array<"SALES_CONTRACT" | "DISCLOSURE_STATEMENT">;
};

const CONTRACT_SPECS: ContractSpec[] = [
  {
    id: 9101,
    propertyId: 501,
    deal: "MONTHLY",
    status: "SIGNED",
    leaseEndOffset: 14,
    termDays: 365,
    deposit: 20_000_000,
    rent: 900_000,
    manager: 2,
    tenant: "시연임차01",
    fee: 350_000,
    received: 350_000,
    documents: ["SALES_CONTRACT", "DISCLOSURE_STATEMENT"],
  },
  {
    id: 9102,
    propertyId: 502,
    deal: "JEONSE",
    status: "SIGNED",
    leaseEndOffset: 35,
    termDays: 730,
    deposit: 250_000_000,
    manager: 4,
    tenant: "시연임차02",
    fee: 1_200_000,
    received: 1_200_000,
    documents: ["SALES_CONTRACT", "DISCLOSURE_STATEMENT"],
  },
  {
    id: 9103,
    propertyId: 503,
    deal: "JEONSE",
    status: "SIGNED",
    leaseEndOffset: 60,
    termDays: 730,
    deposit: 310_000_000,
    manager: 2,
    tenant: "시연임차03",
    fee: 1_350_000,
    received: 1_350_000,
    documents: ["SALES_CONTRACT", "DISCLOSURE_STATEMENT"],
  },
  {
    id: 9104,
    propertyId: 504,
    deal: "MONTHLY",
    status: "SIGNED",
    leaseEndOffset: 82,
    termDays: 365,
    deposit: 30_000_000,
    rent: 1_200_000,
    manager: 1,
    tenant: "시연임차04",
    fee: 450_000,
    received: 450_000,
    documents: ["SALES_CONTRACT", "DISCLOSURE_STATEMENT"],
  },
  {
    id: 9105,
    propertyId: 505,
    deal: "MONTHLY",
    status: "SIGNED",
    leaseEndOffset: 100,
    termDays: 365,
    deposit: 50_000_000,
    rent: 2_400_000,
    manager: 4,
    tenant: "시연임차05",
    fee: 900_000,
    received: 900_000,
    documents: ["SALES_CONTRACT", "DISCLOSURE_STATEMENT"],
  },
  {
    id: 9106,
    propertyId: 506,
    deal: "SALE",
    status: "SIGNED",
    signedThisMonth: "start",
    salePrice: 780_000_000,
    balanceOffset: 10,
    manager: 2,
    tenant: "시연매수인06",
    fee: 3_900_000,
    buyerFee: 3_900_000,
    received: 1_500_000,
    documents: ["SALES_CONTRACT"],
  },
  {
    id: 9107,
    propertyId: 507,
    deal: "JEONSE",
    status: "SIGNED",
    signedThisMonth: "mid",
    leaseStartOffset: 20,
    termDays: 730,
    deposit: 280_000_000,
    balanceOffset: 15,
    manager: 2,
    tenant: "시연임차07",
    fee: 1_300_000,
    received: 500_000,
    documents: ["SALES_CONTRACT"],
  },
  {
    id: 9108,
    propertyId: 508,
    deal: "MONTHLY",
    status: "DRAFT",
    deposit: 15_000_000,
    rent: 700_000,
    manager: 4,
    tenant: "시연임차08",
    fee: 0,
    received: 0,
    documents: [],
  },
  {
    id: 9109,
    propertyId: 509,
    deal: "JEONSE",
    status: "SIGNED",
    leaseEndOffset: -10,
    termDays: 730,
    deposit: 200_000_000,
    manager: 2,
    tenant: "시연임차09",
    fee: 1_000_000,
    received: 1_000_000,
    documents: ["SALES_CONTRACT", "DISCLOSURE_STATEMENT"],
  },
];

export type DemoCatalog = {
  customers: CustomerDetail[];
  properties: PropertyDetailResponse[];
  contracts: MockContract[];
  fees: Record<number, MockFee[]>;
  schedules: Record<number, MockSchedule[]>;
  followups: Record<number, MockFollowup[]>;
  /** 계약 번호 → 임대 만기 임박(오늘부터 90일 이내) 여부. 만기 업무와 홈 집계가 이 목록에서 나온다. */
  expiringContractIds: number[];
  createdAtByCustomer: Record<number, string>;
};

function phoneOf(id: number): string {
  return `010-0000-${String(id).padStart(4, "0")}`;
}

function customerById(id: number): CustomerSpec {
  const found = CUSTOMER_SPECS.find((item) => item.id === id);
  if (!found) throw new Error(`demo customer ${id}`);
  return found;
}

function propertyById(id: number): PropertySpec {
  const found = PROPERTY_SPECS.find((item) => item.id === id);
  if (!found) throw new Error(`demo property ${id}`);
  return found;
}

export function demoPropertySpec(id: number): PropertySpec {
  return propertyById(id);
}

export function demoCustomerName(id: number): string {
  return customerById(id).name;
}

export const DEMO_PROPERTY_IDS = PROPERTY_SPECS.map((item) => item.id);
export const DEMO_CUSTOMER_IDS = CUSTOMER_SPECS.map((item) => item.id);

function vatSplit(total: number): { supply: number; tax: number } {
  const supply = Math.round(total / 1.1);
  return { supply, tax: total - supply };
}

function buildContract(nowMs: number, spec: ContractSpec): MockContract {
  const property = propertyById(spec.propertyId);
  const owner = customerById(property.owner);
  const dayOfMonth = kstDayOfMonth(nowMs);
  const monthStartOffset = -(dayOfMonth - 1);
  const midOffset = -Math.floor((dayOfMonth - 1) / 2);
  const isLease = spec.deal !== "SALE";
  const term = spec.termDays ?? 365;

  let leaseEndOffset: number | null = null;
  let leaseStartOffset: number | null = null;
  if (isLease && spec.status === "SIGNED") {
    if (spec.leaseEndOffset !== undefined) {
      leaseEndOffset = spec.leaseEndOffset;
      leaseStartOffset = leaseEndOffset - term + 1;
    } else if (spec.leaseStartOffset !== undefined) {
      leaseStartOffset = spec.leaseStartOffset;
      leaseEndOffset = leaseStartOffset + term - 1;
    }
  }
  if (isLease && spec.status === "DRAFT") {
    leaseStartOffset = 30;
    leaseEndOffset = 30 + term - 1;
  }
  let signedOffset: number | null = null;
  if (spec.status === "SIGNED") {
    if (spec.signedThisMonth === "start") signedOffset = monthStartOffset;
    else if (spec.signedThisMonth === "mid") signedOffset = midOffset;
    else signedOffset = (leaseStartOffset ?? -30) - 14;
  }
  const balanceOffset = spec.balanceOffset ?? leaseStartOffset;
  const signedDate = signedOffset === null ? null : kstDate(nowMs, signedOffset);
  const createdAt = kstAt(nowMs, signedOffset ?? -3, 10);
  const manager = DEMO_STAFF.find((item) => item.membershipId === spec.manager);
  const managerName = manager?.name ?? "담당자";
  const signed = spec.status === "SIGNED";

  const leaseStartDate = leaseStartOffset === null ? null : kstDate(nowMs, leaseStartOffset);
  const leaseEndDate = leaseEndOffset === null ? null : kstDate(nowMs, leaseEndOffset);
  const today = kstDate(nowMs, 0);
  let leasePeriodStatus: string | null = null;
  if (signed && isLease && leaseStartDate && leaseEndDate) {
    if (leaseEndDate < today) leasePeriodStatus = "MATURITY_CONFIRMATION_NEEDED";
    else if (leaseStartDate <= today) leasePeriodStatus = "IN_PROGRESS";
    else leasePeriodStatus = "BEFORE_START";
  }
  const settlementStatus = !signed
    ? "UNDECIDED"
    : spec.received >= spec.fee + (spec.buyerFee ?? 0)
      ? "COMPLETE"
      : spec.received > 0
        ? "PARTIAL"
        : "SCHEDULED";
  const followupOpen =
    signed && isLease && leaseEndOffset !== null && leaseEndOffset >= 0 && leaseEndOffset <= 90;

  const revisionId = spec.id * 10 + 1;
  const parties = {
    sellerLandlordParties: [
      {
        partyId: spec.id * 100 + 1,
        sequenceNo: 1,
        name: owner.name,
        phone: phoneOf(owner.id),
        customerId: owner.id,
      },
    ],
    buyerTenantParties: [
      {
        partyId: spec.id * 100 + 2,
        sequenceNo: 1,
        name: spec.tenant,
        phone: `010-0000-${String(spec.id - 8200).padStart(4, "0")}`,
        customerId: null,
      },
    ],
  };

  const base = buildMockContract(
    {
      contractId: spec.id,
      propertyId: spec.propertyId,
      propertyAddress: property.address,
      managingMembershipId: spec.manager,
      managingMemberName: managerName,
      dealType: spec.deal,
      contractStatus: spec.status,
      leasePeriodStatus,
      settlementStatus,
      signedDate,
      depositAmount: spec.deposit ?? null,
      monthlyRentAmount: spec.rent ?? null,
      salePrice: spec.salePrice ?? null,
      leaseStartDate,
      leaseEndDate,
      balanceDueDate:
        balanceOffset === null || balanceOffset === undefined
          ? null
          : kstDate(nowMs, balanceOffset),
      currentRevisionId: signed ? revisionId : null,
      documents: spec.documents.map((type, index) => ({
        documentId: spec.id * 10 + index + 1,
        documentType: type,
        versionNo: 1,
        contractRevisionId: revisionId,
        writtenDate: signedDate,
        deliveredDate: signedDate,
        datePendingReason: null,
        retentionYears: 5,
        retentionEndDate: kstDate(nowMs, (signedOffset ?? 0) + 5 * 365),
        piiMaskingConfirmed: true,
        supersedesDocumentId: null,
      })),
      ...parties,
      openFollowupTaskCount: followupOpen ? 1 : 0,
      createdAt,
      updatedAt: createdAt,
    },
    {
      propertyAddress: property.address,
      managingMembershipId: spec.manager,
      managingMemberName: managerName,
    },
  );
  if (!signed || signedOffset === null) return base;
  const effectiveAt = kstAt(nowMs, signedOffset, 0);
  return {
    ...base,
    revisions: base.revisions.map((item) => ({
      ...item,
      effectiveAt,
      recordedAt: createdAt,
      recordedByMembershipId: spec.manager,
    })),
    history: base.history.map((item) => ({
      ...item,
      effectiveAt,
      createdAt,
      changedByMembershipId: spec.manager,
      changedByMemberName: managerName,
    })),
  };
}

function buildFees(nowMs: number, spec: ContractSpec, contract: MockContract): MockFee[] {
  if (spec.status !== "SIGNED") return [];
  const signedOffset = daysFromToday(nowMs, contract.detail.signedDate ?? kstDate(nowMs));
  const entries: Array<{
    side: "SELLER_LANDLORD" | "BUYER_TENANT";
    amount: number;
    received: number;
  }> = [{ side: "SELLER_LANDLORD", amount: spec.fee, received: spec.received }];
  if (spec.buyerFee) entries.push({ side: "BUYER_TENANT", amount: spec.buyerFee, received: 0 });
  return entries.map((entry, index) => {
    const party =
      entry.side === "SELLER_LANDLORD"
        ? contract.detail.sellerLandlordParties[0]
        : contract.detail.buyerTenantParties[0];
    const feeId = spec.id * 10 + index + 1;
    const split = vatSplit(entry.amount);
    const stamp = kstAt(nowMs, signedOffset, 11);
    return buildMockFee({
      feeId,
      payerType: entry.side,
      payerPartyId: party?.partyId ?? spec.id * 100 + 1,
      payerName: party?.name ?? "",
      agreedFeeAmount: entry.amount,
      vatIncluded: true,
      supplyAmount: split.supply,
      taxAmount: split.tax,
      totalAmount: entry.amount,
      billedAt: stamp,
      dueAt: null,
      netReceivedAmount: entry.received,
      revisions: [
        {
          revisionId: feeId * 10 + 1,
          revisionType: "INITIAL",
          effectiveDate: kstDate(nowMs, signedOffset),
          totalAmount: entry.amount,
          reason: null,
          supersedesRevisionId: null,
          isSuperseded: false,
        },
      ],
      transactions:
        entry.received > 0
          ? [
              {
                transactionId: feeId * 10 + 1,
                transactionType: "RECEIPT",
                amount: entry.received,
                actualDate: kstDate(nowMs, Math.min(0, signedOffset + 3)),
                memo: null,
                supersedesTransactionId: null,
                correctionReason: null,
                recordedAt: kstAt(nowMs, Math.min(0, signedOffset + 3), 15),
                isSuperseded: false,
              },
            ]
          : [],
    });
  });
}

function daysFromToday(nowMs: number, date: string): number {
  return Math.round((Date.parse(date) - Date.parse(kstDate(nowMs))) / 86_400_000);
}

function buildSchedules(nowMs: number, spec: ContractSpec, contract: MockContract): MockSchedule[] {
  const detail = contract.detail;
  if (spec.status !== "SIGNED" || !detail.signedDate) return [];
  const total = spec.salePrice ?? spec.deposit ?? 0;
  if (total === 0) return [];
  const down = Math.round(total / 10);
  const signedOffset = daysFromToday(nowMs, detail.signedDate);
  const balanceDate = detail.balanceDueDate ?? detail.signedDate;
  const balanceOffset = daysFromToday(nowMs, balanceDate);
  const balancePaid = balanceOffset <= 0;
  const transaction = (id: number, amount: number, offset: number) => ({
    transactionId: id,
    actualAmount: amount,
    actualDate: kstDate(nowMs, offset),
    confirmedByMembershipId: spec.manager,
    confirmedByMemberName: staffName(spec.manager),
    confirmedAt: kstAt(nowMs, offset, 16),
    supersedesTransactionId: null,
    correctionReason: null,
    isSuperseded: false,
  });
  return [
    buildMockSchedule({
      scheduleId: spec.id * 10 + 1,
      installmentType: "DEPOSIT",
      sequenceNo: 1,
      scheduledDate: detail.signedDate,
      scheduledAmount: down,
      actualPaidTotal: down,
      paymentStatus: "PAID",
      transactions: [transaction(spec.id * 100 + 1, down, signedOffset)],
    }),
    buildMockSchedule({
      scheduleId: spec.id * 10 + 2,
      installmentType: "BALANCE",
      sequenceNo: 1,
      scheduledDate: balanceDate,
      scheduledAmount: total - down,
      actualPaidTotal: balancePaid ? total - down : 0,
      paymentStatus: balancePaid ? "PAID" : "UNPAID",
      transactions: balancePaid
        ? [transaction(spec.id * 100 + 2, total - down, balanceOffset)]
        : [],
    }),
  ];
}

const FOLLOWUP_TASK_BASE = 7200;

/** 홈의 만기 후속업무가 가리키는 업무 번호. 계약 번호 순서대로 7201부터 붙는다. */
export function followupTaskIdOf(contractId: number, expiringIds: number[]): number {
  return FOLLOWUP_TASK_BASE + expiringIds.indexOf(contractId) + 1;
}

export function buildCatalog(nowMs: number): DemoCatalog {
  const contracts = CONTRACT_SPECS.map((spec) => buildContract(nowMs, spec));
  const today = kstDate(nowMs);
  const limit = kstDate(nowMs, 90);
  const expiringContractIds = contracts
    .filter(
      ({ detail }) =>
        detail.contractStatus === "SIGNED" &&
        detail.dealType !== "SALE" &&
        detail.leaseEndDate !== null &&
        detail.leaseEndDate !== undefined &&
        detail.leaseEndDate >= today &&
        detail.leaseEndDate <= limit,
    )
    .map(({ detail }) => detail.contractId);

  const fees: Record<number, MockFee[]> = {};
  const schedules: Record<number, MockSchedule[]> = {};
  const followups: Record<number, MockFollowup[]> = {};
  CONTRACT_SPECS.forEach((spec, index) => {
    const contract = contracts[index];
    if (!contract) return;
    const feeList = buildFees(nowMs, spec, contract);
    if (feeList.length > 0) fees[spec.id] = feeList;
    const scheduleList = buildSchedules(nowMs, spec, contract);
    if (scheduleList.length > 0) schedules[spec.id] = scheduleList;
    if (expiringContractIds.includes(spec.id)) {
      followups[spec.id] = [
        {
          taskId: followupTaskIdOf(spec.id, expiringContractIds),
          taskType: "D90_FOLLOWUP",
          reportTarget: null,
          reportBasis: null,
          targetDate: contract.detail.leaseEndDate ?? today,
          submitted: false,
          submittedAt: null,
          officeId: 12,
          version: 1,
        },
      ];
    }
  });

  const properties: PropertyDetailResponse[] = PROPERTY_SPECS.map((spec) => {
    const owner = customerById(spec.owner);
    const manager = DEMO_STAFF.find((item) => item.membershipId === spec.manager);
    const contract = contracts.find(({ detail }) => detail.propertyId === spec.id);
    const createdAt = kstAt(nowMs, -spec.createdDaysAgo, 10);
    const offers: PropertyDetailResponse["offers"] = spec.offer
      ? [
          {
            offerId: spec.id * 10 + 1,
            dealType: spec.offer.dealType,
            status: spec.offer.status,
            salePrice: spec.offer.salePrice ?? null,
            depositAmount: spec.offer.deposit ?? null,
            monthlyRentAmount: spec.offer.rent ?? null,
            premiumAmount: null,
          },
        ]
      : [];
    const customFields: PropertyDetailResponse["customFields"] =
      spec.categoryId === 6 || spec.categoryId === 3
        ? [
            {
              fieldDefinitionId: spec.categoryId === 6 ? 33 : 41,
              fieldName: "해당층",
              fieldType: "NUMBER",
              value: spec.floor,
            },
          ]
        : [];
    return buildMockProperty({
      propertyId: spec.id,
      name: spec.name,
      categoryId: spec.categoryId,
      categoryName: spec.categoryName,
      address: spec.address,
      addressDetail: spec.detail,
      managingMembershipId: spec.manager,
      managingMemberName: manager?.name ?? null,
      exclusiveAreaSqm: spec.exclusive,
      supplyAreaSqm: spec.supply,
      occupancyStatus: spec.occupancy,
      maintenanceFeeAmount: 150_000,
      maintenanceFeeItems: "수도·인터넷 포함",
      description: "시연용 가상 매물입니다.",
      customFields,
      offers,
      ownerOccupants: [
        {
          linkId: spec.id * 10 + 1,
          customerId: owner.id,
          customerName: owner.name,
          role: "OWNER",
          startDate: kstDate(nowMs, -spec.createdDaysAgo - 400),
          endDate: null,
        },
      ],
      contracts: contract
        ? [
            {
              contractId: contract.detail.contractId,
              dealType: contract.detail.dealType as "SALE" | "JEONSE" | "MONTHLY",
              contractStatus: contract.detail.contractStatus as "DRAFT" | "SIGNED",
              signedDate: contract.detail.signedDate ?? null,
              leaseStartDate: contract.detail.leaseStartDate ?? null,
              leaseEndDate: contract.detail.leaseEndDate ?? null,
            },
          ]
        : [],
      leaseEndDate:
        contract && contract.detail.contractStatus === "SIGNED"
          ? (contract.detail.leaseEndDate ?? null)
          : null,
      leaseEndSource:
        contract && contract.detail.contractStatus === "SIGNED" && contract.detail.leaseEndDate
          ? "CONTRACT"
          : null,
      createdAt,
      updatedAt: createdAt,
    });
  });

  const createdAtByCustomer: Record<number, string> = {};
  const customers: CustomerDetail[] = CUSTOMER_SPECS.map((spec) => {
    const createdAt = kstAt(nowMs, -spec.createdDaysAgo, 9, 30);
    createdAtByCustomer[spec.id] = createdAt;
    const ownedContracts = contracts.filter(({ detail }) =>
      detail.sellerLandlordParties.some((party) => party.customerId === spec.id),
    );
    const contractItem = (item: MockContract) => {
      const property = propertyById(item.detail.propertyId);
      return {
        contractId: item.detail.contractId,
        propertyId: property.id,
        propertyName: property.name,
        dealType: item.detail.dealType as "SALE" | "JEONSE" | "MONTHLY",
        contractStatus: item.detail.contractStatus as "DRAFT" | "SIGNED",
        signedDate: item.detail.signedDate ?? null,
        leaseStartDate: item.detail.leaseStartDate ?? null,
        leaseEndDate: item.detail.leaseEndDate ?? null,
      };
    };
    const isPast = (item: MockContract) =>
      item.detail.leaseEndDate !== null &&
      item.detail.leaseEndDate !== undefined &&
      item.detail.leaseEndDate < today;
    const owned = PROPERTY_SPECS.filter((item) => item.owner === spec.id);
    return buildMockCustomer({
      customerId: spec.id,
      name: spec.name,
      isCorporation: spec.corporation === true,
      roles: spec.roles,
      phone: spec.corporation ? "02-0000-0000" : phoneOf(spec.id),
      email: spec.corporation ? null : `demo-customer${spec.id}@example.com`,
      managingMembershipId: spec.manager,
      memo: null,
      dataSource: "방문상담",
      retentionUntil: kstDate(nowMs, 3 * 365),
      relatedProperties: owned.map((item) => ({
        propertyId: item.id,
        propertyName: item.name,
        role: "OWNER" as const,
        startDate: kstDate(nowMs, -item.createdDaysAgo - 400),
        endDate: null,
        linkId: item.id * 10 + 1,
        interestId: null,
        note: null,
      })),
      upcomingContracts: ownedContracts.filter((item) => !isPast(item)).map(contractItem),
      pastContracts: ownedContracts.filter(isPast).map(contractItem),
      createdAt,
      updatedAt: createdAt,
    });
  });

  return {
    customers,
    properties,
    contracts,
    fees,
    schedules,
    followups,
    expiringContractIds,
    createdAtByCustomer,
  };
}
