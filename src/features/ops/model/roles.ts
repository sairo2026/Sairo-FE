/** 역할 지정·초대에서 고를 수 있는 8개 업무 역할. 대표 권한은 여기 넣지 않고 따로 지정·회수한다. */
export const OPS_ROLES = [
  "SECURITY_ADMIN",
  "REVIEW",
  "SUPPORT",
  "BILLING",
  "MIGRATION",
  "PRIVACY",
  "OPS",
  "EXEC_VIEW",
] as const;

/**
 * 대표 권한. 서버가 운영자 정보(roles)에 함께 실어 보낸다. 다른 업무 역할을 대신하지 않으며,
 * 화면은 대표 단독 확정 버튼을 보일지 정하는 힌트로만 쓰고 실제 허용은 서버가 결정 시점에 다시 확인한다.
 */
export const REPRESENTATIVE_ROLE = "REPRESENTATIVE" as const;

export type OpsRole = (typeof OPS_ROLES)[number] | typeof REPRESENTATIVE_ROLE;

export const OPS_ROLE_LABELS: Record<OpsRole, string> = {
  SECURITY_ADMIN: "보안관리자",
  REVIEW: "심사담당",
  SUPPORT: "고객지원",
  BILLING: "결제담당",
  MIGRATION: "이전담당",
  PRIVACY: "개인정보담당",
  OPS: "운영담당",
  EXEC_VIEW: "경영조회",
  REPRESENTATIVE: "대표",
};

/** 경영조회를 제외한 7개 업무 역할. 회원·고객사 상세처럼 원문에 가까운 화면에 쓴다. */
export const OPS_WORK_ROLES: readonly OpsRole[] = OPS_ROLES.filter((role) => role !== "EXEC_VIEW");

function isOpsRole(value: string): value is OpsRole {
  return value === REPRESENTATIVE_ROLE || (OPS_ROLES as readonly string[]).includes(value);
}

export function toOpsRoles(values: readonly string[]): OpsRole[] {
  return values.filter(isOpsRole);
}

/** required가 비어 있으면 로그인한 운영자 누구나 쓸 수 있다. */
export function hasAnyRole(owned: readonly string[], required: readonly OpsRole[]): boolean {
  if (required.length === 0) return true;
  return required.some((role) => owned.includes(role));
}
