import type { BadgeTone, SemanticStatus } from "@/shared/components/ui/badge";

export const COORDINATION_STATUSES = [
  "TIME_COLLECTING",
  "COORDINATABLE",
  "FINAL_CONFIRMATION_REQUIRED",
  "APPLYING",
  "CONFIRMED",
  "RESCHEDULE_REQUIRED",
  "VISIT_COMPLETED",
  "VISIT_INCOMPLETE",
  "CANCELLED",
] as const;
export type CoordinationStatus = (typeof COORDINATION_STATUSES)[number];

/**
 * 후보 매물을 새로 담을 수 있는 조율 상태다. 서버가 이 밖의 상태에서는 후보 추가를 거절한다(재조율 필요·확정 완료·종료 상태 포함).
 * 조율 상세의 후보 추가 버튼과 허용받은 매물의 담을 조율 목록이 같은 집합을 쓴다.
 */
export const CANDIDATE_ADDABLE_STATUSES: readonly string[] = [
  "TIME_COLLECTING",
  "COORDINATABLE",
  "FINAL_CONFIRMATION_REQUIRED",
  "APPLYING",
];

export const COORDINATION_STATUS_LABEL: Record<CoordinationStatus, string> = {
  TIME_COLLECTING: "시간 수집 중",
  COORDINATABLE: "조율 가능",
  FINAL_CONFIRMATION_REQUIRED: "신청·확정 대기",
  APPLYING: "신청 진행",
  CONFIRMED: "확정 완료",
  RESCHEDULE_REQUIRED: "재조율 필요",
  VISIT_COMPLETED: "방문 완료",
  VISIT_INCOMPLETE: "미방문 종료",
  CANCELLED: "취소",
};

export const COORDINATION_STATUS_TONE: Record<CoordinationStatus, BadgeTone> = {
  TIME_COLLECTING: "rose",
  COORDINATABLE: "orange",
  FINAL_CONFIRMATION_REQUIRED: "lime",
  APPLYING: "teal",
  CONFIRMED: "mint",
  RESCHEDULE_REQUIRED: "violet",
  VISIT_COMPLETED: "gray",
  VISIT_INCOMPLETE: "silver",
  CANCELLED: "crimson",
};

export const COORDINATION_STATUS_GROUP: Record<CoordinationStatus, SemanticStatus> = {
  TIME_COLLECTING: "progress",
  COORDINATABLE: "progress",
  FINAL_CONFIRMATION_REQUIRED: "progress",
  APPLYING: "progress",
  CONFIRMED: "success",
  RESCHEDULE_REQUIRED: "warning",
  VISIT_COMPLETED: "success",
  VISIT_INCOMPLETE: "neutral",
  CANCELLED: "neutral",
};

export function isCoordinationStatus(value: string): value is CoordinationStatus {
  return (COORDINATION_STATUSES as readonly string[]).includes(value);
}

export function statusLabel(value: string): string {
  return isCoordinationStatus(value) ? COORDINATION_STATUS_LABEL[value] : value;
}

export function statusTone(value: string): BadgeTone {
  return isCoordinationStatus(value) ? COORDINATION_STATUS_TONE[value] : "gray";
}

export type StatusStage = { label: string; hint?: string };

/**
 * 상세 화면 전용 단계 표시. 서버 상태 값은 그대로 두고 같은 상태 안의 실제 단계만 나눠 보인다.
 * 최종 확정 대기 상태는 일정 저장 직후(확정 없음)와 일부만 확정된 때를 함께 가리킨다.
 */
export function statusStage(status: string, hasConfirmedVisit: boolean): StatusStage {
  if (status === "FINAL_CONFIRMATION_REQUIRED") {
    return hasConfirmedVisit
      ? {
          label: "일부 확정",
          hint: "일부 매물만 확정되었습니다. 확정되지 않은 매물은 새로 신청해 주세요.",
        }
      : {
          label: "신청 준비",
          hint: "일정 구성이 끝났습니다. 방문 신청을 내면 승인자가 비교해 선택하고 모든 매물이 확정되면 확정 완료가 됩니다.",
        };
  }
  if (status === "APPLYING") {
    return { label: statusLabel(status), hint: "신청을 낸 매물은 승인자가 선택하면 확정됩니다." };
  }
  const hint = STATUS_HINT[status];
  return hint ? { label: statusLabel(status), hint } : { label: statusLabel(status) };
}

