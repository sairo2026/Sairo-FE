import { ApiError } from "@/shared/api/api-error";

/** 볼 수 없는 기록과 겹칠 때. 누구의 어떤 기록인지는 서버도 화면도 알리지 않는다. */
export const OVERLAP_NOTICE =
  "다른 담당자의 기록과 겹칩니다. 새로 등록하기 전에 대표에게 확인해 주세요.";

/**
 * 업무 범위를 좁힌 사무소에서는 권한이 없는 수정도 없는 기록과 같은 404로 거절된다.
 * 어느 쪽인지 알 수 없으므로 두 경우를 함께 알린다.
 */
export function describeScopeDenied(error: unknown, isNarrowed: boolean): string | undefined {
  return isNarrowed && error instanceof ApiError && error.status === 404
    ? "수정 권한이 없거나 더 이상 볼 수 없는 기록이라 저장하지 않았습니다. 담당자나 대표에게 확인해 주세요."
    : undefined;
}
