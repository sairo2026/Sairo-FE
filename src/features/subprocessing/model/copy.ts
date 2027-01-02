import { ApiError } from "@/shared/api/client";

export const SUBPROCESSING_PATH = "/privacy/subprocessing";

/** 철회 화면에서 그대로 보여 주어야 하는 안내. 문장을 바꾸거나 덧붙이지 않는다. */
export const REQUIRED_WITHDRAWAL_NOTICE =
  "필수 재위탁은 서비스 제공에 필요하므로 철회하면 새 고객 정보를 처리할 수 없습니다. 자료 내보내기와 해지를 진행할 수 있습니다.";

export const SUBPROCESSING_COPY = {
  title: "재위탁 동의",
  description:
    "사무소 대표가 처리위탁 안내와 수탁사 목록을 확인하고 재위탁에 동의하거나 철회하는 화면입니다. 문서에 나오는 ‘위탁업무 목록 화면’이 이 화면입니다.",
  statusCard: "동의 상태",
  documentsCard: "처리위탁 안내와 수탁사 목록",
  noticeDocument: "처리위탁 안내",
  providerListDocument: "수탁사 목록",
  documentsEmpty: "지금 동의 기준이 되는 문서가 게시되지 않았습니다.",
  notOpen: "지금은 동의를 받을 수 없는 상태입니다. 동의 버튼은 받을 수 있게 되면 활성화됩니다.",
  ownerOnly: "대표가 동의해야 합니다",
  staffConsented: "대표가 필수 재위탁에 동의했습니다. 따로 하실 일은 없습니다.",
  documentsIncomplete:
    "동의에 필요한 문서 내용을 모두 확인하지 못해 지금은 동의할 수 없습니다. 다시 불러와도 같으면 고객지원에 문의해 주세요.",
  companyLoading: "문서에 들어갈 회사 정보를 불러오는 중입니다. 다 불러오면 동의할 수 있습니다.",
  companyFailed:
    "문서에 들어갈 회사 정보를 불러오지 못해 지금은 동의할 수 없습니다. 다시 불러와 주세요.",
  reload: "문서 다시 불러오기",
  checkingLatest: "최신 문서인지 확인하는 중입니다.",
  featureOffHeadline: "아직 열리지 않은 기능이라 고객정보 저장이 제한됩니다.",
  featureOffBody: "재위탁 동의는 아직 받지 않습니다. 열리면 대표가 이 화면에서 동의할 수 있습니다.",
  awaitingHeadline: "재위탁 동의는 시행 대기 중이라 고객정보 저장이 제한됩니다.",
  awaitingBody:
    "시행되면 대표가 이 화면에서 동의할 수 있습니다. 그때까지 동의 버튼은 보이지 않습니다.",
  consentCard: "동의하기",
  consentIntro:
    "위 문서를 확인한 뒤 동의할 항목을 직접 선택해 주세요. 아무 항목도 미리 선택되어 있지 않습니다.",
  consentSubmit: "선택한 항목에 동의",
  consentNothing: "동의할 항목을 선택해 주세요.",
  optionalNeedsRequired: "선택 항목은 필수 항목에 동의한 뒤에 선택할 수 있습니다.",
  consentDone: "동의를 기록했습니다.",
  consentUnchanged: "이미 같은 상태라 새로 기록하지 않았습니다.",
  withdrawDone: "철회를 기록했습니다.",
  withdrawUnchanged: "이미 철회된 상태입니다.",
  alreadyEffective: "동의함",
  withdraw: "철회",
  withdrawRequiredTitle: "필수 재위탁 동의를 철회하시겠습니까?",
  withdrawRequiredCascade: "선택 항목은 필수 동의가 있어야 쓸 수 있으므로 함께 철회됩니다.",
  withdrawRequiredConfirm: "필수 동의 철회",
  withdrawOptionalTitle: "선택 재위탁 동의를 철회하시겠습니까?",
  withdrawOptionalConfirm: "선택 동의 철회",
  withdrawOptionalEffect:
    "처리위탁 안내는 선택 동의를 철회하면 사무소 고객에게 인증번호 이메일을 보내지 않는다고 정하고 있습니다. 다른 기능은 그대로 쓸 수 있습니다.",
  exportLink: "자료 내보내기",
  cancelLink: "구독 해지",
  conflict: "동의 문서나 문구가 바뀌었습니다. 새로 불러온 내용을 확인한 뒤 다시 선택해 주세요.",
  notOpenError: "지금은 동의를 받지 않습니다.",
  forbidden: "대표만 동의하거나 철회할 수 있습니다.",
  invalid: "선택한 항목을 기록할 수 없습니다. 선택 내용을 확인해 주세요.",
  generic: "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.",
  historyCard: "동의·철회 이력",
  historyEmpty: "기록된 이력이 없습니다.",
  historyError: "이력을 불러오지 못했습니다.",
  emailGateNote:
    "고객 이메일 인증번호 발송은 필수·선택 동의가 모두 효력이 있어야 사용할 수 있습니다.",
  bannerRequiredTitle: "재위탁 동의가 필요합니다",
  bannerRequiredBody: "처리위탁 안내와 수탁사 목록을 확인하고 동의 여부를 정해 주세요.",
  bannerWithdrawnBody: "필수 재위탁 동의를 철회한 상태입니다. 동의 상태를 확인해 주세요.",
  bannerOptionalTitle: "선택 재위탁 동의가 없습니다",
  bannerOptionalBody: "선택 동의가 없으면 고객 이메일 인증번호를 보낼 수 없습니다.",
  requiredDialogTitle: "재위탁 동의가 필요합니다",
  requiredDialogBody:
    "필수 재위탁 동의가 없어 새 고객 정보를 저장하거나 수정하는 작업이 제한되었습니다.",
  beforeCustomer: "고객 정보를 적기 전에 동의 여부를 먼저 정해 주세요.",
  bannerAction: "동의 화면으로",
  leaveTitle: "적던 내용이 사라집니다",
  leaveBody: "이 화면에서 적던 내용은 아직 저장되지 않았습니다. 동의 화면으로 가면 사라집니다.",
  leaveMayLose:
    "이 화면에서 적던 내용 중 아직 저장되지 않은 것은 동의 화면으로 가면 사라집니다. 이미 저장된 것이 있을 수 있으니 같은 내용을 다시 등록하기 전에 목록을 확인해 주세요.",
  leaveStay: "계속 적기",
  statusUnknown: "재위탁 동의 상태를 확인하지 못했습니다. 동의했는지 아직 알 수 없습니다.",
  statusRecheck: "동의 상태 다시 확인",
  linkCardTitle: "재위탁 동의",
  linkCardDescription: "동의 상태를 확인하고 동의하거나 철회합니다.",
} as const;

