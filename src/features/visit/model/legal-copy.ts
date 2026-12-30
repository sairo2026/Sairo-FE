import { instrumentalParticle, subjectParticle, topicParticle } from "@/shared/lib/korean";

export type LinkNoticeContext = {
  officeName: string | null;
  officeContactPhone: string | null;
  operatorName: string | null;
  privacyContact: string | null;
  retentionDays: number | null;
  /** 링크 응답의 고지 버전. 1.1 이상이면 개정된 고지 문구(보관·문의 줄)를 보여 준다. 없으면 1.0 문구다. */
  noticeVersion?: string | null;
};

/** 고지 1.1부터 보관 줄과 승인자 문의 줄이 바뀌었다. 숫자 버전이 아니면(시험·구 값) 1.0 문구로 본다. */
export function usesNotice11(version: string | null | undefined): boolean {
  const match = /^(\d+)\.(\d+)$/.exec(version ?? "");
  if (!match) return false;
  const major = Number(match[1]);
  return major > 1 || (major === 1 && Number(match[2]) >= 1);
}

const FALLBACK_OFFICE = "방문을 조율하는 사무소";

function officeOf(context: LinkNoticeContext): string {
  return context.officeName ?? FALLBACK_OFFICE;
}

function managedBy(context: LinkNoticeContext): string {
  return context.operatorName
    ? `이 정보는 ${subjectParticle(officeOf(context))} 관리하며 ${subjectParticle(context.operatorName)} 사무소의 위탁을 받아 보관합니다.`
    : `이 정보는 ${subjectParticle(officeOf(context))} 관리하며 사이로가 사무소의 위탁을 받아 보관합니다.`;
}

function inquiry(context: LinkNoticeContext): string[] {
  return context.officeContactPhone ? [`문의: ${context.officeContactPhone}`] : [];
}

const APPROVER_INQUIRY_11 = "문의: 링크를 보내 준 사무소에 문의해 주세요.";

function approverRetentionLine(days: number | null, notice11: boolean): string {
  if (notice11) {
    return days === null
      ? "보관: 출입승인 기간이 끝난 뒤 정해진 기간이 지나면 삭제하거나 개인을 알아볼 수 없게 처리합니다."
      : `보관: 출입승인 기간이 끝난 뒤 ${days}일이 지나면 삭제하거나 개인을 알아볼 수 없게 처리합니다.`;
  }
  return days === null
    ? "보관: 출입승인 기간이 끝난 뒤 정해진 기간 동안 보관하고 삭제합니다."
    : `보관: 출입승인 기간이 끝난 뒤 ${days}일 동안 보관하고 삭제합니다.`;
}

export function approverNoticeLines(context: LinkNoticeContext): string[] {
  const days = context.retentionDays;
  return [
    `${subjectParticle(officeOf(context))} 방문 일정을 조율하기 위해 아래 조건을 받습니다.`,
    "받는 항목: 방문 가능한 시간과 방문 조건",
    "이용 목적: 방문 신청을 받을지 판단하고 방문 일정을 확정하는 일",
    approverRetentionLine(days, usesNotice11(context.noticeVersion)),
    `관리 주체: ${managedBy(context)}`,
    "입력하지 않으면 방문 조율에 참여할 수 없습니다.",
    APPROVER_CONSENT_SEPARATION_NOTICE,
    ...(usesNotice11(context.noticeVersion) ? [APPROVER_INQUIRY_11] : inquiry(context)),
  ];
}

/** 방문 승인·거절과 개인정보 안내 확인은 서로 다른 일이라는 점을 승인자에게 밝힌다. */
export const APPROVER_CONSENT_SEPARATION_NOTICE =
  "방문을 승인하거나 거절하는 일은 개인정보 처리에 대한 동의와 별개입니다. 이 안내를 확인하셨다고 방문을 승인한 것으로 처리하지 않습니다.";

export function approverPreRegisteredNotice(context: LinkNoticeContext): string {
  const days = context.retentionDays === null ? "정해진 기간" : `${context.retentionDays}일`;
  return `${topicParticle(officeOf(context))} 이 매물의 출입 승인을 위해 승인자 이름과 연락처를 미리 등록했을 수 있습니다. 등록한 정보는 사무소가 관리하며 방문 조율 외 목적으로 사용하지 않습니다. 같은 정보는 출입승인이 끝난 뒤 ${days}이 지나면 삭제하거나 개인을 알아볼 수 없게 처리합니다.`;
}

