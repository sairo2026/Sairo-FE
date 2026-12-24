import type {
  EmploymentRosterListResponse,
  MembershipDetailResponse,
  MembershipStatusResponse,
} from "@/lib/api/contracts/office.schema";
import { getMockMe, setMockMe } from "../handlers/account";
import { MOCK_ACTIVE_CONTEXT, setMockAuthContext } from "../handlers/auth";
import {
  billingState,
  buildInvoiceItem,
  buildSubscription,
  openMockPaidPromotion,
  setMockLaunchOfferPublished,
} from "../handlers/billing";
import { setMockContractState } from "../handlers/contract";
import { migrationState } from "../handlers/migration";
import { getMockContractExtraState } from "../handlers/contract-extra";
import { setMockCustomerState } from "../handlers/customer";
import { MOCK_OFFICE, buildMockMember, setMockOfficeState } from "../handlers/office";
import { setMockPropertyState } from "../handlers/property";
import { settingsState } from "../handlers/settings";
import { setMockVisitState } from "../handlers/visit";
import { getMockVisitFollowState, setMockVisitFollowState } from "../handlers/visit-follow";
import { setMockVisitRequestState } from "../handlers/visit-request";
import { setMockWorkState } from "../handlers/work";
import { buildActivity } from "./activity";
import type { DemoActivity } from "./activity";
import { DEMO_OFFICE_NAME, DEMO_STAFF, buildCatalog } from "./catalog";
import type { DemoCatalog, DemoRole } from "./catalog";
import { kstAt, kstDate, kstMonth, kstStamp } from "./clock";
import { patchDemoExports, resetDemoImportState } from "./import-engine/handlers";
import { DEMO_IMPORT_MONTHLY_LIMIT } from "./import-engine/limit";
import { createDemoSettlement } from "./settlement";

const ROLE_STORAGE_KEY = "sairo-mock-office-role";

