import { http, HttpResponse } from "msw";
import type {
  EmploymentRosterListResponse,
  MembershipDetailResponse,
  MembershipStatusResponse,
  OfficeChangeRequestListResponse,
  OfficeDetailResponse,
  OfficeMembershipListResponse,
  OfficeRegistrationStatusResponse,
  OfficeSearchResponse,
  OwnerTransferCurrentResponse,
} from "@/lib/api/contracts/office.schema";
import { isContactNumber, trimContactNumber } from "@/shared/lib/format";
import { errorResponse, mockErrors } from "../error-responses";
import { withIdempotency } from "../idempotency";
import { getMockAuthContext, setMockAuthContext } from "./auth";
import {
  getMockRegistrationOutcome,
  resetMockRegistrations,
  submitMockApplicantRegistration,
} from "./ops-registrations";

const NOW = "2026-11-10T09:00:00+09:00";
const LATER = "2026-11-17T09:00:00+09:00";

type MemberItem = OfficeMembershipListResponse["items"][number];
type RosterItem = EmploymentRosterListResponse["items"][number];
type ChangeItem = OfficeChangeRequestListResponse["items"][number];
/** 모의 서버 안에서는 이전 서버 응답 모양(전체 번호·주소)도 만들 수 있도록 전체 값을 함께 가진다. */
type SearchItem = Pick<
  OfficeSearchResponse["items"][number],
  "officeId" | "name" | "entityType" | "registrationAuthority"
> & {
  realEstateLicenseNumber: string;
  address: string;
  regionLabel: string;
};

export type EvidenceMode = "ok" | "invalid-file" | "invalid-transition";

type OfficeMockState = {
  registration: OfficeRegistrationStatusResponse | null;
  evidenceMode: EvidenceMode;
  office: OfficeDetailResponse;
  myMembership: MembershipStatusResponse | null;
  searchable: SearchItem[];
  /**
   * current는 새 서버(이름만 검색·/suggest·마스킹 번호), legacy는 이전 서버(이름+지역 필수·/suggest 없음·전체 번호와 주소).
   */
  searchServer: "current" | "legacy";
  /** 자동완성과 검색이 일시적으로 실패하는 상황을 만든다. */
  searchFailure: null | "server-error" | "rate-limited";
  members: MemberItem[];
  roster: RosterItem[];
  quota: EmploymentRosterListResponse["quota"];
  transfer: OwnerTransferCurrentResponse | null;
  changeRequests: ChangeItem[];
  detail: MembershipDetailResponse;
  /** 임대 만기 알림 시점. null이면 기본값(90·30·7일 전)을 쓴다. */
  expiryNoticeLeadDays: number[] | null;
  /** 시연 데이터 전용. 있으면 구성원마다 자기 상세를 돌려준다. */
  detailFor?: (membershipId: number) => MembershipDetailResponse | null;
};

export const MOCK_OFFICE: OfficeDetailResponse = {
  officeId: 12,
  name: "사이로 공인중개사사무소",
  entityType: "INDIVIDUAL",
  registrationAuthority: "서울특별시 종로구",
  realEstateLicenseNumber: "11110-2026-00001",
  businessRegistrationNumber: "123-45-67890",
  representativeName: "김대표",
  representativePhone: "010-1111-2222",
  address: "서울특별시 종로구 종로 1",
  createdAt: NOW,
  updatedAt: NOW,
  version: 3,
};

function member(partial: Partial<MemberItem> & Pick<MemberItem, "membershipId" | "displayName">) {
  const base: MemberItem = {
    membershipId: partial.membershipId,
    userId: partial.membershipId + 100,
    displayName: partial.displayName,
    role: "AGENT",
    status: "APPROVED",
    approvedAt: NOW,
    requestSource: "REQUEST",
    expiresAt: null,
    invitationAcceptedAt: null,
    qualificationNumber: `자격-${partial.membershipId}`,
    employmentReportConfirmed: true,
    trainingConfirmed: true,
    billable: true,
    officeId: 12,
    createdAt: NOW,
    updatedAt: NOW,
    version: 1,
  };
  return { ...base, ...partial };
}