/** 문구 승인 상태 표시. 후보와 내부 확정만 알고, 법률 검토를 마쳤다는 뜻으로 쓰지 않는다. */
export function describeCopyStatus(status: string): { label: string; note: string } {
  if (status === "CANDIDATE_UNAPPROVED") {
    return {
      label: "후보 문구(미확정)",
      note: "아래 체크 항목 문구는 아직 확정되지 않은 후보입니다.",
    };
  }
  if (status === "INTERNAL_CONFIRMED") {
    return {
      label: "내부 확정",
      note: "내부에서 확정한 문구이며 법률 검토 완료를 뜻하지 않습니다.",
    };
  }
  return {
    label: "문구 상태 확인 필요",
    note: "체크 항목 문구의 확정 상태를 확인하지 못했습니다.",
  };
}

export const EVENT_TYPE_LABEL: Record<string, string> = {
  CONSENT: "동의",
  WITHDRAWAL: "철회",
};

/** 동의·철회 요청 실패를 사용자 문구로 바꾼다. 상태와 코드로만 가른다. */
export function describeConsentError(error: unknown): {
  kind: "conflict" | "not-open" | "forbidden" | "invalid" | "generic";
  message: string;
} {
  if (error instanceof ApiError) {
    if (error.status === 409 && error.code === "VERSION_CONFLICT") {
      return { kind: "conflict", message: SUBPROCESSING_COPY.conflict };
    }
    if (error.status === 403 && error.code === "FEATURE_NOT_OPEN") {
      return { kind: "not-open", message: SUBPROCESSING_COPY.notOpenError };
    }
    if (error.status === 403) return { kind: "forbidden", message: SUBPROCESSING_COPY.forbidden };
    if (error.status === 400) return { kind: "invalid", message: SUBPROCESSING_COPY.invalid };
  }
  return { kind: "generic", message: SUBPROCESSING_COPY.generic };
}
