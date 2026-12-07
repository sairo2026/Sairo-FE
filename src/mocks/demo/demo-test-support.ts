import { vi } from "vitest";
import type { ZodType } from "zod";
import { HomeCalendarWireSchema, HomeSummaryWireSchema } from "@/features/home/api/wire";
import { InvoiceListWireSchema, SubscriptionWireSchema } from "@/features/billing/api/wire";
import { LaunchPaidPromotionSchema } from "@/features/billing/api/launch-paid-promotion.api";
import { PublicLaunchOfferResponseSchema } from "@/lib/api/contracts/billing.schema";
import { CustomerDetailWireSchema } from "@/features/customer/api/wire";
import {
  MembershipStatusWireSchema,
  OfficeMembershipListWireSchema,
} from "@/features/office/api/office.api";
import { MeResponseSchema } from "@/lib/api/contracts/auth.schema";
import {
  ContractDetailResponseSchema,
  ContractFeeListResponseSchema,
  ContractFollowupTaskListResponseSchema,
  ContractListResponseSchema,
  ContractPaymentScheduleListResponseSchema,
  ContractRevisionListResponseSchema,
} from "@/lib/api/contracts/contract.schema";
import {
  CustomerConsultationListResponseSchema,
  CustomerListResponseSchema,
} from "@/lib/api/contracts/customer.schema";
import {
  EmploymentRosterListResponseSchema,
  MembershipDetailResponseSchema,
  OfficeDetailResponseSchema,
} from "@/lib/api/contracts/office.schema";
import {
  PropertyDetailResponseSchema,
  PropertyListResponseSchema,
} from "@/lib/api/contracts/property.schema";
import {
  AccessApprovalHistoryResponseSchema,
  VisitCoordinationDetailResponseSchema,
  VisitCoordinationListResponseSchema,
  VisitRequestDetailResponseSchema,
  VisitRequestListResponseSchema,
  VisitRequestNoticeListResponseSchema,
} from "@/lib/api/contracts/visit.schema";
import {
  MonthlyMemoResponseSchema,
  MonthlySettlementListResponseSchema,
  MonthlySettlementResponseSchema,
  NotificationListResponseSchema,
  SettlementDetailsResponseSchema,
  TaskListResponseSchema,
} from "@/lib/api/contracts/work.schema";
import { resetMockAccountState } from "../handlers/account";
import { resetMockAuthState } from "../handlers/auth";
import { resetBillingState } from "../handlers/billing";
import { resetMockContractState } from "../handlers/contract";
import { resetMockContractExtraState } from "../handlers/contract-extra";
import { resetMockCustomerState } from "../handlers/customer";
import { resetMockOfficeState } from "../handlers/office";
import { resetMockPropertyState } from "../handlers/property";
import { resetSettingsState } from "../handlers/settings";
import { resetMockVisitState } from "../handlers/visit";
import { resetMockVisitRequestState } from "../handlers/visit-request";
import { resetMockWorkState } from "../handlers/work";
import { applyDemoSeed } from "./apply";
import { kstMonth } from "./clock";

export type Json = Record<string, unknown>;
export type Page<T> = { items: T[]; totalElements: number };

export function resetEverything(): void {
  resetMockAuthState();
  resetMockAccountState();
  resetMockWorkState();
  resetMockPropertyState();
  resetMockCustomerState();
  resetMockContractState();
  resetMockContractExtraState();
  resetMockVisitState();
  resetMockVisitRequestState();
  resetMockOfficeState();
  resetSettingsState();
  resetBillingState();
}