const STATUS_HINT: Record<string, string> = {
  TIME_COLLECTING:
    "고객 링크를 발급해 직접 전달해 주세요. 고객이 가능한 시간을 제출하면 일정을 구성할 수 있습니다.",
  COORDINATABLE:
    "고객이 가능한 시간을 제출했습니다. 매물마다 승인자 조건이 있는지 확인하고 일정 구성을 저장해 주세요.",
  CONFIRMED:
    "모든 매물이 확정되었습니다. 아래 확정 안내에서 안내문을 복사해 고객과 승인자에게 전달하고 전달 기록을 남겨 주세요.",
  RESCHEDULE_REQUIRED:
    "변경이 필요한 확정 방문이 있습니다. 변경 신청을 내거나 일정을 다시 구성해 주세요.",
};

export const NEXT_ACTION_HASH: Partial<Record<CoordinationStatus, string>> = {
  COORDINATABLE: "#schedule",
  FINAL_CONFIRMATION_REQUIRED: "#requests",
  APPLYING: "#requests",
  RESCHEDULE_REQUIRED: "#schedule",
};

export const APPROVER_TYPE_LABEL = {
  OCCUPANT: "점유자",
  OWNER: "소유자",
  DELEGATE: "위임받은 관리인",
} as const;

export const APPROVAL_ROLE_LABEL = {
  PRIMARY: "대표 승인자",
  CO_APPROVER: "공동 승인자",
} as const;

export const APPROVAL_SOURCE_LABEL = { DIRECT: "승인자 본인", PROXY: "중개사 대리 입력" } as const;

export const GRANT_STATE_LABEL = { ACTIVE: "적용 중", EXPIRED: "만료", REVOKED: "회수" } as const;
export const GRANT_STATE_TONE: Record<keyof typeof GRANT_STATE_LABEL, BadgeTone> = {
  ACTIVE: "green",
  EXPIRED: "gray",
  REVOKED: "red",
};

export const CONFLICT_TYPE_LABEL = {
  MANAGER_OVERLAP: "담당자 일정과 겹침",
  CUSTOMER_OVERLAP: "고객 일정과 겹침",
  PROPERTY_OVERLAP: "매물 방문과 겹침",
} as const;

export const ITEM_RESULT_LABEL = {
  SCHEDULED: "예정",
  COMPLETED: "방문 완료",
  NO_SHOW: "불참",
  CANCELLED: "취소",
} as const;

export const MAX_CANDIDATES = 20;
export const MAX_PERIOD_DAYS = 30;

export function labelOf<T extends string>(map: Record<T, string>, key: string): string {
  return (map as Record<string, string>)[key] ?? key;
}

export const TRUST_STATE_LABEL = {
  NO_DATA: "자료 없음",
  INSUFFICIENT: "표본 부족",
  AVAILABLE: "요약 가능",
} as const;

export const TRUST_BAND_LABEL = {
  HIGH: "대부분 지킴",
  MID: "일부 지킴",
  LOW: "지키지 않았다는 응답이 많음",
} as const;

export const TRUST_INDICATOR_LABEL = {
  PUNCTUALITY: "약속한 시각에 방문 시작",
  ADVANCE_CONTACT: "방문 전 확인·변경 연락",
  AS_REQUESTED: "신청한 인원·시간·요청사항대로 진행",
} as const;

export const APPLICANT_RELATION_LABEL = {
  OWNER_OFFICE: "매물을 가진 사무소",
  GRANTED_OFFICE: "허용받은 사무소",
} as const;

