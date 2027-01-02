import type { AuthContextResponse } from "@/lib/api/contracts/common.schema";
import { formatSeoulDate, formatSeoulDateTime } from "@/shared/lib/format";
import { canJoinAfterResigning } from "@/shared/session/office-membership";
import { isOfficeRole } from "./access-policy";
import { AUTH_ROUTES } from "./routes";

export type AccessNoticeAction = { label: string; href: string };

export type AccessNotice = {
  title: string;
  description: string;
  details: string[];
  actions: AccessNoticeAction[];
  /** 지금 할 일이 하나로 정해진 화면에서 접어 두는 나머지 이동 경로. */
  moreActions?: AccessNoticeAction[];
};

const OVERDUE_TITLE = {
  UNPAID: "결제하지 못한 이용료가 있어 읽기만 가능합니다",
  SUBSCRIPTION_ENDED: "구독이 끝나 읽기만 가능합니다",
  UNKNOWN: "사무소 업무는 읽기만 가능합니다",
} as const;

const OVERDUE_GUIDE = {
  UNPAID: "구독·결제에서 미납 금액을 확인해 주세요.",
  SUBSCRIPTION_ENDED: "필요한 자료는 반환 기간 안에 내려받아 주세요.",
  UNKNOWN: "구독·결제에서 구독 종료 여부와 실제 미납 금액을 확인해 주세요.",
} as const;

const ACCOUNT_ACTIONS: AccessNoticeAction[] = [
  { label: "내 계정", href: AUTH_ROUTES.account },
  { label: "지원 문의", href: AUTH_ROUTES.support },
];

function describeRejection(context: AuthContextResponse): string[] {
  const rejection = context.unresolvedRejection;
  if (!rejection) return [];
  const reason = typeof rejection.reason === "string" ? rejection.reason : null;
  return reason ? [`거절 사유: ${reason}`] : ["처리되지 않은 거절 내역이 있습니다."];
}

function describePreVerification(context: AuthContextResponse): AccessNotice {
  const isWaitingMembership =
    context.pendingMembershipId !== null && context.pendingMembershipId !== undefined;
  if (isWaitingMembership) {
    return {
      title: "사무소 참여 승인을 기다리고 있습니다",
      description:
        "사무소 대표가 참여 요청을 승인하면 업무 화면을 사용할 수 있습니다. 대표가 보낸 초대라면 참여 요청 상태 화면에서 직접 수락해야 합니다. 그동안 요청 상태 확인과 철회, 계정 관리만 할 수 있습니다.",
      details: describeRejection(context),
      actions: [{ label: "참여 요청 상태 확인", href: "/office/membership" }, ...ACCOUNT_ACTIONS],
    };
  }
  const isDrafting =
    context.pendingRegistrationId !== null && context.pendingRegistrationId !== undefined;
  if (isDrafting) {
    return {
      title: "사무소 인증이 필요합니다",
      description:
        "본인 인증과 사무소 인증 신청을 마치면 업무 화면을 사용할 수 있습니다. 작성 중인 신청은 이어서 작성하고 증빙을 제출할 수 있습니다.",
      details: describeRejection(context),
      actions: [
        { label: "사무소 인증 신청", href: AUTH_ROUTES.officeVerification },
        ...ACCOUNT_ACTIONS,
      ],
    };
  }
  return {
    title: "사무소를 만들거나 참여해 주세요",
    description:
      "새 사무소를 등록하거나 기존 사무소에 참여 요청을 보내면 업무 화면을 사용할 수 있습니다. 사무소 대표에게 초대를 받았다면 초대를 받은 이메일로 가입한 계정에서 수락할 수 있습니다.",
    details: describeRejection(context),
    actions: [{ label: "사무소 만들기·참여하기", href: "/office/start" }, ...ACCOUNT_ACTIONS],
  };
}

function describeRestriction(context: AuthContextResponse): AccessNotice {
  const isOwner = context.role === "OWNER";
  const isSuspended = context.restrictionReason === "REVERIFICATION_SUSPENDED";
  const base = isSuspended
    ? {
        title: "재인증이 중단되어 접근이 제한되었습니다",
        description:
          "사업자 재인증이 중단되어 업무 화면을 사용할 수 없습니다. 대표는 사무소 인증 확인과 구독, 반환용 조회와 내보내기를 할 수 있습니다.",
      }
    : {
        title: "사무소 인증이 회수되어 접근이 제한되었습니다",
        description:
          "사업자 인증이 회수되어 업무 화면을 사용할 수 없습니다. 대표는 사무소 인증 확인과 구독, 반환용 조회와 내보내기를 할 수 있습니다.",
      };
  return {
    ...base,
    details: isOwner ? [] : ["직원은 대표가 인증을 정리할 때까지 사무소 데이터를 볼 수 없습니다."],
    actions: isOwner
      ? [
          { label: "사무소 인증 확인", href: AUTH_ROUTES.officeVerification },
          { label: "구독·결제", href: AUTH_ROUTES.billing },
          ...ACCOUNT_ACTIONS,
        ]
      : ACCOUNT_ACTIONS,
  };
}