export const APPROVER_VISIBLE_INFO_NOTICE =
  "승인자는 자신의 매물만 볼 수 있습니다. 신청한 중개사의 소속과 이름, 희망 시간, 예상 소요 시간, 인원, 요청사항, 이력이 보이며 고객의 이름과 연락처는 보이지 않습니다.";

function customerRetentionLine(days: number | null, notice11: boolean): string {
  const span = days === null ? "정해진 기간" : `${days}일`;
  return notice11
    ? `보관: 이 링크의 사용 기한이 끝나거나 링크가 폐기된 날부터 ${span}이 지나면 삭제합니다.`
    : `보관: 조율이 끝난 뒤 ${span}이 지나면 삭제합니다.`;
}

export function customerNoticeLines(context: LinkNoticeContext): string[] {
  const days = context.retentionDays;
  return [
    `방문 가능한 시간을 제출하면 ${subjectParticle(officeOf(context))} 일정 조율을 위해 제출한 시간을 받습니다.`,
    "받는 항목: 방문 가능한 시간",
    "이용 목적: 방문 일정 조율과 확정 안내",
    customerRetentionLine(days, usesNotice11(context.noticeVersion)),
    `관리 주체: ${managedBy(context)}`,
    "시간을 입력하지 않으면 방문 조율에 참여할 수 없습니다.",
    ...inquiry(context),
  ];
}

export const LINK_COMMON_COPY = {
  aboveSubmit: "제출하면 위 안내를 확인한 것으로 처리됩니다.",
  noticeChanged: "개인정보 안내가 바뀌었습니다. 내용을 확인한 뒤 다시 제출해 주세요.",
  sharing: "이 링크는 받으신 분만 사용해 주세요. 다른 사람에게 전달하지 말아 주세요.",
  approvalWithdrawal:
    "승인 철회는 개인정보 삭제 요청과 별개이며 이 링크를 발급한 사무소에 문의해 주세요.",
  customerCancelConfirm:
    '제출하신 시간을 취소합니다. 취소해도 이전에 입력한 기록은 보관 기간 동안 남습니다. 기록 삭제는 "내 정보 요청하기"에서 요청해 주세요.',
  expired:
    "이 링크는 사용할 수 없습니다. 만료되었거나 새 링크로 바뀌었을 수 있습니다. 새 링크가 필요하면",
  expiredRetention:
    "이 링크는 사용할 수 없습니다. 입력하신 내용은 보관 기간이 지나면 삭제 대상으로 등록되며, 담당자가 확인해 삭제합니다.",
  rightsRequestLabel: "내 정보 요청하기",
} as const;

export function linkRightsFooter(context: LinkNoticeContext): string {
  const parts = [
    ...(context.officeName ? [context.officeName] : []),
    ...(context.officeContactPhone ? [context.officeContactPhone] : []),
  ];
  const contact = parts.join(" ");
  const privacy = context.privacyContact ? ` 또는 ${context.privacyContact}` : "";
  return `입력하신 내용의 열람, 정정, 삭제, 처리정지를 요청할 수 있습니다. 링크가 만료되었다면 ${instrumentalParticle(
    `${contact || FALLBACK_OFFICE}${privacy}`,
  )} 요청해 주세요.`;
}

export function linkExpiredNotice(context: LinkNoticeContext): string {
  const contact = [context.officeName ?? FALLBACK_OFFICE, context.officeContactPhone]
    .filter((part): part is string => Boolean(part))
    .join(" ");
  return `${LINK_COMMON_COPY.expired} ${instrumentalParticle(contact)} 문의해 주세요.`;
}

export const APPROVER_ACCOUNT_NOTICE =
  "여러 매물을 한 화면에서 관리하려면 휴대폰 번호 인증으로 계정을 만들 수 있습니다. 선택 사항이며 만들지 않아도 링크로 모든 기능을 사용할 수 있습니다. 계정을 만들면 인증에 사용한 휴대폰 번호가 계정 확인과 로그인 인증에 사용되며 개인정보처리방침이 적용됩니다. 링크를 폐기해도 계정 접근은 유지되며 접근을 끊으려면 출입승인을 철회해 주세요.";

export const COAPPROVER_NOTICE =
  "이 링크는 읽기 전용입니다. 조건 입력과 신청 선택은 대표 승인자만 할 수 있습니다.";

