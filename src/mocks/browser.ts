import { http, HttpResponse } from "msw";
import { setupWorker } from "msw/browser";
import { toOpsRoles } from "@/features/ops/model/roles";
import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";
import { handlers, launchAvailabilityFixture } from "./handlers";
import { setMockPhoneVerificationRequired } from "./handlers/account";
import { getMockCustomerState, setMockCustomerState } from "./handlers/customer";
import { setMockRecordScope } from "./handlers/record-scope";
import { setMockBulkJobsEnabled } from "./handlers/bulk-jobs";
import { MOCK_ACTIVE_CONTEXT, setMockAuthContext } from "./handlers/auth";
import { enableMockImportSessions } from "./handlers/import-sessions";
import { legalReviewHandlers } from "./handlers/legal-review";
import { migrationState } from "./handlers/migration";
import { setMockOfficeState } from "./handlers/office";
import {
  buildMockAccountNotification,
  buildMockInvitation,
  setMockOfficeExtra,
} from "./handlers/office-extra";
import { setMockOperatorRepresentative } from "./handlers/ops-operators";
import { setMockOperatorRoles, setMockTrustedDevices } from "./handlers/ops-session";
import { setMockWorkFeatures } from "./handlers/work-features";
import { buildMockTask, getMockWorkState, setMockWorkState } from "./handlers/work";
import { getMockContractExtraState } from "./handlers/contract-extra";
import { enableMockContractNotices } from "./handlers/contract-notices";
import { setMockVisitState } from "./handlers/visit";
import { buildMockReceivedOffer, setMockCobrokerage } from "./handlers/visit-cobrokerage";
import { setMockVisitStaff } from "./handlers/visit-staff";
import {
  buildMockProperty,
  getMockPropertyState,
  setMockPropertyGroupsEnabled,
  setMockPropertyState,
} from "./handlers/property";
import { mockBuildingProperties } from "./handlers/property-buildings";

const OFFICE_EXTRA_STORAGE_KEY = "sairo-mock-office-extra";
const ROLE_STORAGE_KEY = "sairo-mock-office-role";
const OPS_ROLES_STORAGE_KEY = "sairo-mock-ops-roles";
const TRUSTED_DEVICE_STORAGE_KEY = "sairo-mock-trusted-device";
const WORK_SHARING_STORAGE_KEY = "sairo-mock-work-sharing";
const BULK_PROPERTIES_STORAGE_KEY = "sairo-mock-bulk-properties";
const IMPORT_CONTRACTS_STORAGE_KEY = "sairo-mock-import-contracts";
const IMPORT_SESSIONS_STORAGE_KEY = "sairo-mock-import-sessions";
const VISIT_EXTRA_STORAGE_KEY = "sairo-mock-visit-extra";
const BUILDING_PROPERTIES_STORAGE_KEY = "sairo-mock-building-properties";

/** 접근 상태를 점검할 때 쓰는 모의 역할. 저장소 값 하나로 접근 상태와 역할을 함께 정한다. */
const ACCESS_STATE_ROLES: Record<string, Partial<AuthContextResponse>> = {
  OWNER_OVERDUE: { role: "OWNER", accessCondition: "PAYMENT_OVERDUE" },
  AGENT_OVERDUE: { role: "AGENT", accessCondition: "PAYMENT_OVERDUE" },
  DEPUTY_OVERDUE: { role: "DEPUTY", accessCondition: "PAYMENT_OVERDUE" },
  OWNER_UNPAID: { role: "OWNER", accessCondition: "VERIFIED_UNPAID" },
  AGENT_UNPAID: { role: "AGENT", accessCondition: "VERIFIED_UNPAID" },
  OWNER_REVIEW: { role: "OWNER", accessCondition: "OFFICE_UNDER_REVIEW" },
  AGENT_REVIEW: { role: "AGENT", accessCondition: "OFFICE_UNDER_REVIEW" },
  OWNER_REVOKED: {
    role: "OWNER",
    accessCondition: "AUTH_REVOKED",
    restrictionReason: "REVOKED",
  },
  OWNER_SUSPENDED: {
    role: "OWNER",
    accessCondition: "AUTH_REVOKED",
    restrictionReason: "REVERIFICATION_SUSPENDED",
  },
  AGENT_REVOKED: {
    role: "AGENT",
    accessCondition: "AUTH_REVOKED",
    restrictionReason: "REVOKED",
  },
  REMOVED: { role: null, accessCondition: "REMOVED", removalReason: "REMOVED" },
  RETURN_EXPIRED: { role: null, accessCondition: "RETURN_EXPIRED" },
  NEW: { accessCondition: "PRE_VERIFICATION", officeId: null, role: null },
};

