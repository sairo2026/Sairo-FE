import type { SubprocessingPurpose, SubprocessingStatus } from "../api/subprocessing-consent.api";

/** 서버가 내려 주는 목적 코드 구분값. 문구는 서버 label만 쓰고 코드는 요청에만 쓴다. */
export const REQUIREMENT = { required: "REQUIRED", optional: "OPTIONAL" } as const;

/** 필수·선택 표시. 서버가 모르는 값을 주면 선택으로 짐작하지 않는다. */
export function requirementLabel(requirement: string): string {
  if (requirement === REQUIREMENT.required) return "필수";
  if (requirement === REQUIREMENT.optional) return "선택";
  return "확인 필요";
}

export function requiredPurposes(status: SubprocessingStatus): SubprocessingPurpose[] {
  return status.purposes.filter((purpose) => purpose.requirement === REQUIREMENT.required);
}

export function optionalPurposes(status: SubprocessingStatus): SubprocessingPurpose[] {
  return status.purposes.filter((purpose) => purpose.requirement === REQUIREMENT.optional);
}

/** 필수 항목이 모두 지금 효력이 있는지. 필수 항목이 없으면 효력이 있다고 보지 않는다. */
export function isRequiredEffective(status: SubprocessingStatus): boolean {
  const required = requiredPurposes(status);
  return required.length > 0 && required.every((purpose) => purpose.effective);
}

/** 동의 화면과 진입 배너를 보여 줄 수 있는지. 서버가 꺼 두었으면 어디에도 보이지 않는다. */
export function isFeatureVisible(
  status: SubprocessingStatus | undefined,
): status is SubprocessingStatus {
  return status !== undefined && status.enabled;
}

/**
 * 동의를 받을 수 없는 상태 가운데 사용자에게 알려야 하는 것. open·restricted 값으로만 가르고 날짜는 쓰지 않는다.
 * FEATURE_OFF는 기능이 꺼져 있고 서버가 제한 중이라고 알린 경우, AWAITING_EFFECTIVE는 기능은 켜졌으나 아직 열리지 않아 제한 중인 경우다.
 * 서버가 제한 중이라고 알리지 않으면 null이다(기능이 꺼진 사무소에는 아무 화면도 보이지 않는다).
 */
export type NotOpenState = "FEATURE_OFF" | "AWAITING_EFFECTIVE";

export function notOpenState(status: SubprocessingStatus | undefined): NotOpenState | null {
  if (status === undefined || !status.restricted) return null;
  if (!status.enabled) return "FEATURE_OFF";
  return status.open ? null : "AWAITING_EFFECTIVE";
}

export type ConsentSelection = Readonly<Record<string, boolean>>;

/** 선택 항목을 체크할 수 있는지. 필수가 이미 효력 있거나 이번에 같이 체크했을 때만 가능하다. */
export function canSelectOptional(status: SubprocessingStatus, selection: ConsentSelection) {
  const required = requiredPurposes(status);
  if (required.length === 0) return false;
  return required.every((purpose) => purpose.effective || selection[purpose.purposeCode] === true);
}

/**
 * 체크 한 항목을 바꾼다. 필수 체크를 풀어 선택 항목을 고를 수 없게 되면 선택 체크도 함께 지워
 * 필수를 다시 체크했을 때 이전 선택이 되살아나지 않게 한다.
 */
export function applySelection(
  status: SubprocessingStatus,
  previous: ConsentSelection,
  code: string,
  checked: boolean,
): ConsentSelection {
  const next: Record<string, boolean> = { ...previous, [code]: checked };
  if (!canSelectOptional(status, next)) {
    for (const purpose of optionalPurposes(status)) delete next[purpose.purposeCode];
  }
  return next;
}

/**
 * 체크한 항목 가운데 보낼 수 있는 것만 고른다.
 * 효력 있는 항목은 다시 보내지 않고, 선택 항목은 필수가 효력 있거나 같은 요청에 필수가 있을 때만 보낸다.
 */
export function purposeCodesToSend(
  status: SubprocessingStatus,
  selection: ConsentSelection,
): string[] {
  const isPicked = (purpose: SubprocessingPurpose) =>
    !purpose.effective && selection[purpose.purposeCode] === true;
  const required = requiredPurposes(status).filter(isPicked);
  const optional = canSelectOptional(status, selection)
    ? optionalPurposes(status).filter(isPicked)
    : [];
  return [...required, ...optional].map((purpose) => purpose.purposeCode);
}

/** 철회 버튼을 둘 수 있는 항목. 요구 버전이 바뀌어 다시 동의해야 하는 항목은 이미 효력이 없어 다시 동의만 받는다. */
export function isWithdrawable(purpose: SubprocessingPurpose): boolean {
  return purpose.state === "CONSENTED";
}

export const STATE_LABEL: Record<string, string> = {
  NOT_CONSENTED: "동의 전",
  CONSENTED: "동의함",
  WITHDRAWN: "철회함",
  RECONSENT_REQUIRED: "다시 동의 필요",
};

export function stateLabel(purpose: SubprocessingPurpose): string {
  return STATE_LABEL[purpose.state] ?? "확인 필요";
}

/** 필수 동의가 없어 진입 안내가 필요한지. */
export type ConsentNeed = "REQUIRED" | "OPTIONAL_GATE" | null;

export function consentNeed(status: SubprocessingStatus | undefined): ConsentNeed {
  if (!isFeatureVisible(status) || !status.canManage || !status.open) return null;
  if (!isRequiredEffective(status)) return "REQUIRED";
  const optionalMissing = optionalPurposes(status).some((purpose) => !purpose.effective);
  return status.customerEmailGateEnforced && optionalMissing ? "OPTIONAL_GATE" : null;
}

/** 필수 항목이 철회된 상태인지(철회 안내를 계속 보여 준다). */
export function isRequiredWithdrawn(status: SubprocessingStatus): boolean {
  return requiredPurposes(status).some((purpose) => purpose.state === "WITHDRAWN");
}