function readStoredRole(): string | null {
  try {
    return window.localStorage.getItem(ROLE_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** 저장소 값(OWNER, AGENT_OVERDUE 같은 점검용 값 포함)에서 화면 인물의 역할을 정한다. 값이 없거나 모르면 대표다. */
function personaOf(stored: string | null): DemoRole {
  if (stored === null) return "OWNER";
  if (stored.startsWith("AGENT")) return "AGENT";
  // 예전에 저장된 보조 직원 값은 모두 같은 직원으로 본다(역할은 대표와 직원 둘뿐이다).
  if (stored.startsWith("DEPUTY")) return "AGENT";
  return "OWNER";
}

export type DemoSeedOptions = {
  /** 시험에서 기준 시각을 고정할 때 쓴다. 기본은 지금이다. */
  nowMs?: number;
  /** 시험에서 저장된 역할 값을 직접 줄 때 쓴다. 기본은 브라우저 저장소 값이다. */
  storedRole?: string | null;
};

/** 새 정액 요금제 기준 월 금액(부가세 포함): 1명 개인, 3명 이하 프로, 5명 이하 비즈니스. */
function plannedAmount(memberCount: number): number {
  if (memberCount <= 1) return 39000;
  if (memberCount <= 3) return 59000;
  return 79000;
}

function buildMembers(nowMs: number, catalog: DemoCatalog, activity: DemoActivity) {
  const approvedAt = kstAt(nowMs, -190, 10);
  const members = [
    ...DEMO_STAFF.map((staff) =>
      buildMockMember({
        membershipId: staff.membershipId,
        displayName: staff.name,
        role: staff.role,
        qualificationNumber: staff.qualificationNumber,
        approvedAt,
        createdAt: approvedAt,
        updatedAt: approvedAt,
        requestSource: staff.role === "OWNER" ? "REGISTRATION" : "REQUEST",
      }),
    ),
    buildMockMember({
      membershipId: 5,
      displayName: "정신입",
      status: "PENDING",
      approvedAt: null,
      billable: false,
      employmentReportConfirmed: false,
      trainingConfirmed: false,
      qualificationNumber: "시연-0005",
      createdAt: kstAt(nowMs, -1, 9),
      updatedAt: kstAt(nowMs, -1, 9),
    }),
  ];
  const detailFor = (membershipId: number): MembershipDetailResponse | null => {
    const member = members.find((item) => item.membershipId === membershipId);
    if (!member) return null;
    return {
      membershipId,
      officeId: 12,
      userId: member.userId ?? membershipId + 100,
      displayName: member.displayName,
      role: member.role,
      status: member.status,
      requestSource: member.requestSource ?? "REQUEST",
      qualificationNumber: member.qualificationNumber ?? null,
      employmentReportConfirmed: member.employmentReportConfirmed ?? null,
      trainingConfirmed: member.trainingConfirmed ?? null,
      billable: member.billable ?? true,
      approvedAt: member.approvedAt ?? null,
      assignedCounts: {
        customers: catalog.customers.filter((item) => item.managingMembershipId === membershipId)
          .length,
        properties: catalog.properties.filter((item) => item.managingMembershipId === membershipId)
          .length,
        tasks: activity.tasks.filter(
          (item) => item.assigneeMembershipId === membershipId && item.status === "TODO",
        ).length,
        contracts: catalog.contracts.filter((item) => item.managingMembershipId === membershipId)
          .length,
        confirmedVisits: activity.coordinations
          .filter(
            (item) => item.managerMembershipId === membershipId && item.status === "CONFIRMED",
          )
          .reduce((sum, item) => sum + (item.scheduleItems?.length ?? 0), 0),
      },
      createdAt: member.createdAt ?? kstAt(nowMs, -190, 10),
      updatedAt: member.updatedAt ?? kstAt(nowMs, -190, 10),
      version: member.version ?? 1,
    };
  };
  const roster: EmploymentRosterListResponse["items"] = DEMO_STAFF.filter(
    (item) => item.role !== "DEPUTY",
  ).map((staff, index) => ({
    rosterId: index + 1,
    officeId: 12,
    membershipId: staff.membershipId,
    personName: staff.name,
    legalQualification: "AGENT",
    employmentStartDate: kstDate(nowMs, -190),
    employmentEndDate: null,
    confirmationSource: "REGISTRATION_DOC",
    createdAt: approvedAt,
    updatedAt: approvedAt,
    version: MOCK_OFFICE.version,
  }));
  return { members, detailFor, roster };
}

/**
 * 시연 빌드에서만 호출한다. 모의 상태의 처음 값을 하나의 가상 데이터 집합으로 바꾼다.
 * 모든 날짜는 호출 시점의 한국 날짜에서 계산하고, 집계 값은 목록 데이터에서 센다.
 */
export function applyDemoSeed(options: DemoSeedOptions = {}): void {
  const nowMs = options.nowMs ?? Date.now();
  setMockLaunchOfferPublished(true);
  // 비회원 링크 화면이 지난 날짜로 열리지 않도록 응답 기간을 오늘 기준으로 맞춘다.
  const follow = getMockVisitFollowState();
  setMockVisitFollowState({
    customerLink: {
      ...follow.customerLink,
      candidateWindow: { startDate: kstDate(nowMs, 1), endDate: kstDate(nowMs, 7) },
      linkExpiresAt: kstAt(nowMs, 7, 18),
    },
  });
  const stored = options.storedRole === undefined ? readStoredRole() : options.storedRole;
  const persona = personaOf(stored);
  const me = DEMO_STAFF.find((item) => item.role === persona) ?? DEMO_STAFF[0];
  const personaId = me?.membershipId ?? 1;

  const catalog = buildCatalog(nowMs);
  const activity = buildActivity(nowMs, catalog);
  const settlement = createDemoSettlement(nowMs, catalog, { ...activity });
  const team = buildMembers(nowMs, catalog, activity);
  const officeCreatedAt = kstAt(nowMs, -190, 10);

  // 점검용 값이 없을 때만 대표로 시작한다. browser.ts가 이미 읽은 점검용 역할은 건드리지 않는다.
  if (stored === null) setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });

  // 시험 자료를 여러 번 이전해 볼 수 있도록 월 한도를 넉넉히 둔다(시연 전용. 실제 서비스는 월 5회이며 시연 화면 안에서만 줄어든다).
  migrationState.remainingThisMonth = DEMO_IMPORT_MONTHLY_LIMIT;
  resetDemoImportState();
  patchDemoExports();
  setMockPropertyState({ properties: activity.properties, nextId: 900 });
  setMockCustomerState({
    customers: activity.customers,
    consultations: activity.consultations,
    revisions: {},
    nextId: 900,
  });
  setMockContractState({
    callerMembershipId: personaId,
    contracts: catalog.contracts,
    archivedPropertyIds: [],
  });
  const extra = getMockContractExtraState();
  extra.fees = catalog.fees;
  extra.schedules = catalog.schedules;
  extra.followups = catalog.followups;
  extra.amountMismatchReason = {};

  setMockVisitState({
    callerMembershipId: personaId,
    members: DEMO_STAFF.map((item) => ({ membershipId: item.membershipId, name: item.name })),
    coordinations: activity.coordinations,
    approvals: activity.approvals,
  });
  // 시연용 방문 연락 기록. 날짜는 지금 기준 상대값이고 메모에는 전화번호를 넣지 않는다.
  setMockVisitFollowState({
    contactRecords: {
      805: [
        {
          id: 9801,
          coordinationId: 805,
          propertyId: 504,
          recordKind: "WALK_IN",
          contactParty: "CUSTOMER",
          contactMethod: "IN_PERSON",
          visitStartsAt: kstAt(nowMs, -1, 15),
          outsideApprovedTime: false,
          approverConsentMethod: null,
          approverConsentedAt: null,
          memo: "예약 없이 사무소를 찾아온 고객과 바로 방문했습니다.",
          recordedByMembershipId: personaId,
          recordedByName: me?.name ?? null,
          recordedAt: kstAt(nowMs, -1, 16),
        },
        {
          id: 9802,
          coordinationId: 805,
          propertyId: 509,
          recordKind: "PHONE_AGREED",
          contactParty: "BOTH",
          contactMethod: "PHONE",
          visitStartsAt: kstAt(nowMs, 1, 19),
          outsideApprovedTime: true,
          approverConsentMethod: "PHONE",
          approverConsentedAt: kstAt(nowMs, -1, 11),
          memo: "퇴근 뒤 시간대라 승인자에게 먼저 동의를 받았습니다.",
          recordedByMembershipId: personaId,
          recordedByName: me?.name ?? null,
          recordedAt: kstAt(nowMs, -1, 11, 30),
        },
      ],
    },
  });
  setMockVisitRequestState({
    requests: activity.requests,
    notices: activity.notices,
    nextId: 9900,
  });

  const current = kstMonth(nowMs);
  setMockWorkState({
    callerMembershipId: personaId,
    tasks: activity.tasks,
    notifications: activity.notifications,
    todayVisits: activity.todayVisits,
    calendarVisits: activity.calendarVisits,
    calendarDays: activity.calendarDays,
    followupTasks: activity.followupTasks,
    statusCounts: activity.statusCounts,
    leaseExpiringCount: catalog.expiringContractIds.length,
    unreadVisitRequestNoticeCount: activity.unreadVisitRequestNoticeCount,
    visitRequestSummary: activity.visitRequestSummary,
    officeCreatedYearMonth: settlement.officeCreatedYearMonth,
    settlement: {},
    settlementOverride: settlement.settlementOverride,
    detailRowsOverride: settlement.detailRowsOverride,
    memos: {
      [current]: {
        content: "월말 정산 전에 미수 수수료 입금 여부를 확인합니다.",
        version: 1,
        updatedByMemberName: "김대표",
        updatedAt: kstAt(nowMs, -1, 18),
      },
    },
    nextId: 6100,
  });

  const memberCount = team.members.filter((item) => item.status === "APPROVED").length;
  const amount = plannedAmount(memberCount);
  const periodEnd = kstAt(nowMs, 18, 0);
  const myMembership: MembershipStatusResponse = {
    membershipId: personaId,
    officeId: 12,
    officeName: DEMO_OFFICE_NAME,
    role: persona,
    status: "APPROVED",
    requestSource: persona === "OWNER" ? "REGISTRATION" : "REQUEST",
    createdAt: officeCreatedAt,
    updatedAt: officeCreatedAt,
    version: 1,
  };
  setMockOfficeState({
    office: {
      ...MOCK_OFFICE,
      name: DEMO_OFFICE_NAME,
      registrationAuthority: "시연구청",
      realEstateLicenseNumber: "00000-0000-00000",
      businessRegistrationNumber: "000-00-00000",
      representativeName: "김대표",
      representativePhone: "010-0000-0001",
      address: "시연구 가나로 1",
      createdAt: officeCreatedAt,
      updatedAt: kstAt(nowMs, -30, 10),
    },
    myMembership,
    members: team.members,
    roster: team.roster,
    quota: {
      qualifiedCount: team.roster.length,
      deputyCount: team.members.filter((item) => item.role === "DEPUTY").length,
      deputyLimit: 10,
      exceeded: false,
    },
    detail: team.detailFor(2) as MembershipDetailResponse,
    detailFor: team.detailFor,
  });

  settingsState.office = { name: DEMO_OFFICE_NAME };
  settingsState.loginHistory = settingsState.loginHistory.map((item, index) => ({
    ...item,
    createdAt: kstStamp(nowMs - (index + 1) * 20 * 3_600_000),
  }));
  settingsState.termsHistory = settingsState.termsHistory.map((item, index) => ({
    ...item,
    recordedAt: kstAt(nowMs, -(5 + index * 10), 9),
  }));

  const account = getMockMe();
  setMockMe({
    ...account,
    displayName: me?.name ?? account.displayName,
    email: me?.email ?? account.email,
    phone: me?.phone ?? account.phone,
    createdAt: officeCreatedAt,
  });

  const invoice = (invoiceId: number, startOffset: number, members: number) =>
    buildInvoiceItem({
      invoiceId,
      periodStart: kstAt(nowMs, startOffset, 9),
      periodEnd: kstAt(nowMs, startOffset + 30, 9),
      amount: plannedAmount(members),
      memberCount: members,
      consentAmountLimit: plannedAmount(members),
      status: "PAID",
      refundedAmount: 0,
      refundableAmount: plannedAmount(members),
    });
  billingState.invoices = [
    invoice(803, -12, memberCount),
    invoice(802, -42, memberCount),
    invoice(801, -72, memberCount - 1),
  ];
  billingState.nextInvoiceId = 810;
  billingState.subscription = buildSubscription({
    status: "ACTIVE",
    plan: memberCount <= 1 ? "PERSONAL" : memberCount <= 3 ? "PRO" : "BUSINESS",
    memberCount,
    priceVersion: "2026-12",
    trialEndsAt: null,
    currentPeriodEnd: periodEnd,
    nextChargeAt: periodEnd,
    nextChargeAmount: amount,
    firstBillingScheduledAt: null,
    latestInvoice: { invoiceId: 803, status: "PAID", nextRetryAt: null, lastFailureCategory: null },
    paymentMethod: {
      cardIssuer: "시연카드",
      cardLast4: "0000",
      registeredAt: kstAt(nowMs, -72, 9),
    },
    readiness: { hasValidConsent: true, hasBillingKey: true },
  });
  // 출시 유료 프로모션은 시연에서만 신청 기간이 열린 상태로 보인다. 기간은 오늘 기준 상대 날짜다.
  openMockPaidPromotion(nowMs);
  if (stored === "OWNER_UNPAID") seedUnpaidOwnerBilling(nowMs, memberCount);
}

/**
 * "결제 전 대표" 입장. 사무소 인증이 끝났고 아직 결제 전이라 출시 프로모션 신청부터 첫 결제까지 이어서 볼 수 있다.
 * 시연에서는 카드 등록창이 열리지 않으므로 시연 카드가 등록된 상태로 시작한다. 결제는 모두 가짜다.
 */
function seedUnpaidOwnerBilling(nowMs: number, memberCount: number) {
  billingState.invoices = [];
  billingState.subscription = buildSubscription({
    status: "PRE_PAYMENT",
    plan: memberCount <= 1 ? "PERSONAL" : memberCount <= 3 ? "PRO" : "BUSINESS",
    memberCount,
    priceVersion: "2026-12",
    trialEndsAt: null,
    currentPeriodEnd: kstAt(nowMs, 30, 0),
    nextChargeAt: null,
    nextChargeAmount: null,
    firstBillingScheduledAt: null,
    prePaymentSince: kstAt(nowMs, -1, 10),
    latestInvoice: null,
    paymentMethod: {
      cardIssuer: "시연카드",
      cardLast4: "0000",
      registeredAt: kstAt(nowMs, -1, 10),
    },
    readiness: { hasValidConsent: false, hasBillingKey: true },
  });
}