/** 승인된 구성원에게 서버가 돌려주는 내 소속. 목록의 '나' 조건이 이 번호를 쓴다. */
function setMyMembership(membershipId: number, role: "OWNER" | "AGENT" | "DEPUTY"): void {
  setMockOfficeState({
    myMembership: {
      membershipId,
      officeId: 12,
      officeName: "사이로 공인중개사사무소",
      role,
      status: "APPROVED",
      requestSource: "REQUEST",
      createdAt: "2026-11-10T09:00:00+09:00",
      updatedAt: "2026-11-10T09:00:00+09:00",
      version: 1,
    },
  });
}

function applyStoredRole(): void {
  try {
    const role = window.localStorage.getItem(ROLE_STORAGE_KEY);
    if (role === "OWNER" || role === "AGENT" || role === "DEPUTY") {
      setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role });
      setMyMembership(2, role);
    } else if (role !== null && role in ACCESS_STATE_ROLES) {
      const state = ACCESS_STATE_ROLES[role];
      setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, ...state });
      // 이용료가 밀려 읽기 전용이 되어도 승인된 구성원이라 내 소속은 그대로 온다.
      if (state?.role && state.accessCondition === "PAYMENT_OVERDUE") {
        setMyMembership(2, state.role);
      }
    }
  } catch {
    return;
  }
}

/**
 * 아직 켜지 않은 사무소 기능을 점검할 때 쓴다. 쉼표로 나눈 이름(notifications, contact, invitations, coowners)의
 * 기능이 있는 서버처럼 응답한다. 보낸 초대 목록만 기본으로 있고 나머지는 없다.
 */
function applyStoredOfficeExtra(): void {
  try {
    const names = window.localStorage.getItem(OFFICE_EXTRA_STORAGE_KEY)?.split(",") ?? [];
    if (names.includes("notifications")) {
      setMockOfficeExtra({ notifications: [buildMockAccountNotification()] });
    }
    if (names.includes("contact")) setMockOfficeExtra({ businessContactPhone: null });
    // 순회 점검이 뜻 없는 404를 만나지 않도록 보낸 초대 목록만 기본으로 켠다. 기능이 없는 서버는 no-invitations로 확인한다.
    setMockOfficeExtra({
      invitationsEnabled: !names.includes("no-invitations"),
      invitations: names.includes("invitations") ? [buildMockInvitation()] : [],
    });
    if (names.includes("coowners")) {
      setMockOfficeExtra({ coOwners: { enabled: true, myPermissions: ["STAFF"], items: [] } });
    }
  } catch {
    return;
  }
}

/** 운영 콘솔의 하위 역할 점검용. 쉼표로 나눈 역할 목록으로 운영자 역할을 줄인다. */
function applyStoredOpsRoles(): void {
  try {
    const stored = window.localStorage.getItem(OPS_ROLES_STORAGE_KEY);
    if (stored === null) return;
    const roles = toOpsRoles(stored.split(",").map((value) => value.trim()));
    setMockOperatorRoles(roles);
    // 대표 시나리오(REPRESENTATIVE 포함)를 고르면 운영자 목록의 본인 행에도 대표 권한을 맞춰 둔다.
    setMockOperatorRepresentative(1, roles.includes("REPRESENTATIVE"));
  } catch {
    return;
  }
}

/** 운영 콘솔의 신뢰 기기 화면 점검용. 값이 `enabled`이면 서버가 기능을 켠 것처럼 응답한다. 기본은 꺼짐이다. */
function applyStoredTrustedDevice(): void {
  try {
    if (window.localStorage.getItem(TRUSTED_DEVICE_STORAGE_KEY) === "enabled") {
      setMockTrustedDevices({ enabled: true });
    }
  } catch {
    return;
  }
}