export const ACCESS_LOG_NOTICE =
  "서비스 보안을 위해 링크 접속 일시와 접속 환경 정보는 원문이 아닌 변환값으로만 1년 동안 보관합니다.";

export const GUEST_RIGHTS_REQUEST_COPY = {
  title: "내 정보 요청하기",
  description: (context: Pick<LinkNoticeContext, "officeName" | "operatorName">) =>
    `링크로 입력하신 내용의 열람, 정정, 삭제, 처리정지를 요청할 수 있습니다. 요청은 ${subjectParticle(
      context.officeName ?? FALLBACK_OFFICE,
    )} 처리하며 ${subjectParticle(context.operatorName ?? "사이로")} 접수와 전달을 돕습니다.`,
  fields: [
    "요청 종류(열람, 정정, 삭제, 처리정지)",
    "요청자 구분(본인, 대리인)",
    "연락 방법과 연락처",
    "요청 내용(선택, 최대 1000자)",
  ],
  inputGuide:
    "결과를 받을 이메일 또는 전화번호를 입력해 주세요. 주민등록번호, 계좌번호, 카드번호는 입력하지 말아 주세요. 본인 확인을 위해 입력하신 연락처로 회신드릴 수 있습니다.",
  agentGuide: "대리인이 요청하시면 위임을 확인할 수 있는 서류를 따로 요청드립니다.",
  /** 접수 확인 코드를 발급하지 않는 경우의 접수 완료 문안(DOCS 확정). 접수 일시와 요청 종류는 문장 아래 항목으로 보여 준다. */
  received:
    "요청을 접수했습니다. 접수 일시와 요청 종류를 이 화면에서 확인해 주세요. 접수일부터 3일 안에 본인 확인을 거쳐 사무소에 전달하고, 결과는 입력하신 연락 수단으로 안내합니다.",
  receivedAtLabel: "접수 일시",
  requestTypeLabel: "요청 종류",
  resultTargetLabel: "결과 통보 목표 일자",
  receivedWithCode: (receivedAt: string, targetDate: string) =>
    `요청을 접수했습니다. ${receivedAt}에 접수되었고 ${targetDate}까지 결과를 알려 드립니다. 아래 접수 확인 코드로 처리 상태를 확인할 수 있습니다.`,
  errors: {
    contact: "연락처 형식이 올바르지 않습니다. 다시 확인해 주세요.",
    rateLimited: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
    sensitiveNumber:
      "요청 내용에 주민등록번호나 전체 계좌번호로 보이는 숫자가 있습니다. 지우고 다시 접수해 주세요.",
  },
} as const;

export const LINK_ISSUE_COPY = [
  "승인자 링크를 받은 분만 사용해야 하며 직접 전달해 주세요. 사이로는 링크를 문자나 알림톡으로 발송하지 않습니다.",
  "승인자에게 문의 연락처로 사무소가 등록한 대표 연락처가 링크 화면에 보입니다.",
  "승인자가 여러 매물을 관리하면 선택적 계정으로 한 화면에서 관리할 수 있다고 안내해 주세요.",
  "사무소는 승인자와 고객에게 이 링크로 받는 정보의 목적과 보관 기간을 알릴 책임이 있으며 링크 화면의 안내가 이를 돕습니다.",
] as const;

