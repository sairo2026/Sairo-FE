import { setupWorker } from "msw/browser";
import { toOpsRoles } from "@/features/ops/model/roles";
import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";
import { handlers } from "./handlers";
import { setMockPhoneVerificationRequired } from "./handlers/account";
import { MOCK_ACTIVE_CONTEXT, setMockAuthContext } from "./handlers/auth";
import { legalReviewHandlers } from "./handlers/legal-review";
import { setMockOperatorRepresentative } from "./handlers/ops-operators";
import { setMockOperatorRoles, setMockTrustedDevices } from "./handlers/ops-session";
import { getMockContractExtraState } from "./handlers/contract-extra";
import { enableMockContractNotices } from "./handlers/contract-notices";
import { buildMockProperty, getMockPropertyState, setMockPropertyState } from "./handlers/property";
import { setMockVisitState } from "./handlers/visit";
import { buildMockReceivedOffer, setMockCobrokerage } from "./handlers/visit-cobrokerage";
import { setMockVisitStaff } from "./handlers/visit-staff";

const ROLE_STORAGE_KEY = "sairo-mock-office-role";
const OPS_ROLES_STORAGE_KEY = "sairo-mock-ops-roles";
const TRUSTED_DEVICE_STORAGE_KEY = "sairo-mock-trusted-device";
const BULK_PROPERTIES_STORAGE_KEY = "sairo-mock-bulk-properties";
const VISIT_EXTRA_STORAGE_KEY = "sairo-mock-visit-extra";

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

function applyStoredRole(): void {
  try {
    const role = window.localStorage.getItem(ROLE_STORAGE_KEY);
    if (role === "OWNER" || role === "AGENT" || role === "DEPUTY") {
      setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role });
    } else if (role !== null && role in ACCESS_STATE_ROLES) {
      setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, ...ACCESS_STATE_ROLES[role] });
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

applyStoredRole();
applyStoredOpsRoles();
applyStoredTrustedDevice();
applyStoredBulkProperties();
applyStoredPhoneVerification();
applyStoredVisitExtra();

export const worker = setupWorker(...legalReviewHandlers, ...handlers);