export const CANCEL_REASON_CODES = [
  "USER_CANCEL",
  "APPROVER_REASON",
  "CUSTOMER_REASON",
  "OTHER",
] as const;

export const CANCEL_REASON_LABEL = {
  USER_CANCEL: "직원 취소",
  APPROVER_REASON: "승인자 사유",
  CUSTOMER_REASON: "고객 사유",
  OTHER: "기타",
} as const;

export const NOTICE_METHOD_LABEL = {
  KAKAO: "카카오톡",
  SMS: "문자",
  PHONE: "전화",
  IN_PERSON: "직접 전달",
  EMAIL: "이메일",
} as const;

export const NOTICE_RECIPIENT_LABEL = {
  CUSTOMER: "고객",
  APPROVER: "출입 승인자",
  OTHER: "현장에서 만난 상대",
} as const;

export const LEGAL_ROLE_LABEL = {
  /** 서버는 OWNER 멤버십이면 법인·개인과 무관하게 이 값을 준다. 자격 명칭 없이 대표라는 사실만 보인다. */
  REPRESENTATIVE_AGENT: "대표",
  AFFILIATED_AGENT: "소속공인중개사",
  ASSISTANT: "중개보조원",
  /** 법적 신분이 확인되지 않은 직원. 자격을 단정하지 않고 직원으로만 안내한다. */
  STAFF: "직원",
} as const;

/**
 * 고객 화면(방문 안내 링크·방문 요청·확정 조회)의 담당자 한 줄. 세 화면이 모두 ManagerLine으로 이 맵만 쓴다.
 * - ASSISTANT·STAFF는 DOCS 정책안 §3.0 ⑦ 확정 문구다. 대표가 확인해 기록한 법적 신분이 중개보조원일 때만
 *   중개보조원으로 표시하고, 그 밖의 직원은 자격을 단정하지 않고 "담당 직원"으로만 보인다.
 * - 대표(REPRESENTATIVE_AGENT)는 자격 명칭 없이 "담당 대표 {이름}"만 보인다(DOCS 정정 결정). 소속공인중개사는
 *   대표가 고용명부로 연결한 경우의 현행 표기를 유지한다. 표기를 바꿀 때는 이 맵만 고친다.
 */
export const MANAGER_LINE_TEXT: Record<keyof typeof LEGAL_ROLE_LABEL, (name: string) => string> = {
  REPRESENTATIVE_AGENT: (name) => `담당 ${LEGAL_ROLE_LABEL.REPRESENTATIVE_AGENT} ${name}`,
  AFFILIATED_AGENT: (name) => `담당 ${name} (${LEGAL_ROLE_LABEL.AFFILIATED_AGENT})`,
  ASSISTANT: (name) => `담당 ${name}은 중개보조원입니다`,
  STAFF: (name) => `담당 직원 ${name}`,
};

/**
 * 담당자 한 줄 문구를 고른다. 맵에 없는 값(값 없음, BE가 나중에 추가할 NOT_ASSISTANT·UNCONFIRMED 등)은
 * 자격을 단정하지 않고 모두 "담당 직원 {이름}"으로 보인다.
 */
export function managerLineText(role: string | null | undefined, name: string): string {
  const render =
    typeof role === "string" && Object.hasOwn(MANAGER_LINE_TEXT, role)
      ? MANAGER_LINE_TEXT[role as keyof typeof MANAGER_LINE_TEXT]
      : MANAGER_LINE_TEXT.STAFF;
  return render(name);
}

/** 확정된 방문 묶음·항목의 상태. 홈의 조율 현황과 같은 문구·색(확정 완료 초록, 재조율 필요 빨강, 취소 회색)을 쓴다. */
export const PUBLIC_VISIT_STATE_LABEL = {
  VALID: COORDINATION_STATUS_LABEL.CONFIRMED,
  CANCELLED: COORDINATION_STATUS_LABEL.CANCELLED,
  RESCHEDULE_REQUIRED: COORDINATION_STATUS_LABEL.RESCHEDULE_REQUIRED,
  SUPERSEDED: "대체됨",
} as const;