/** 비회원 고객 선택 동의 화면의 안내. 동의 문구 자체는 서버가 준 문구만 쓰고 여기에 쓰지 않는다. */
export const GUEST_CONSENT_COPY = {
  title: "선택 동의",
  optionalNotice:
    "아래 항목은 선택입니다. 동의하지 않거나 철회하셔도 방문 가능한 시간 입력과 제출, 이 링크의 나머지 기능은 그대로 사용할 수 있습니다.",
  stateLabel: {
    NOT_CONSENTED: "동의하지 않음",
    CONSENTED: "동의함",
    WITHDRAWN: "철회함",
    RECONSENT_REQUIRED: "안내가 바뀌어 다시 동의가 필요합니다",
  },
  /** 필수 동의가 함께 있을 때의 선택 동의 안내(DOCS 확정). 위 필수 동의가 있어야 이 링크를 쓸 수 있다는 점을 밝힌다. */
  optionalNoticeWithRequired:
    "아래 항목은 선택입니다. 동의하지 않아도 위 필수 동의만 하면 이 링크를 이용할 수 있습니다.",
  recordedAt: (at: string) => `마지막 기록 ${at}`,
  agree: "동의 저장",
  withdraw: "동의 철회",
  emailWithdrawn: "이메일 인증 동의를 철회했습니다. 이 기기에서 방문 요청 보기도 종료했습니다.",
  emailWithdrawnOnly: "이메일 인증 동의를 철회했습니다.",
  preferenceWithdrawn: "기본 방문 선호 동의를 철회했습니다. 저장해 둔 기본 선호는 삭제되었습니다.",
  alreadyWithdrawn: "이미 철회된 상태입니다.",
  preferenceOnlyNotice:
    "동의는 이메일 인증 뒤 기본 방문 선호를 저장할 때 기록되고, 철회는 여기서 할 수 있습니다.",
  errors: {
    noticeChanged:
      "안내가 바뀌어 최신 내용을 다시 불러왔습니다. 내용을 확인한 뒤 다시 동의해 주세요.",
    notOpen: "지금은 선택 동의를 받지 않습니다.",
    copyUnavailable:
      "동의 안내를 모두 확인하지 못해 지금은 동의할 수 없습니다. 화면을 새로 고쳐 주세요.",
    linkUnusable:
      "링크가 만료되었거나 사용할 수 없어 동의를 기록하지 못했습니다. 사무소에 문의해 주세요.",
    rateLimited: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
    generic: "처리하지 못했습니다. 잠시 후 다시 시도해 주세요.",
  },
} as const;

/** 이메일 인증번호를 받으려면 선택 동의가 필요할 때의 안내. */
export const GUEST_EMAIL_GATE_COPY = {
  needConsent:
    "이메일 인증을 사용하려면 선택 동의 항목에서 이메일 인증에 동의해야 합니다. 동의하지 않아도 방문 가능 시간은 제출할 수 있습니다.",
  goToConsent: "선택 동의 항목으로 이동",
  continueWithout: "이메일 인증 없이 계속하기",
  continued: (phone: string | null) =>
    phone
      ? `이메일 인증 없이 계속합니다. 방문 가능 시간은 이 화면에서 그대로 제출할 수 있고, 이전 방문 요청 확인은 사무소(${phone})에 직접 문의해 주세요.`
      : "이메일 인증 없이 계속합니다. 방문 가능 시간은 이 화면에서 그대로 제출할 수 있고, 이전 방문 요청 확인은 사무소에 직접 문의해 주세요.",
  consentRequiredError:
    "이메일 인증에 대한 선택 동의가 확인되지 않았습니다. 동의 상태를 다시 불러왔으니 확인해 주세요.",
  noticeChangedError:
    "개인정보 안내가 바뀌어 동의 상태를 다시 불러왔습니다. 내용을 확인한 뒤 다시 동의해 주세요.",
  deliveryUnavailable: "이메일을 보내지 못했습니다. 잠시 후 다시 시도해 주세요.",
} as const;

/** 접수 확인 코드와 처리 상태 조회 화면의 안내. */
export const GUEST_RECEIPT_COPY = {
  codeLabel: "접수 확인 코드",
  codeNotice:
    "이 코드는 지금 이 화면에서만 보여 드립니다. 닫으면 다시 볼 수 없으니 복사해 두세요. 코드를 아는 사람은 처리 상태를 볼 수 있으니 다른 사람에게 보여 주지 말아 주세요.",
  copy: "코드 복사",
  copied: "복사했습니다.",
  copyFailed: "복사하지 못했습니다. 코드를 직접 선택해 복사해 주세요.",
  checkStatus: "이 코드로 처리 상태 확인",
  lookupTitle: "접수 처리 상태 확인",
  lookupGuide: "접수할 때 받은 확인 코드를 입력하면 처리 상태를 볼 수 있습니다.",
  lookupLabel: "접수 확인 코드",
  lookupSubmit: "상태 확인",
  lookupOpen: "접수 처리 상태 확인",
  lookupBack: "돌아가기",
  delayNotice: "처리가 지연되고 있습니다. 현재 상태와 처리 기한을 확인해 주세요.",
  deadlineNotice: "처리 기한이 도래했습니다. 현재 처리 상태를 확인해 주세요.",
  errors: {
    empty: "접수 확인 코드를 입력해 주세요.",
    notOpen:
      "지금은 접수 처리 상태를 조회할 수 없습니다. 사무소나 개인정보 문의처에 문의해 주세요.",
    notFound: "확인 코드가 올바르지 않거나 사용 기한이 지났습니다. 코드를 다시 확인해 주세요.",
    rateLimited: "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.",
    generic: "처리 상태를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.",
  },
  requestTypeLabel: {
    ACCESS: "열람",
    CORRECTION: "정정",
    DELETION: "삭제",
    SUSPENSION: "처리정지",
    CONSENT_WITHDRAWAL: "동의 철회",
  } as Record<string, string>,
  statusLabel: {
    RECEIVED: "접수됨",
    CONVERTED: "처리 중",
    CLOSED: "종결",
  },
  verificationLabel: {
    PENDING: "본인 확인 전",
    VERIFIED: "본인 확인 완료",
    FAILED: "본인 확인 실패",
  },
  verificationPendingNote: "본인 확인 전에는 열람·삭제를 처리하지 않습니다.",
} as const;