/**
 * 검색 목록이 넘치는 화면을 점검할 때 쓴다. 값이 건수(1~100)이면 이름이 "검색 후보 01"처럼 이어지는 활성 매물을
 * 그만큼 더한다. 기본은 더하지 않는다.
 */
function applyStoredBulkProperties(): void {
  try {
    const count = Number(window.localStorage.getItem(BULK_PROPERTIES_STORAGE_KEY));
    if (!Number.isInteger(count) || count < 1 || count > 100) return;
    const extra = Array.from({ length: count }, (_, index) =>
      buildMockProperty({
        propertyId: 9000 + index,
        name: `검색 후보 ${String(index + 1).padStart(2, "0")}`,
      }),
    );
    setMockPropertyState({ properties: [...getMockPropertyState().properties, ...extra] });
  } catch {
    return;
  }
}

/** 값이 `enabled`이면 여러 파일 묶음과 큰 파일 올리기를 받는 서버처럼 응답한다. 기본은 지금 운영과 같은 꺼짐이다. */
function applyStoredImportSessions(): void {
  try {
    if (window.localStorage.getItem(IMPORT_SESSIONS_STORAGE_KEY) === "enabled") {
      enableMockImportSessions();
    }
  } catch {
    return;
  }
}

/** 건물 묶음과 대표 사진을 점검할 때 쓴다. 값이 `enabled`이면 같은 건물의 호실 세 건을 더한다. */
function applyStoredBuildingProperties(): void {
  try {
    if (window.localStorage.getItem(BUILDING_PROPERTIES_STORAGE_KEY) !== "enabled") return;
    setMockPropertyState({
      properties: [...getMockPropertyState().properties, ...mockBuildingProperties()],
    });
  } catch {
    return;
  }
}

/** 값이 없으면 기능 묶음이 배포된 서버처럼 답한다. none은 이전 서버(404), 그 밖은 켤 기능 이름을 쉼표로 이은 목록이다. */
function applyStoredWorkFeatures(): void {
  try {
    const stored = window.localStorage.getItem("sairo-mock-work-features");
    if (stored === null) return;
    setMockWorkFeatures(
      stored === "none"
        ? null
        : Object.fromEntries(stored.split(",").map((name) => [name.trim(), true])),
    );
    // 나눠 맡는 업무를 켜면 다른 구성원(1번)이 올려 둔 업무 하나를 맡아 볼 수 있게 한다.
    if (stored.split(",").includes("openTasks")) {
      const { tasks } = getMockWorkState();
      setMockWorkState({
        tasks: [
          ...tasks,
          buildMockTask({
            taskId: 6003,
            title: "열쇠 받아 오기",
            assigneeMembershipId: 1,
            assigneeName: "김대표",
          }),
        ],
        openTasks: {
          6003: { openedBy: 1, claimedBy: null, openedAt: "2026-11-10T09:00:00+09:00" },
        },
      });
    }
  } catch {
    return;
  }
}

/**
 * 업무 범위를 좁힌 사무소의 중개사 화면 점검용. 값은 302번 고객을 공유받은 방식(view 또는 edit)이다.
 * 301번 고객의 관련 매물은 서버가 가려 보낸 것처럼 바꾼다.
 */
function applyStoredRecordScope(): void {
  try {
    const stored = window.localStorage.getItem("sairo-mock-record-scope");
    if (stored !== "view" && stored !== "edit") return;
    setMockRecordScope({
      shares: {
        "CUSTOMER:302": [{ membershipId: 2, name: "이중개", canEdit: stored === "edit" }],
      },
    });
    setMockCustomerState({
      customers: getMockCustomerState().customers.map((customer) => ({
        ...customer,
        relatedProperties: customer.relatedProperties.map((item) => ({
          ...item,
          propertyName: "권한 없는 매물",
        })),
      })),
    });
  } catch {
    return;
  }
}

/** 화면 대조용 캡처에서만 쓴다. 휴대폰 인증을 요구하는 가입 화면을 열 때 저장소 값으로 켠다. */
function applyStoredPhoneVerification(): void {
  try {
    if (window.localStorage.getItem("sairo-mock-phone-verification") === "required") {
      setMockPhoneVerificationRequired(true);
    }
  } catch {
    return;
  }
}