export async function get<T = Json>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path} ${response.status}`);
  return (await response.json()) as T;
}

/** 날짜만 가짜 시계로 바꿔(타이머는 그대로 두어 msw가 멈추지 않게 한다) 시연 데이터를 채우고 기준 시각을 돌려준다. */
export function seedAt(iso: string, storedRole: string | null = null): number {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(iso));
  applyDemoSeed({ nowMs: Date.now(), storedRole });
  return Date.now();
}

export type CrawlTarget = { path: string; schema: ZodType | null };

const DETAIL_METRICS = [
  "propertyCountTotal",
  "customerCountTotal",
  "firstInquiryCount",
  "visitCompletedCount",
  "coordinationEndedCount",
  "contractSignedCount",
  "leaseMaturityCount",
  "agreedFeeTotal",
  "actualFeeReceivedTotal",
  "outstandingAmount",
];

/** 시연 화면이 읽는 주요 조회를 화면이 쓰는 응답 스키마와 함께 모은다. */
export async function crawlTargets(nowMs: number): Promise<CrawlTarget[]> {
  const targets: CrawlTarget[] = [
    { path: "/api/home", schema: HomeSummaryWireSchema },
    { path: "/api/tasks?size=100", schema: TaskListResponseSchema },
    { path: "/api/notifications?size=100", schema: NotificationListResponseSchema },
    { path: "/api/customers?size=100", schema: CustomerListResponseSchema },
    { path: "/api/properties?size=100", schema: PropertyListResponseSchema },
    { path: "/api/contracts?size=100", schema: ContractListResponseSchema },
    { path: "/api/contracts?leaseEndWithinDays=90", schema: ContractListResponseSchema },
    { path: "/api/visit-coordinations?size=100", schema: VisitCoordinationListResponseSchema },
    { path: "/api/visit-request-notices", schema: VisitRequestNoticeListResponseSchema },
    { path: "/api/offices/current", schema: OfficeDetailResponseSchema },
    { path: "/api/offices/current/memberships?size=100", schema: OfficeMembershipListWireSchema },
    {
      path: "/api/offices/current/memberships?status=PENDING",
      schema: OfficeMembershipListWireSchema,
    },
    { path: "/api/offices/current/employment-roster", schema: EmploymentRosterListResponseSchema },
    { path: "/api/memberships/me", schema: MembershipStatusWireSchema },
    { path: "/api/me", schema: MeResponseSchema },
    { path: "/api/subscriptions/current", schema: SubscriptionWireSchema },
    { path: "/api/billing/invoices", schema: InvoiceListWireSchema },
    { path: "/api/public/launch-offer", schema: PublicLaunchOfferResponseSchema },
    {
      path: "/api/subscriptions/launch-paid-promotion?planCode=BUSINESS",
      schema: LaunchPaidPromotionSchema,
    },
    { path: "/api/settlements", schema: MonthlySettlementListResponseSchema },
  ];
  const customers = await get<Page<{ customerId: number }>>("/api/customers?size=100");
  for (const item of customers.items) {
    targets.push(
      { path: `/api/customers/${item.customerId}`, schema: CustomerDetailWireSchema },
      {
        path: `/api/customers/${item.customerId}/consultations`,
        schema: CustomerConsultationListResponseSchema,
      },
    );
  }
  const properties = await get<Page<{ propertyId: number }>>("/api/properties?size=100");
  for (const item of properties.items) {
    targets.push(
      { path: `/api/properties/${item.propertyId}`, schema: PropertyDetailResponseSchema },
      {
        path: `/api/properties/${item.propertyId}/access-approvals`,
        schema: AccessApprovalHistoryResponseSchema,
      },
    );
  }
  const contracts = await get<Page<{ contractId: number }>>("/api/contracts?size=100");
  for (const item of contracts.items) {
    const base = `/api/contracts/${item.contractId}`;
    targets.push(
      { path: base, schema: ContractDetailResponseSchema },
      { path: `${base}/fees`, schema: ContractFeeListResponseSchema },
      { path: `${base}/payment-schedules`, schema: ContractPaymentScheduleListResponseSchema },
      { path: `${base}/followup-tasks`, schema: ContractFollowupTaskListResponseSchema },
      { path: `${base}/revisions`, schema: ContractRevisionListResponseSchema },
    );
  }
  const coordinations = await get<Page<{ coordinationId: number }>>(
    "/api/visit-coordinations?size=100",
  );
  for (const item of coordinations.items) {
    const base = `/api/visit-coordinations/${item.coordinationId}`;
    targets.push(
      { path: base, schema: VisitCoordinationDetailResponseSchema },
      { path: `${base}/visit-requests`, schema: VisitRequestListResponseSchema },
    );
    const requests = await get<{ items: Array<{ requestId: number }> }>(`${base}/visit-requests`);
    for (const request of requests.items) {
      targets.push({
        path: `/api/visit-requests/${request.requestId}`,
        schema: VisitRequestDetailResponseSchema,
      });
    }
  }
  for (const id of [1, 2, 3, 4, 5]) {
    targets.push({ path: `/api/memberships/${id}`, schema: MembershipDetailResponseSchema });
  }
  for (const yearMonth of [kstMonth(nowMs), kstMonth(nowMs, -2)]) {
    targets.push(
      { path: `/api/settlements/${yearMonth}`, schema: MonthlySettlementResponseSchema },
      { path: `/api/settlements/${yearMonth}/memo`, schema: MonthlyMemoResponseSchema },
    );
    for (const metric of DETAIL_METRICS) {
      targets.push({
        path: `/api/settlements/${yearMonth}/details?metric=${metric}&size=100`,
        schema: SettlementDetailsResponseSchema,
      });
    }
  }
  const home = await get<{ calendarDays: Array<{ date: string }> }>("/api/home");
  for (const day of home.calendarDays) {
    targets.push({ path: `/api/home/calendar?date=${day.date}`, schema: HomeCalendarWireSchema });
  }
  return targets;
}