function initialState(): OfficeMockState {
  return {
    registration: null,
    evidenceMode: "ok",
    office: { ...MOCK_OFFICE },
    myMembership: null,
    searchable: [
      {
        officeId: 5,
        name: "땡땡사무소",
        entityType: "INDIVIDUAL",
        registrationAuthority: "서울특별시 성북구",
        regionLabel: "서울특별시 성북구",
        realEstateLicenseNumber: "11290-2025-00007",
        address: "서울특별시 성북구 정릉로 77",
      },
      {
        officeId: 6,
        name: "땡땡사무소",
        entityType: "CORPORATION",
        registrationAuthority: "서울특별시 강남구",
        regionLabel: "서울특별시 강남구",
        realEstateLicenseNumber: "11680-2024-00123",
        address: "서울특별시 강남구 테헤란로 1",
      },
      {
        officeId: 7,
        name: "한강공인중개사사무소",
        entityType: "INDIVIDUAL",
        registrationAuthority: "서울특별시 마포구",
        regionLabel: "서울특별시 마포구",
        realEstateLicenseNumber: "11440-2023-00456",
        address: "서울특별시 마포구 마포대로 2",
      },
    ],
    searchServer: "current",
    searchFailure: null,
    members: [
      member({ membershipId: 1, displayName: "김대표", role: "OWNER" }),
      member({ membershipId: 2, displayName: "이중개" }),
      member({ membershipId: 3, displayName: "박보조", role: "DEPUTY", qualificationNumber: null }),
    ],
    roster: [
      {
        rosterId: 1,
        officeId: 12,
        membershipId: 1,
        personName: "김대표",
        legalQualification: "AGENT",
        employmentStartDate: "2026-01-01",
        employmentEndDate: null,
        confirmationSource: "REGISTRATION_DOC",
        createdAt: NOW,
        updatedAt: NOW,
        version: MOCK_OFFICE.version,
      },
    ],
    quota: { qualifiedCount: 2, deputyCount: 1, deputyLimit: 10, exceeded: false },
    transfer: null,
    changeRequests: [],
    expiryNoticeLeadDays: null,
    detail: {
      membershipId: 2,
      officeId: 12,
      userId: 102,
      displayName: "이중개",
      role: "AGENT",
      status: "APPROVED",
      requestSource: "REQUEST",
      qualificationNumber: "자격-2",
      employmentReportConfirmed: true,
      trainingConfirmed: true,
      billable: true,
      approvedAt: NOW,
      assignedCounts: { customers: 4, properties: 7, tasks: 2, contracts: 1, confirmedVisits: 3 },
      createdAt: NOW,
      updatedAt: NOW,
      version: 5,
    },
  };
}

const state: OfficeMockState = initialState();

/** 신청 작성 단계에서 받은 값. 증빙을 내면 운영 심사 목록으로 넘긴다. */
let draftApplication: { requestedOfficeName: string; businessRegistrationNumber: string } | null =
  null;

export function setMockOfficeState(partial: Partial<OfficeMockState>): void {
  Object.assign(state, partial);
}

export function getMockOfficeState(): OfficeMockState {
  return state;
}

export function resetMockOfficeState(): void {
  delete state.detailFor;
  Object.assign(state, initialState());
  draftApplication = null;
  resetMockRegistrations();
}

export { member as buildMockMember };

const SEARCH_RESPONSE_SIZE = 10;

function searchFailureResponse() {
  if (state.searchFailure === "server-error") return mockErrors.server();
  if (state.searchFailure === "rate-limited") return mockErrors.rateLimited(5);
  return null;
}

/** 새 서버는 지역 라벨과 마스킹한 번호만, 이전 서버는 전체 번호와 주소를 준다. */
function toWireItem(item: SearchItem): Record<string, unknown> {
  const base = {
    officeId: item.officeId,
    name: item.name,
    entityType: item.entityType,
    registrationAuthority: item.registrationAuthority,
  };
  if (state.searchServer === "legacy") {
    return {
      ...base,
      realEstateLicenseNumber: item.realEstateLicenseNumber,
      address: item.address,
    };
  }
  return {
    ...base,
    regionLabel: item.regionLabel,
    licenseNumberMasked: `*****-****-*${item.realEstateLicenseNumber.slice(-4)}`,
  };
}

function paged<T>(items: T[], url: URL) {
  const page = Number(url.searchParams.get("page") ?? "0");
  const size = Number(url.searchParams.get("size") ?? "25");
  return {
    items: items.slice(page * size, page * size + size),
    page,
    size,
    totalElements: items.length,
  };
}

/** 백엔드는 고용명부 변경마다 사무소 집계 버전을 올리고 모든 명부 항목이 그 버전을 쓴다. */
function bumpOfficeVersion(): number {
  state.office = { ...state.office, version: state.office.version + 1 };
  return state.office.version;
}

function invalid(field: string, code: string, message: string) {
  return mockErrors.validation([{ field, code, message }]);
}

const DEFAULT_EXPIRY_NOTICE_LEAD_DAYS = [90, 30, 7];

function expiryNoticePolicyBody() {
  const custom = state.expiryNoticeLeadDays !== null;
  return {
    leadDays: state.expiryNoticeLeadDays ?? DEFAULT_EXPIRY_NOTICE_LEAD_DAYS,
    defaultLeadDays: DEFAULT_EXPIRY_NOTICE_LEAD_DAYS,
    custom,
  };
}

function isValidLeadDays(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 6 &&
    value.every((day) => Number.isInteger(day) && day >= 1 && day <= 365)
  );
}