/** 계약·매물 거래 조건 가져오기와 전화번호 제안 점검용. 값이 `enabled`이면 서버가 이 기능을 지원하는 것처럼 응답한다. 기본은 꺼짐이다. */
function applyStoredImportContracts(): void {
  try {
    if (window.localStorage.getItem(IMPORT_CONTRACTS_STORAGE_KEY) !== "enabled") return;
    migrationState.targetTypes = ["CUSTOMER", "PROPERTY", "CONTRACT"];
    migrationState.dealFieldsSupported = true;
    migrationState.sessions = true;
    migrationState.phoneSuggestion = true;
  } catch {
    return;
  }
}

/**
 * 아직 켜지 않은 방문 기능을 점검할 때 쓴다. 쉼표로 나눈 이름(staff, cobrokerage, followup, direct, notices)의 기능이 있는 서버처럼
 * 응답한다. 기본은 모두 없다.
 */
function applyStoredVisitExtra(): void {
  try {
    const names = window.localStorage.getItem(VISIT_EXTRA_STORAGE_KEY)?.split(",") ?? [];
    if (names.includes("staff")) setMockVisitStaff({ enabled: true });
    if (names.includes("direct")) setMockVisitState({ directRecordEnabled: true });
    if (names.includes("notices")) enableMockContractNotices();
    if (names.includes("cobrokerage")) {
      setMockCobrokerage({ enabled: true, received: [buildMockReceivedOffer({ offerId: 6001 })] });
    }
    if (names.includes("followup")) {
      getMockContractExtraState().followupPlans = {
        9101: {
          extendedTasksEnabled: true,
          balanceDateMismatch: true,
          items: [
            {
              kind: "INTERIM",
              sequenceNo: 1,
              dueDate: "2026-11-20",
              daysLeft: 10,
              state: "UPCOMING",
            },
            { kind: "BALANCE", dueDate: "2026-12-15", daysLeft: 35, state: "UPCOMING" },
          ],
          settlementMonths: { agreedFee: "2026-12", leaseMaturity: null },
        },
      };
    }
  } catch {
    return;
  }
}

/**
 * 공유 업무 점검용. 값이 `OWNER`나 `AGENT`이면 공유 업무 기능을 제공하는 서버처럼 답하고,
 * 대표(1번)나 소속공인중개사(2번)로서 대표가 만든 공유 업무 하나를 볼 수 있게 한다. 기본은 꺼짐이다.
 */
function workSharingHandlersForCheck() {
  try {
    const role = window.localStorage.getItem(WORK_SHARING_STORAGE_KEY);
    if (role !== "OWNER" && role !== "AGENT") return [];
    const callerMembershipId = role === "OWNER" ? 1 : 2;
    setMyMembership(callerMembershipId, role);
    setMockWorkState({
      callerRole: role,
      callerMembershipId,
      tasks: [
        buildMockTask({ taskId: 6001, title: "방문 안내 문자 확인" }),
        buildMockTask({
          taskId: 6002,
          title: "현장 사진 다시 찍기",
          assigneeMembershipId: 1,
          assigneeName: "김대표",
        }),
      ],
      taskShares: { 6002: [1, 2] },
    });
    return [
      http.get("/api/public/launch-availability", () =>
        HttpResponse.json(
          { ...launchAvailabilityFixture, workSharingAvailable: true },
          { headers: { "Cache-Control": "no-store" } },
        ),
      ),
    ];
  } catch {
    return [];
  }
}

setMockBulkJobsEnabled(true);
setMockPropertyGroupsEnabled(true);
applyStoredRole();
applyStoredImportContracts();
applyStoredOfficeExtra();
applyStoredOpsRoles();
applyStoredTrustedDevice();
applyStoredBulkProperties();
applyStoredImportSessions();
applyStoredBuildingProperties();
applyStoredWorkFeatures();
applyStoredRecordScope();
applyStoredPhoneVerification();
applyStoredVisitExtra();

export const worker = setupWorker(
  ...workSharingHandlersForCheck(),
  ...legalReviewHandlers,
  ...handlers,
);