function describeRemoved(context: AuthContextResponse): AccessNotice {
  const titles = {
    RESIGNED: "사무소에서 나가셨습니다",
    REMOVED: "사무소에서 내보내졌습니다",
    SUSPENDED: "사무소 접근이 정지되었습니다",
  } as const;
  const reason = context.removalReason ?? "REMOVED";
  const canJoin = canJoinAfterResigning(context);
  return {
    title: titles[reason],
    description: canJoin
      ? "이전 사무소 자료에 대한 접근이 종료됐습니다. 다른 사무소에 참여를 신청할 수 있습니다."
      : "사무소 데이터는 더 이상 볼 수 없습니다. 본인 계정 관리와 소속 해제, 지원 문의는 계속 사용할 수 있습니다.",
    details: [],
    actions: canJoin
      ? [{ label: "다른 사무소에 참여하기", href: "/office/join" }, ...ACCOUNT_ACTIONS]
      : ACCOUNT_ACTIONS,
  };
}

export function describeAccess(context: AuthContextResponse): AccessNotice | null {
  const isOwner = isOfficeRole(context.role) && context.role === "OWNER";
  switch (context.accessCondition) {
    case "ACTIVE":
      return null;
    case "PRE_VERIFICATION":
      return describePreVerification(context);
    case "OFFICE_UNDER_REVIEW":
      return {
        title: "사무소 인증을 심사하고 있습니다",
        description: isOwner
          ? "접수 후 2영업일 안에 결과를 안내하는 것을 목표로 합니다. 심사가 끝나면 이 화면이 자동으로 바뀝니다. 심사 중에는 인증 서류와 심사 상태 확인, 지원 문의, 탈퇴만 할 수 있고 업무 데이터는 사용할 수 없습니다."
          : "사무소 인증 심사가 끝나고 대표가 이용을 시작하면 업무 화면을 사용할 수 있습니다.",
        details: describeRejection(context),
        actions: [
          ...(isOwner ? [{ label: "심사 상태 확인", href: AUTH_ROUTES.officeVerification }] : []),
          ...ACCOUNT_ACTIONS,
        ],
      };
    case "VERIFIED_UNPAID":
      return {
        title: isOwner ? "사무소 인증을 완료했습니다" : "대표의 이용 시작을 기다리고 있습니다",
        description: isOwner
          ? "아직 사무소 업무 화면을 사용할 수 없습니다. 구독·결제에서 요금제와 이용을 시작하는 방법을 확인해 주세요."
          : "사무소 인증은 끝났습니다. 대표가 사무소 이용을 시작하면 업무 화면이 자동으로 열립니다.",
        details: [],
        actions: isOwner
          ? [{ label: "구독·결제 시작", href: AUTH_ROUTES.billing }]
          : ACCOUNT_ACTIONS,
        ...(isOwner
          ? {
              moreActions: [
                { label: "직원 초대·참여 승인", href: "/members/requests" },
                ...ACCOUNT_ACTIONS,
              ],
            }
          : {}),
      };
    case "PAYMENT_OVERDUE":
      return {
        title: OVERDUE_TITLE[context.overdueReason ?? "UNKNOWN"],
        description: isOwner
          ? `기존 자료 조회와 허용된 내보내기가 가능합니다. ${OVERDUE_GUIDE[context.overdueReason ?? "UNKNOWN"]}`
          : "기존 자료 조회와 허용된 내보내기가 가능합니다. 이용 상태는 사무소 대표에게 확인해 주세요.",
        details: context.returnPeriodEndsAt
          ? [`반환 기간 종료: ${formatSeoulDate(context.returnPeriodEndsAt)}`]
          : [],
        actions: [
          ...(isOwner ? [{ label: "구독·결제", href: AUTH_ROUTES.billing }] : []),
          ...ACCOUNT_ACTIONS,
        ],
      };
    case "AUTH_REVOKED":
      return describeRestriction(context);
    case "REMOVED":
      return describeRemoved(context);
    case "RETURN_EXPIRED":
      return {
        title: "데이터 반환 기간이 끝났습니다",
        description:
          "사무소 업무 데이터에는 더 이상 접근할 수 없습니다. 보관 문서는 별도의 보관권한자만 열람할 수 있습니다.",
        details: [],
        actions: ACCOUNT_ACTIONS,
      };
  }
}

/** 구독이 정상이지만 미납 유예 중일 때 업무 화면 위에 띄우는 안내 문구. */
/** 읽기 전용일 때 화면 위에 계속 보이는 안내. 까닭을 모르면 이용 상태를 확인하도록 적는다. */
export function describeOverdueBanner(context: AuthContextResponse): string {
  if (context.overdueReason === "UNPAID") {
    return "결제하지 못한 이용료가 있어 사무소 업무는 읽기만 가능합니다. 대표가 구독·결제에서 미납 금액을 확인해 주세요.";
  }
  if (context.overdueReason === "SUBSCRIPTION_ENDED") {
    return "구독이 끝나 사무소 업무는 읽기만 가능합니다. 대표가 구독·결제에서 구독 상태와 자료를 내려받을 수 있는 기간을 확인해 주세요.";
  }
  return "현재 사무소 업무는 읽기만 가능합니다. 대표가 구독·결제에서 이용 상태를 확인해 주세요.";
}

export function describeGrace(context: AuthContextResponse): string | null {
  if (context.accessCondition !== "ACTIVE" || !context.graceUntil) return null;
  return `결제가 확인되지 않았습니다. ${formatSeoulDateTime(context.graceUntil)}까지 결제를 마치지 않으면 읽기만 가능해집니다.`;
}