export const officeHandlers = [
  http.get("/api/offices/lookup", ({ request }) => {
    const license = new URL(request.url).searchParams.get("realEstateLicenseNumber");
    return HttpResponse.json({ existingOfficeId: license === "11110-2026-00001" ? 5 : null });
  }),

  http.post("/api/office-registrations", async ({ request }) => {
    const body = (await request.json()) as Record<string, string>;
    if (
      typeof body.requestedRepresentativePhone !== "string" ||
      !isContactNumber(body.requestedRepresentativePhone)
    ) {
      return invalid(
        "requestedRepresentativePhone",
        "INVALID_FORMAT",
        "연락처 형식이 올바르지 않습니다.",
      );
    }
    if (body.requestedOfficeName === "진행중사무소") {
      return errorResponse(409, "PENDING_REGISTRATION_EXISTS", "진행 중 신청이 있습니다.");
    }
    if (body.realEstateLicenseNumber === "11110-2026-00001") {
      return errorResponse(409, "OFFICE_ALREADY_EXISTS", "이미 등록된 사무소입니다.");
    }
    if (body.requestedOfficeName === "형식오류사무소") {
      return invalid("requestedAddress", "INVALID_VALUE", "주소 형식이 올바르지 않습니다.");
    }
    const created: OfficeRegistrationStatusResponse = {
      registrationId: 31,
      status: "DRAFT",
      currentRevisionNo: 1,
      entityType: body.entityType === "CORPORATION" ? "CORPORATION" : "INDIVIDUAL",
    };
    state.registration = created;
    draftApplication = {
      requestedOfficeName: body.requestedOfficeName ?? "",
      businessRegistrationNumber: body.businessRegistrationNumber ?? "",
    };
    return HttpResponse.json(
      {
        registrationId: 31,
        status: "DRAFT",
        currentRevisionNo: 1,
        createdAt: NOW,
        updatedAt: NOW,
        version: 1,
        ...(body.businessRegistrationNumber === "111-11-11111"
          ? { warning: "DUPLICATE_BUSINESS_NUMBER" }
          : {}),
      },
      { status: 201 },
    );
  }),

  http.post("/api/office-registrations/:registrationId/evidence", async ({ request }) => {
    if (state.evidenceMode === "invalid-file") {
      return mockErrors.validation([
        {
          field: "BUSINESS_CERTIFICATE",
          code: "INVALID_VALUE",
          message: "주민등록번호 뒷자리가 보입니다.",
        },
      ]);
    }
    if (state.evidenceMode === "invalid-transition") {
      return errorResponse(409, "INVALID_TRANSITION", "이미 심사 중입니다.");
    }
    state.registration = {
      registrationId: 31,
      status: "PENDING_REVIEW",
      currentRevisionNo: 1,
      entityType: state.registration?.entityType ?? "INDIVIDUAL",
    };
    const submitted = await request.formData().catch(() => null);
    const evidenceTypes = submitted
      ? [...new Set(submitted.getAll("evidenceType").map((value) => String(value)))]
      : [];
    submitMockApplicantRegistration({
      registrationId: 31,
      requestedOfficeName: draftApplication?.requestedOfficeName ?? "신청 사무소",
      businessRegistrationNumber: draftApplication?.businessRegistrationNumber ?? "",
      evidenceTypes,
    });
    // 증빙 제출로 심사가 시작되면 신청자의 접근 상태도 심사 중으로 바뀐다.
    const context = getMockAuthContext();
    if (context?.accessCondition === "PRE_VERIFICATION") {
      setMockAuthContext({
        ...context,
        accessCondition: "OFFICE_UNDER_REVIEW",
        pendingRegistrationId: 31,
      });
    }
    return HttpResponse.json({
      registrationId: 31,
      status: "PENDING_REVIEW",
      currentRevisionNo: 1,
      createdAt: NOW,
      updatedAt: NOW,
      version: 2,
    });
  }),

  http.get("/api/office-registrations/me", () => {
    if (!state.registration) return mockErrors.notFound();
    const outcome = getMockRegistrationOutcome(state.registration.registrationId);
    if (outcome && outcome.status !== state.registration.status) {
      state.registration = {
        ...state.registration,
        status: outcome.status as OfficeRegistrationStatusResponse["status"],
      };
    }
    return HttpResponse.json(state.registration);
  }),

  http.post("/api/office-registrations/:registrationId/cancel", () => {
    if (!state.registration) return mockErrors.notFound();
    state.registration = { ...state.registration, status: "CANCELLED" };
    return HttpResponse.json({
      registrationId: state.registration.registrationId,
      status: "CANCELLED",
      cancelledAt: NOW,
      createdAt: NOW,
      updatedAt: NOW,
      version: 3,
    });
  }),

  http.post("/api/office-registrations/:registrationId/reapplication-start", () => {
    if (!state.registration) return mockErrors.notFound();
    state.registration = { ...state.registration, resolved: true };
    return HttpResponse.json({
      registrationId: state.registration.registrationId,
      resolved: true,
    });
  }),

  http.get("/api/offices/current", () => HttpResponse.json(state.office)),

  http.patch("/api/offices/current", async ({ request }) => {
    const body = (await request.json()) as { representativePhone?: string };
    if (Object.keys(body).length !== 1 || typeof body.representativePhone !== "string") {
      return invalid(
        "representativePhone",
        "NOT_ALLOWED",
        "representativePhone만 보낼 수 있습니다.",
      );
    }
    if (!isContactNumber(body.representativePhone)) {
      return invalid("representativePhone", "INVALID_FORMAT", "연락처 형식이 올바르지 않습니다.");
    }
    if (request.headers.get("If-Match") !== String(state.office.version)) {
      return mockErrors.versionConflict(state.office.version);
    }
    state.office = {
      ...state.office,
      representativePhone: trimContactNumber(body.representativePhone),
      version: state.office.version + 1,
    };
    return HttpResponse.json(state.office);
  }),

  http.get("/api/offices/current/expiry-notice-policy", () =>
    HttpResponse.json(expiryNoticePolicyBody()),
  ),

  // 변경은 대표만 할 수 있다. leadDays가 null이면 기본값으로 되돌린다.
  http.put("/api/offices/current/expiry-notice-policy", async ({ request }) => {
    if (getMockAuthContext()?.role !== "OWNER") return mockErrors.forbidden();
    const body = (await request.json().catch(() => null)) as { leadDays?: unknown } | null;
    if (!body || !("leadDays" in body)) {
      return invalid("leadDays", "REQUIRED", "leadDays가 필요합니다.");
    }
    if (body.leadDays === null) {
      state.expiryNoticeLeadDays = null;
    } else if (isValidLeadDays(body.leadDays)) {
      state.expiryNoticeLeadDays = [...new Set(body.leadDays)].sort((a, b) => b - a);
    } else {
      return invalid("leadDays", "INVALID_VALUE", "알림 시점은 1~6개, 각 1~365일이어야 합니다.");
    }
    return HttpResponse.json(expiryNoticePolicyBody());
  }),

  http.post("/api/office-change-requests", async ({ request }) => {
    const body = (await request.json()) as {
      changeType: ChangeItem["changeType"];
      requestedValues: Record<string, unknown>;
    };
    const values = body.requestedValues;
    if (body.changeType === "REPRESENTATIVE" && values && "representativePhone" in values) {
      const phone = values.representativePhone;
      if (typeof phone !== "string" || !isContactNumber(phone)) {
        return invalid("representativePhone", "INVALID_FORMAT", "연락처 형식이 올바르지 않습니다.");
      }
      values.representativePhone = trimContactNumber(phone);
    }
    const item: ChangeItem = {
      requestId: state.changeRequests.length + 1,
      changeType: body.changeType,
      requestedValues: body.requestedValues,
      status: "PENDING_REVIEW",
      rejectionReason: null,
      createdAt: NOW,
    };
    state.changeRequests = [item, ...state.changeRequests];
    return HttpResponse.json(
      {
        requestId: item.requestId,
        officeId: 12,
        changeType: body.changeType,
        requestedValues: body.requestedValues,
        status: "PENDING_REVIEW",
        createdAt: NOW,
        updatedAt: NOW,
        version: 1,
      },
      { status: 201 },
    );
  }),

  http.get("/api/office-change-requests", ({ request }) =>
    HttpResponse.json(paged(state.changeRequests, new URL(request.url))),
  ),

  http.get("/api/offices/search", ({ request }) => {
    const url = new URL(request.url);
    const params = url.searchParams;
    const failure = searchFailureResponse();
    if (failure) return failure;
    const biz = params.get("businessRegistrationNumber");
    const license = params.get("licenseNumber");
    const name = params.get("name");
    const region = params.get("region");
    if (state.searchServer === "legacy") {
      // 이전 서버의 PageQuery는 25·50·100만 받는다(10은 400).
      const requestedSize = Number(params.get("size") ?? "25");
      if (![25, 50, 100].includes(requestedSize)) {
        return invalid("size", "INVALID_VALUE", "size는 25, 50, 100 중 하나여야 합니다.");
      }
      if (!biz && !(name && region)) {
        return invalid("name", "REQUIRED", "검색 조건을 입력해 주세요.");
      }
      const found = biz
        ? biz === "123-45-67890"
          ? state.searchable
          : []
        : state.searchable.filter(
            (item) => item.name.includes(name ?? "") && item.address.includes(region ?? ""),
          );
      return HttpResponse.json(paged(found.map(toWireItem), url));
    }
    if (!biz && !license && !name) {
      return invalid("name", "REQUIRED", "검색 조건을 입력해 주세요.");
    }
    // 서버 규칙: 지역이 있으면 사무소명 1자부터, 없으면 2자부터 찾는다.
    if (name !== null && [...name.trim()].length < (region && region.trim() !== "" ? 1 : 2)) {
      return invalid("name", "TOO_SHORT", "두 글자 이상 입력해 주세요.");
    }
    let found = state.searchable;
    if (biz) found = biz === "123-45-67890" ? found.slice(0, 1) : [];
    else if (license) found = found.filter((item) => item.realEstateLicenseNumber === license);
    else {
      found = found.filter(
        (item) =>
          item.name.includes(name ?? "") &&
          (!region ||
            item.regionLabel.includes(region) ||
            item.registrationAuthority.includes(region)),
      );
    }
    return HttpResponse.json({
      items: found.slice(0, SEARCH_RESPONSE_SIZE).map(toWireItem),
      page: 0,
      size: SEARCH_RESPONSE_SIZE,
      totalElements: found.length,
    });
  }),

  http.get("/api/offices/suggest", ({ request }) => {
    if (state.searchServer === "legacy") return mockErrors.notFound();
    const failure = searchFailureResponse();
    if (failure) return failure;
    const params = new URL(request.url).searchParams;
    const q = (params.get("q") ?? "").trim();
    const region = params.get("region");
    if (q.length < 2) return invalid("q", "TOO_SHORT", "두 글자 이상 입력해 주세요.");
    // 숫자만의 검색어는 번호를 하나씩 대입해 보는 조회를 막으려고 서버가 거절한다.
    if (/^[\d\s-]+$/.test(q)) return invalid("q", "INVALID_FORMAT", "이름을 입력해 주세요.");
    const found = state.searchable
      .filter(
        (item) =>
          item.name.includes(q) &&
          (!region ||
            item.regionLabel.includes(region) ||
            item.registrationAuthority.includes(region)),
      )
      .sort((a, b) => Number(b.name.startsWith(q)) - Number(a.name.startsWith(q)));
    return HttpResponse.json(found.slice(0, SEARCH_RESPONSE_SIZE).map(toWireItem));
  }),

  http.post("/api/offices/:officeId/memberships", async ({ request, params }) => {
    const body = (await request.json()) as { role?: string; qualificationNumber?: string };
    if (params.officeId === "99") return mockErrors.notFound();
    if (params.officeId === "98") {
      return errorResponse(409, "PENDING_MEMBERSHIP_EXISTS", "이미 진행 중인 요청이 있습니다.");
    }
    if (body.role === "AGENT" && body.qualificationNumber === "형식오류") {
      return invalid(
        "qualificationNumber",
        "INVALID_VALUE",
        "자격증 번호 형식이 올바르지 않습니다.",
      );
    }
    state.myMembership = {
      membershipId: 41,
      officeId: Number(params.officeId),
      officeName: "땡땡사무소",
      role: body.role === "DEPUTY" ? "DEPUTY" : "AGENT",
      status: "PENDING",
      requestSource: "REQUEST",
      expiresAt: "2026-12-10T09:00:00+09:00",
      invitationAcceptedAt: null,
      rejectionReason: null,
      resolved: null,
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
    };
    return HttpResponse.json(
      {
        membershipId: 41,
        status: "PENDING",
        role: state.myMembership.role,
        officeId: Number(params.officeId),
        createdAt: NOW,
        updatedAt: NOW,
        version: 1,
      },
      { status: 201 },
    );
  }),

  http.get("/api/memberships/me", () => {
    if (!state.myMembership) return mockErrors.notFound();
    return HttpResponse.json(state.myMembership);
  }),

  http.post("/api/memberships/:membershipId/cancel", ({ params }) => {
    if (state.myMembership) state.myMembership = { ...state.myMembership, status: "CANCELLED" };
    return HttpResponse.json({
      membershipId: Number(params.membershipId),
      status: "CANCELLED",
      role: "AGENT",
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: 2,
    });
  }),

  http.post("/api/memberships/:membershipId/reapplication-start", async ({ request }) => {
    // 새 서버 계약: 역할과 자격번호·고용신고·교육 확인은 선택이다. 본문이 비어 있어도 받는다.
    await request.json().catch(() => null);
    if (state.myMembership) {
      state.myMembership = {
        ...state.myMembership,
        membershipId: 42,
        status: "PENDING",
        rejectionReason: null,
        resolved: null,
      };
    }
    return HttpResponse.json(
      {
        membershipId: 42,
        status: "PENDING",
        officeId: 12,
        createdAt: NOW,
        updatedAt: NOW,
        version: 1,
      },
      { status: 201 },
    );
  }),

  http.post("/api/memberships/:membershipId/accept-invitation", async ({ request, params }) => {
    const body = (await request.json()) as { qualificationNumber?: string };
    if (state.myMembership?.role === "AGENT" && body.qualificationNumber === "형식오류") {
      return invalid(
        "qualificationNumber",
        "INVALID_VALUE",
        "자격증 번호 형식이 올바르지 않습니다.",
      );
    }
    if (state.myMembership) {
      state.myMembership = {
        ...state.myMembership,
        invitationAcceptedAt: NOW,
        version: state.myMembership.version + 1,
      };
    }
    return HttpResponse.json({
      membershipId: Number(params.membershipId),
      invitationAcceptedAt: NOW,
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: 2,
    });
  }),

  http.get("/api/offices/current/memberships", ({ request }) => {
    const url = new URL(request.url);
    const status = url.searchParams.get("status") ?? "APPROVED";
    return HttpResponse.json(
      paged(
        state.members.filter((item) => item.status === status),
        url,
      ),
    );
  }),

  http.get("/api/memberships/:membershipId", ({ params }) => {
    const custom = state.detailFor?.(Number(params.membershipId));
    if (custom) return HttpResponse.json(custom);
    if (String(state.detail.membershipId) !== params.membershipId) return mockErrors.notFound();
    return HttpResponse.json(state.detail);
  }),

  http.post("/api/memberships/:membershipId/approve", ({ params }) => {
    const target = state.members.find((item) => String(item.membershipId) === params.membershipId);
    if (!target) return mockErrors.notFound();
    if (target.role === "DEPUTY" && target.displayName === "한도초과") {
      return errorResponse(409, "DEPUTY_QUOTA_EXCEEDED", "중개보조원 한도를 초과합니다.");
    }
    state.members = state.members.map((item) =>
      item === target ? { ...item, status: "APPROVED" as const } : item,
    );
    return HttpResponse.json({
      membershipId: target.membershipId,
      status: "APPROVED",
      role: target.role === "DEPUTY" ? "DEPUTY" : "AGENT",
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: 2,
    });
  }),

  http.post("/api/memberships/:membershipId/reject", ({ params }) => {
    state.members = state.members.filter(
      (item) => String(item.membershipId) !== params.membershipId,
    );
    return HttpResponse.json({
      membershipId: Number(params.membershipId),
      status: "REJECTED",
      role: "AGENT",
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: 2,
    });
  }),

  http.patch("/api/memberships/:membershipId/role", async ({ request, params }) => {
    const body = (await request.json()) as {
      role: "AGENT" | "DEPUTY";
      qualificationNumber?: string;
      ownerConfirmed?: boolean;
    };
    if (request.headers.get("If-Match") !== String(state.detail.version)) {
      return mockErrors.versionConflict(state.detail.version);
    }
    if (state.detail.role === "DEPUTY" && body.role === "AGENT") {
      const number = (body.qualificationNumber ?? "").trim(); // 서버는 NFC 정규화를 하지 않는다
      const fieldErrors: { field: string; code: string; message: string }[] = [];
      if (body.ownerConfirmed !== true) {
        fieldErrors.push({ field: "ownerConfirmed", code: "REQUIRED", message: "required" });
      }
      if (number === "") {
        fieldErrors.push({ field: "qualificationNumber", code: "REQUIRED", message: "required" });
      } else if (number.length > 30) {
        fieldErrors.push({ field: "qualificationNumber", code: "TOO_LONG", message: "too long" });
      } else if (!/^[0-9A-Za-z가-힣][0-9A-Za-z가-힣\-./ ]*$/.test(number)) {
        fieldErrors.push({
          field: "qualificationNumber",
          code: "INVALID_VALUE",
          message: "invalid",
        });
      }
      if (fieldErrors.length > 0) return mockErrors.validation(fieldErrors);
    }
    const isPromotion = state.detail.role === "DEPUTY" && body.role === "AGENT";
    const isDemotion = state.detail.role === "AGENT" && body.role === "DEPUTY";
    // 한도는 자격번호 있는 직원 수의 5배다. 강등하면 자격번호 있는 직원이 줄어 한도도 함께 줄어드므로
    // '강등 후의 새 한도'로 판정해 넘으면 서버처럼 거절한다.
    if (isDemotion) {
      const nextLimit = (state.quota.qualifiedCount - 1) * 5;
      if (state.quota.deputyCount + 1 > nextLimit) {
        return errorResponse(409, "DEPUTY_QUOTA_EXCEEDED", "중개보조원 한도를 초과합니다.");
      }
    }
    const promotedNumber = isPromotion ? (body.qualificationNumber ?? "").trim() : null;
    state.detail = {
      ...state.detail,
      role: body.role,
      // 승격하면 입력한 자격번호가 저장되어 재조회 때 보인다. 강등하면 서버처럼 비워 둔다.
      ...(isPromotion ? { qualificationNumber: promotedNumber } : {}),
      ...(isDemotion ? { qualificationNumber: null } : {}),
      version: state.detail.version + 1,
    };
    if (isPromotion || isDemotion) {
      const delta = isPromotion ? -1 : 1;
      const qualifiedCount = state.quota.qualifiedCount - delta;
      const deputyCount = state.quota.deputyCount + delta;
      const deputyLimit = qualifiedCount * 5;
      state.quota = {
        qualifiedCount,
        deputyCount,
        deputyLimit,
        exceeded: deputyCount > deputyLimit,
      };
    }
    return HttpResponse.json({
      membershipId: Number(params.membershipId),
      role: body.role,
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: state.detail.version,
    });
  }),

  http.post("/api/offices/current/memberships/:membershipId/work-handover", ({ request, params }) =>
    withIdempotency(request, `work-handover-${String(params.membershipId)}`, async () => {
      const body = (await request.clone().json()) as {
        toMembershipId?: number;
        kinds?: ("CUSTOMER" | "PROPERTY" | "TASK")[];
      };
      const kinds = body.kinds ?? ["CUSTOMER", "PROPERTY", "TASK"];
      if (kinds.length === 0) return invalid("kinds", "REQUIRED", "넘길 종류를 골라 주세요.");
      const from = Number(params.membershipId);
      if (from !== state.detail.membershipId) return mockErrors.notFound();
      if (body.toMembershipId === from) {
        return invalid("toMembershipId", "NOT_ALLOWED", "자기 자신에게 넘길 수 없습니다.");
      }
      if (state.detail.status !== "APPROVED") {
        return errorResponse(409, "INVALID_TRANSITION", "승인된 구성원만 넘길 수 있습니다.");
      }
      const receiver = state.members.find((item) => item.membershipId === body.toMembershipId);
      if (!receiver) return mockErrors.notFound();
      if (receiver.status !== "APPROVED" || receiver.role === "DEPUTY") {
        return invalid("toMembershipId", "NOT_ALLOWED", "받을 수 없는 구성원입니다.");
      }
      const counts = state.detail.assignedCounts;
      const has = (kind: (typeof kinds)[number]) => kinds.includes(kind);
      state.detail = {
        ...state.detail,
        assignedCounts: {
          ...counts,
          customers: has("CUSTOMER") ? 0 : counts.customers,
          properties: has("PROPERTY") ? 0 : counts.properties,
          tasks: has("TASK") ? 0 : counts.tasks,
        },
      };
      return HttpResponse.json({
        fromMembershipId: from,
        toMembershipId: receiver.membershipId,
        handedOver: {
          ...(has("CUSTOMER") ? { CUSTOMER: counts.customers } : {}),
          ...(has("PROPERTY") ? { PROPERTY: counts.properties } : {}),
          ...(has("TASK") ? { TASK: counts.tasks } : {}),
        },
        contractsNotHandedOver: counts.contracts,
        visitsNotHandedOver: counts.confirmedVisits,
      });
    }),
  ),

  http.post("/api/memberships/:membershipId/suspend", async ({ request, params }) => {
    const body = (await request.json()) as { reason?: string };
    if (!body.reason) return invalid("reason", "REQUIRED", "사유를 입력해 주세요.");
    state.detail = { ...state.detail, status: "SUSPENDED", version: state.detail.version + 1 };
    return HttpResponse.json({
      membershipId: Number(params.membershipId),
      status: "SUSPENDED",
      role: "AGENT",
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: state.detail.version,
    });
  }),

  http.post("/api/memberships/:membershipId/reinstate", ({ params }) => {
    state.detail = { ...state.detail, status: "APPROVED", version: state.detail.version + 1 };
    return HttpResponse.json({
      membershipId: Number(params.membershipId),
      status: "APPROVED",
      role: "AGENT",
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: state.detail.version,
    });
  }),

  http.delete("/api/memberships/:membershipId", () => new HttpResponse(null, { status: 204 })),

  http.post("/api/offices/current/memberships/invite", async ({ request }) => {
    const body = (await request.json()) as { email?: string; role?: "AGENT" | "DEPUTY" };
    if (body.email === "unknown@example.com") return mockErrors.notFound();
    if (body.email === "member@example.com") {
      return errorResponse(409, "PENDING_MEMBERSHIP_EXISTS", "이미 소속된 사용자입니다.");
    }
    const membershipId = Math.max(59, ...state.members.map((item) => item.membershipId)) + 1;
    state.members = [
      ...state.members,
      member({
        membershipId,
        displayName: "초대받은분",
        role: body.role ?? "AGENT",
        status: "PENDING",
        requestSource: "INVITE",
        approvedAt: null,
        expiresAt: LATER,
        invitationAcceptedAt: null,
        qualificationNumber: null,
        employmentReportConfirmed: null,
        trainingConfirmed: null,
        billable: false,
      }),
    ];
    return HttpResponse.json({
      membershipId,
      status: "PENDING",
      role: body.role ?? "AGENT",
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: 1,
      expiresAt: LATER,
    });
  }),

  http.post("/api/memberships/:membershipId/invitation/cancel", ({ params }) => {
    state.members = state.members.filter(
      (item) => String(item.membershipId) !== params.membershipId,
    );
    return HttpResponse.json({
      membershipId: Number(params.membershipId),
      status: "CANCELLED",
      role: "AGENT",
      officeId: 12,
      createdAt: NOW,
      updatedAt: NOW,
      version: 2,
    });
  }),

  http.post("/api/memberships/:membershipId/invitation/resend", ({ params }) =>
    HttpResponse.json({
      membershipId: Number(params.membershipId),
      status: "PENDING",
      expiresAt: LATER,
      updatedAt: NOW,
      version: 3,
    }),
  ),

  http.get("/api/offices/current/employment-roster", ({ request }) =>
    HttpResponse.json({ quota: state.quota, ...paged(state.roster, new URL(request.url)) }),
  ),

  http.post("/api/offices/current/employment-roster", async ({ request }) => {
    const body = (await request.json()) as Omit<
      RosterItem,
      | "rosterId"
      | "officeId"
      | "createdAt"
      | "updatedAt"
      | "version"
      | "employmentEndDate"
      | "membershipId"
    >;
    if (body.personName === "형식오류") {
      return invalid("personName", "INVALID_VALUE", "이름 형식이 올바르지 않습니다.");
    }
    const officeVersion = bumpOfficeVersion();
    const item: RosterItem = {
      rosterId: state.roster.length + 1,
      officeId: 12,
      membershipId: null,
      employmentEndDate: null,
      createdAt: NOW,
      updatedAt: NOW,
      version: officeVersion,
      ...body,
    };
    state.roster = [...state.roster.map((row) => ({ ...row, version: officeVersion })), item];
    return HttpResponse.json(item, { status: 201 });
  }),

  http.patch("/api/offices/current/employment-roster/:rosterId", async ({ request, params }) => {
    const body = (await request.json()) as {
      employmentEndDate?: string | null;
      legalQualification?: "AGENT" | "DEPUTY";
    };
    const target = state.roster.find((item) => String(item.rosterId) === params.rosterId);
    if (!target) return mockErrors.notFound();
    if (request.headers.get("If-Match") !== String(state.office.version)) {
      return mockErrors.versionConflict(state.office.version);
    }
    const officeVersion = bumpOfficeVersion();
    const updated: RosterItem = {
      ...target,
      ...(body.employmentEndDate !== undefined
        ? { employmentEndDate: body.employmentEndDate }
        : {}),
      ...(body.legalQualification ? { legalQualification: body.legalQualification } : {}),
      version: officeVersion,
    };
    state.roster = state.roster.map((item) =>
      item === target ? updated : { ...item, version: officeVersion },
    );
    return HttpResponse.json({
      ...updated,
      ...(state.quota.exceeded ? { warning: "DEPUTY_QUOTA_EXCEEDED" } : {}),
    });
  }),

  http.get("/api/offices/current/owner-transfer", () =>
    state.transfer ? HttpResponse.json(state.transfer) : mockErrors.notFound(),
  ),

  http.post("/api/offices/current/owner-transfer", async ({ request }) => {
    const body = (await request.json()) as { toUserId: number };
    if (state.transfer) {
      return errorResponse(409, "TRANSFER_IN_PROGRESS", "진행 중인 이전이 있습니다.");
    }
    state.transfer = {
      transferId: 70,
      officeId: 12,
      fromDisplayName: "김대표",
      toDisplayName: body.toUserId === 102 ? "이중개" : "후보",
      status: "PENDING",
      requestedAt: NOW,
      acceptDeadlineAt: LATER,
      acceptedAt: null,
      updatedAt: NOW,
      version: 1,
    };
    return HttpResponse.json(
      {
        transferId: 70,
        officeId: 12,
        status: "PENDING",
        requestedAt: NOW,
        acceptDeadlineAt: LATER,
        acceptedAt: null,
        completedAt: null,
        withdrawnAt: null,
        updatedAt: NOW,
        version: 1,
      },
      { status: 201 },
    );
  }),

  http.get("/api/owner-transfers/:transferId", ({ params }) =>
    HttpResponse.json({
      transferId: Number(params.transferId),
      officeId: 12,
      fromDisplayName: "김대표",
      toDisplayName: "이중개",
      status: state.transfer === null ? "WITHDRAWN" : state.transfer.status,
      rejectionReason: null,
      rejectedAt: null,
      requestedAt: NOW,
      acceptDeadlineAt: LATER,
      acceptedAt: null,
      completedAt: null,
      withdrawnAt: NOW,
      updatedAt: NOW,
      version: 2,
    }),
  ),

  http.post("/api/owner-transfers/:transferId/accept", ({ params }) => {
    if (state.transfer) {
      state.transfer = { ...state.transfer, status: "UNDER_REVIEW", acceptedAt: NOW };
    }
    return HttpResponse.json({ transferId: Number(params.transferId), status: "UNDER_REVIEW" });
  }),

  http.post("/api/owner-transfers/:transferId/reject", ({ params }) => {
    state.transfer = null;
    return HttpResponse.json({
      transferId: Number(params.transferId),
      status: "REJECTED",
      rejectedAt: NOW,
    });
  }),

  http.post("/api/owner-transfers/:transferId/withdraw", ({ params }) => {
    state.transfer = null;
    return HttpResponse.json({
      transferId: Number(params.transferId),
      officeId: 12,
      status: "WITHDRAWN",
      requestedAt: NOW,
      acceptDeadlineAt: LATER,
      acceptedAt: null,
      completedAt: null,
      withdrawnAt: NOW,
      updatedAt: NOW,
      version: 2,
    });
  }),
];
