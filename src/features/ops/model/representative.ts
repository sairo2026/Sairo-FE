import { ApiError } from "@/shared/api/client";
import { useOpsSession } from "./ops-session";
import { REPRESENTATIVE_ROLE, hasAnyRole } from "./roles";
import type { OpsRole } from "./roles";

/**
 * 대표 단독 결정 화면 힌트.
 *
 * 서버(BE)는 두 운영자 승인 절차에서 결정자가 제안자·작성자와 같아도, 결정자가 지금 활성 대표이고 5분 이내 재인증을 마쳤으면
 * 대표 단독 결정으로 허용한다. 대표 권한은 다른 업무 역할을 대신하지 않으므로 그 처리의 필수 역할(예: 승인은 결제담당)도 함께 있어야 한다.
 * 대표 여부는 서버가 결정 시점에 다시 확인한다. 화면은 버튼과 문구를 고르는 데만 쓰고, 거절 응답은 그대로 보여 준다.
 */

export function isRepresentative(roles: readonly string[]): boolean {
  return roles.includes(REPRESENTATIVE_ROLE);
}

/** 현재 운영자 정보(roles)에 대표 권한이 있는지 본다. 권한 판단이 아니라 화면 힌트다. */
export function useIsRepresentative(): boolean {
  return isRepresentative(useOpsSession().roles);
}

/** 대표이면서 그 처리의 필수 역할 중 하나를 함께 가졌는지 본다. 이때만 '대표 단독 확정'을 보인다. */
export function useCanRepresentativeDecide(required: readonly OpsRole[]): boolean {
  const { roles } = useOpsSession();
  return isRepresentative(roles) && hasAnyRole(roles, required);
}

/** 응답 기록이 대표 단독 승인인지 본다. 서버는 별도 표시를 주지 않으므로 제안자와 승인자가 같은 운영자인 승인 기록만 그렇게 본다. */
export function isRepresentativeSoleApproval(record: {
  approvedAt?: string | null;
  proposedByOperatorId?: number | null;
  approvedByOperatorId?: number | null;
}): boolean {
  return (
    record.approvedAt !== null &&
    record.approvedAt !== undefined &&
    record.proposedByOperatorId !== null &&
    record.proposedByOperatorId !== undefined &&
    record.proposedByOperatorId === record.approvedByOperatorId
  );
}

export const REPRESENTATIVE_SOLE_LABEL = "대표 단독 확정";

export const REPRESENTATIVE_SOLE_NOTICE =
  "대표 단독 확정은 다른 운영자의 승인 없이 대표가 직접 확정합니다. 서버가 처리 시점에 대표 권한과 5분 이내 재인증을 다시 확인하고, 감사 이력에 대표 단독 결정으로 남습니다.";

/** 대표로 보였지만 서버가 대표 단독 결정을 받지 않았을 때 쓰는 문구. 대표 권한이 회수됐거나 아직 반영되지 않은 경우다. */
export const REPRESENTATIVE_REFUSED_COPY =
  "서버가 대표 단독 확정을 받지 않았습니다. 대표 권한이 회수되었거나 아직 반영되지 않았을 수 있습니다. 다시 로그인해 권한을 확인하거나 다른 운영자의 승인을 받아 주세요.";

/** 대표에게 본인 승인 거절(403 SELF_APPROVAL_FORBIDDEN)이 오면 일반 문구 대신 대표 권한을 다시 확인하라고 알린다. */
export function representativeRefusal(error: unknown, representative: boolean): string | null {
  return representative && error instanceof ApiError && error.code === "SELF_APPROVAL_FORBIDDEN"
    ? REPRESENTATIVE_REFUSED_COPY
    : null;
}
