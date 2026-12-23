import {
  describeAuthError,
  fieldErrorMap,
  isApiCode,
  isApiStatus,
} from "@/shared/lib/api-messages";

export { fieldErrorMap, isApiCode, isApiStatus };
import { ApiError } from "@/shared/api/client";

const MESSAGE_BY_CODE: Record<string, string> = {
  PENDING_REGISTRATION_EXISTS:
    "이미 진행 중인 사무소 신청이나 참여 요청이 있습니다. 진행 중인 내용을 먼저 확인해 주세요.",
  OFFICE_ALREADY_EXISTS:
    "같은 등록관청과 개설등록번호로 등록된 사무소가 이미 있습니다. 기존 사무소에 참여를 신청해 주세요.",
  PENDING_MEMBERSHIP_EXISTS: "이미 소속되어 있거나 진행 중인 참여 요청·초대가 있습니다.",
  INVALID_TRANSITION:
    "이미 처리되었거나 지금은 처리할 수 없는 상태입니다. 화면을 새로 고쳐 확인해 주세요.",
  LAST_OWNER:
    "사무소의 유일한 대표에게는 이 작업을 할 수 없습니다. 대표 이전을 먼저 진행해 주세요.",
  DEPUTY_QUOTA_EXCEEDED:
    "자격번호가 없는 직원(중개보조원)은 개업·소속공인중개사 수의 5배까지 합류할 수 있어, 지금은 더 승인할 수 없습니다.",
  TRANSFER_IN_PROGRESS: "이미 진행 중인 대표 이전이 있습니다.",
  TRANSFER_PRECONDITION_FAILED: "대표 이전 조건을 더 이상 충족하지 않습니다.",
  VERSION_CONFLICT: "다른 사용자가 먼저 수정했습니다. 최신 내용을 불러온 뒤 다시 시도해 주세요.",
  STEP_UP_REQUIRED: "본인 확인이 필요합니다. 다시 시도해 주세요.",
  FORBIDDEN: "이 작업을 할 권한이 없습니다.",
  RESOURCE_NOT_FOUND: "대상을 찾을 수 없습니다.",
  DEPUTY_VISIT_LOCKED:
    "자격번호가 없는 직원(중개보조원) 인원이 한도를 넘어 방문 업무가 잠겨 있습니다.",
};

/** 초대 대상 이메일이 가입자가 아닐 때 다음 행동을 알려 주는 문구다. */
export const INVITE_TARGET_NOT_FOUND_COPY =
  "이 이메일로 가입한 사용자를 찾을 수 없습니다. 초대받을 분이 먼저 사이로에 가입한 뒤, 가입한 이메일 주소로 다시 초대해 주세요.";

export function describeOfficeError(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status !== 429 && error.status < 500) {
    const known = MESSAGE_BY_CODE[error.code];
    if (known) return known;
  }
  return describeAuthError(error, fallback);
}

const CHANGE_REQUEST_ERROR_BY_CODE: Record<string, string> = {
  PENDING_REGISTRATION_EXISTS:
    "심사 중인 변경 신청이 있습니다. 심사 결과가 나온 뒤 다시 신청해 주세요.",
};

/** 사무소 정보 변경 신청의 오류 문구. 같은 코드라도 사무소 등록 신청과 안내가 다르다. */
export function describeChangeRequestError(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status < 500) {
    const known = CHANGE_REQUEST_ERROR_BY_CODE[error.code];
    if (known) return known;
  }
  return describeOfficeError(error, fallback);
}

const ROLE_CHANGE_ERROR_BY_CODE: Record<string, string> = {
  DEPUTY_QUOTA_EXCEEDED:
    "자격번호가 없는 직원(중개보조원)으로 바꾸면 그 인원이 허용 한도를 넘습니다. 자격번호가 없는 직원은 개업·소속공인중개사 수의 5배까지만 둘 수 있으니 인원 구성을 확인해 주세요.",
};

/** 구성원 역할 변경의 오류 문구. 승인 때와 달리 변경 때의 한도 초과를 알린다. */
export function describeRoleChangeError(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.status < 500) {
    const known = ROLE_CHANGE_ERROR_BY_CODE[error.code];
    if (known) return known;
  }
  return describeOfficeError(error, fallback);
}

const ROLE_PROMOTION_FIELD_COPY: Record<string, Record<string, string>> = {
  qualificationNumber: {
    REQUIRED: "자격증 번호를 입력해 주세요.",
    TOO_LONG: "자격증 번호는 30자 이하로 입력해 주세요.",
    INVALID_VALUE:
      "자격증 번호 형식이 올바르지 않습니다. 한글·영문·숫자로 시작하고 -, ., /, 공백을 쓸 수 있습니다. 최대 30자",
  },
  ownerConfirmed: {
    REQUIRED: "대표가 자격증을 확인했는지 체크해 주세요.",
  },
};

/** 승격 요청의 필드 오류를 입력 칸별 문구로 바꾼다. 서버 message는 쓰지 않는다. */
export function roleChangeFieldErrors(error: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (!(error instanceof ApiError) || error.status !== 400) return result;
  for (const item of error.fieldErrors ?? []) {
    const copy = ROLE_PROMOTION_FIELD_COPY[item.field ?? ""]?.[item.code ?? ""];
    if (item.field && copy && !(item.field in result)) result[item.field] = copy;
  }
  return result;
}

const CHANGE_REQUEST_FIELD_PREFIX = "requestedValues.";

/** 변경 신청의 필드 오류는 `requestedValues.항목`으로 오므로 입력 칸 이름으로 바꾼다. */
export function changeRequestFieldErrors(error: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [field, copy] of Object.entries(fieldErrorMap(error))) {
    const key = field.startsWith(CHANGE_REQUEST_FIELD_PREFIX)
      ? field.slice(CHANGE_REQUEST_FIELD_PREFIX.length)
      : field;
    result[key] = copy;
  }
  return result;
}

export function describeRemaining(expiresAt: string | null | undefined, now: Date): string | null {
  if (!expiresAt) return null;
  const diff = new Date(expiresAt).getTime() - now.getTime();
  if (Number.isNaN(diff)) return null;
  if (diff <= 0) return "기한이 지났습니다";
  const hours = Math.floor(diff / 3_600_000);
  const days = Math.floor(hours / 24);
  if (days >= 1) return `${days}일 ${hours % 24}시간 남음`;
  const minutes = Math.floor((diff % 3_600_000) / 60_000);
  return hours >= 1 ? `${hours}시간 ${minutes}분 남음` : `${Math.max(minutes, 1)}분 남음`;
}