/** 링크가 만료·폐기됐을 때 별도 폼 없이 안내하는 개인정보 문의 방법. */
export function expiredLinkPrivacyGuide(privacyContact: string | null): string | null {
  if (!privacyContact) return null;
  return `개인정보 요청은 개인정보 담당 연락처(${privacyContact})로 문의해 주세요. 사무소 이름과 방문 조율을 한 날짜를 알려 주세요.`;
}

/** 서버가 만료 링크 접수를 허용(동의 철회 접수가 열림)할 때만 덧붙이는 안내. */
export const EXPIRED_LINK_WITHDRAWAL_GUIDE =
  "선택 동의 철회도 아래 내 정보 요청하기에서 접수할 수 있습니다.";

export const CONSENT_WITHDRAWAL_UNAVAILABLE =
  "동의 철회 요청은 지금 접수하지 않습니다. 링크 화면의 선택 동의에서 직접 철회하거나 사무소에 문의해 주세요.";

/**
 * 필수 동의 박스의 화면 문구. 동의 문구 본문은 서버가 준 원문(FE 게시 원문과 대조)만 쓰고 여기에 쓰지 않는다.
 * 아래 문장은 DOCS 내부 확정안이다(대표의 법률 문구 승인 전, 외부 법률 검토 전).
 */
export const REQUIRED_CONSENT_COPY = {
  title: "개인정보 수집·이용 동의",
  viewFull: "동의 내용 전문 보기",
  needCheck: "동의에 체크해야 저장·제출할 수 있습니다.",
  blockedMismatch:
    "동의 문구를 확인하지 못해 지금은 저장·제출할 수 없습니다. 화면을 새로 고친 뒤에도 같으면 사무소에 문의해 주세요.",
  blockedUnresolved:
    "동의 문구를 완성하지 못해 지금은 저장·제출할 수 없습니다. 사무소에 문의해 주세요.",
  retry: "다시 시도",
  loadFailed: "최신 동의 문구를 확인하지 못해 지금은 저장·제출할 수 없습니다. 다시 시도해 주세요.",
  demandedMissing:
    "동의 문구를 받지 못해 지금은 저장·제출할 수 없습니다. 입력한 내용은 그대로이니 다시 시도해 주세요.",
  /**
   * 필수 동의에는 철회 절차가 없다. 입력한 정보의 열람·정정·삭제는 "내 정보 요청하기"에서 접수한다(대표 승인 SD-128).
   * 접수 단추가 있는 화면은 이 문장 뒤에 단추를 붙이고, 없는 화면(일괄 저장·모달 안 박스)은 아래 변형 문장 하나만 쓴다.
   */
  rightsGuide: "입력하신 정보의 열람·정정·삭제는 이 화면의 「내 정보 요청하기」에서 접수해 주세요.",
  /** 접수 단추 없이 사무소 전화 링크만 있는 화면(고객 포털·토큰 없는 고객 링크). 전화 링크가 보일 때만 쓴다. */
  rightsGuidePhone: "입력하신 정보의 열람·정정·삭제는 사무소에 전화로 요청해 주세요.",
  rightsGuideElsewhere:
    "입력하신 정보의 열람·정정·삭제는 승인자 링크 화면 아래의 「내 정보 요청하기」에서 접수해 주세요.",
  consentRequired: "동의 상태를 다시 확인했습니다. 동의에 체크한 뒤 다시 저장·제출해 주세요.",
  consentChanged:
    "동의 문구가 바뀌어 최신 내용을 다시 불러왔습니다. 입력한 내용은 그대로이니 새 문구를 확인하고 다시 동의해 주세요.",
} as const;