export const PUBLIC_VISIT_STATE_TONE: Record<keyof typeof PUBLIC_VISIT_STATE_LABEL, BadgeTone> = {
  VALID: COORDINATION_STATUS_TONE.CONFIRMED,
  CANCELLED: COORDINATION_STATUS_TONE.CANCELLED,
  RESCHEDULE_REQUIRED: COORDINATION_STATUS_TONE.RESCHEDULE_REQUIRED,
  SUPERSEDED: "gray",
};

export const REVIEW_ANSWER_LABEL = {
  YES: "예",
  NO: "아니오",
  SKIP: "답하지 않음",
} as const;

export const REVIEW_QUESTIONS = [
  {
    key: "punctuality",
    label: "약속한 방문 시각에 맞춰 방문을 시작했나요",
  },
  {
    key: "advanceContact",
    label: "방문 전에 방문 확인이나 변경·지연에 대한 연락이 있었나요",
  },
  {
    key: "asRequested",
    label: "신청한 인원·소요시간·요청사항에 맞게 진행됐나요",
  },
] as const;

export const APPROVER_REVIEW_STATUS_LABEL = {
  NONE: "미입력",
  SUBMITTED: "입력됨",
  WITHDRAWN: "철회됨",
  LOCKED: "잠김",
} as const;

export const RECEIVED_REVIEW_STATUS_LABEL = {
  ACTIVE: "유지",
  DISPUTED: "이의 처리 중",
  REMOVED: "삭제됨",
} as const;

export const DISPUTE_STATUS_LABEL = {
  OPEN: "처리 중",
  UPHELD: "평가 유지",
  REMOVED: "평가 삭제",
} as const;

export const DISPUTE_REASON_LABEL = {
  FACT_INCORRECT: "사실과 다름",
  WRONG_TARGET: "다른 방문이나 다른 중개사에 대한 평가",
  OTHER: "기타",
} as const;

export type LinkValidity = "ACTIVE" | "EXPIRED" | "REVOKED";

export const LINK_VALIDITY_LABEL: Record<LinkValidity, string> = {
  ACTIVE: "사용 가능",
  EXPIRED: "만료됨",
  REVOKED: "폐기됨",
};

export const LINK_VALIDITY_TONE: Record<LinkValidity, BadgeTone> = {
  ACTIVE: "green",
  EXPIRED: "gray",
  REVOKED: "red",
};

/** 링크 원문은 서버에 해시로만 남아 다시 볼 수 없으므로 발급 시각 정보만으로 상태를 판단한다. */
export function linkValidity(
  link: { expiresAt: string; revokedAt?: string | null },
  now: number,
): LinkValidity {
  if (link.revokedAt) return "REVOKED";
  return Date.parse(link.expiresAt) > now ? "ACTIVE" : "EXPIRED";
}

export const LINK_STATE_LABEL = {
  LINKED: "연결됨",
  PENDING_CONFIRM: "연결 제안",
} as const;

export const BULK_FAILURE_LABEL: Record<string, string> = {
  NOT_LINKED: "연결된 출입승인이 아닙니다.",
  NOT_PRIMARY: "대표 승인자 출입승인이 아닙니다.",
  APPROVAL_INACTIVE: "유효하지 않은 출입승인입니다.",
  OFFICE_RESTRICTED: "사무소 상태 때문에 적용할 수 없습니다.",
  INVALID_CONDITION: "조건 값이 올바르지 않습니다.",
};

export const RESCHEDULE_TRIGGER_TEXT: Record<string, string> = {
  SCHEDULE_CHANGED: "일정이 바뀌었습니다.",
  ACCESS_REVOKED: "출입승인이 철회되었습니다.",
  OCCUPANT_CHANGED: "점유자 정보가 바뀌었습니다.",
  ASSIGNEE_HANDOVER: "담당이 바뀌어 일정을 다시 조율해야 합니다.",
};
