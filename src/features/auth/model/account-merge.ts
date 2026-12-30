import type { MergeAccount } from "@/lib/api/contracts/errors";
import { ApiError } from "@/shared/api/client";
import { formatSeoulDate } from "@/shared/lib/format";

export const ACCOUNT_MERGE_COPY = {
  title: "쓰지 않은 계정을 닫고 합치기",
  message:
    "이 로그인 방식으로 만든 다른 계정이 있습니다. 사무소 참여나 신청에 쓴 적이 없는 계정입니다. 그 계정을 닫고 지금 계정에 이 로그인 방식을 연결할까요? 닫은 계정은 되돌릴 수 없습니다.",
  confirm: "계정을 닫고 합치기",
  cancel: "합치지 않기",
  askAgain: "합칠 계정을 다시 확인해야 합니다. 아래 계정이 맞는지 보고 다시 선택해 주세요.",
  stepUpNeeded: "본인 확인을 마쳐야 합칠 수 있습니다. 아직 합치지 않았습니다.",
  memberUnknown: "로그인 상태를 확인하지 못해 아직 합치지 않았습니다. 잠시 뒤에 다시 눌러 주세요.",
  memberChanged:
    "로그인한 계정이 바뀌어 연결을 멈췄습니다. 지금 계정을 확인한 뒤 처음부터 다시 해 주세요.",
};

export const KAKAO_LINK_COPY = {
  failed: "카카오 연결에 실패했습니다. 다시 시도해 주세요.",
  consentNeeded:
    "이미 다른 계정에 연결된 카카오 계정이라 아직 연결하지 않았습니다. 합치려면 카카오 연결을 처음부터 다시 해 주세요.",
  unmergeable:
    "이미 다른 계정에 연결된 카카오 계정이라 지금 계정과 합칠 수 없습니다. 그 카카오 계정으로 로그인해 사용해 주세요.",
  ownLinked:
    "이 계정에는 이미 카카오 로그인이 연결되어 있습니다. 다른 카카오로 바꾸려면 로그인 방식에서 지금 카카오를 먼저 해제해 주세요. 카카오가 유일한 로그인 방식이면 이메일을 먼저 연결해야 합니다.",
  expired: "합치기를 확인할 수 있는 10분이 지났습니다. 카카오 연결을 처음부터 다시 해 주세요.",
  restart: "카카오가 연결되지 않았습니다. 카카오 연결을 처음부터 다시 해 주세요.",
  unknown:
    "카카오 연결 결과를 확인하지 못했습니다. 잠시 뒤 로그인 방식에서 연결됐는지 먼저 확인하고, 연결되지 않았으면 처음부터 다시 해 주세요.",
};

/** 합칠 수 없는 409의 안내. 서버는 본인 계정 쪽 사유만 알려 주고, 상대 계정의 상태는 구분해 주지 않는다. */
export function describeKakaoTaken(error: unknown): string {
  return error instanceof ApiError && error.reason === "OWN_KAKAO_LINKED"
    ? KAKAO_LINK_COPY.ownLinked
    : KAKAO_LINK_COPY.unmergeable;
}

export const EMAIL_LINK_COPY = {
  failed: "연결하지 못했습니다. 잠시 뒤에 다시 시도해 주세요.",
  unmergeable:
    "이미 가입된 이메일이라 지금 계정과 합칠 수 없습니다. 그 이메일로 로그인해 사용해 주세요.",
  expired: "인증 시간이 지났습니다. 설정에서 새 링크를 받아 주세요.",
  unknown:
    "이메일 연결 결과를 확인하지 못했습니다. 다시 누르기 전에 로그인 방식에서 연결됐는지 먼저 확인해 주세요.",
};

/** 일회용 합치기 토큰은 이 화면의 메모리에만 둔다. 주소, 브라우저 저장소, 조회 캐시, 기록에 남기지 않는다. */
export type KakaoMergeOffer = {
  ticket: string;
  expiresAt: number;
  account: MergeAccount;
  /** 동의를 물어본 회원. 다른 회원으로 바뀌면 동의를 버린다. */
  userId: number;
};

/**
 * 서버가 합칠 수 있다고 알려 준 409에서만 닫을 계정을 돌려준다.
 * 어느 계정이 닫히는지 알려 주지 않은 응답이면 동의를 물을 수 없으므로 null이다.
 */
export function readMergeAccount(error: unknown): MergeAccount | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const isConsentRequired = (error.fieldErrors ?? []).some(
    (item) => item.field === "mergeUnusedAccount" && item.code === "REQUIRED",
  );
  return isConsentRequired ? (error.details.mergeAccount ?? null) : null;
}

/** 일회용 토큰이 없는 서버는 동의한 계정과 닫히는 계정이 다를 수 있어 합치기를 제안하지 않는다. */
export function readKakaoMergeOffer(error: unknown): Omit<KakaoMergeOffer, "userId"> | null {
  const account = readMergeAccount(error);
  if (account === null || !(error instanceof ApiError)) return null;
  const { mergeTicket, mergeTicketExpiresAt } = error.details;
  if (!mergeTicket || !mergeTicketExpiresAt) return null;
  return { ticket: mergeTicket, expiresAt: Date.parse(mergeTicketExpiresAt), account };
}

export function describeMergeAccount({ maskedName, joinedOn }: MergeAccount): string {
  const joined = `${formatSeoulDate(joinedOn)} 가입`;
  return maskedName ? `${maskedName}, ${joined}` : joined;
}

/** 이전 화면이 이 탭에 남긴 합치기 동의를 지운다. 더는 읽지 않는다. */
export function clearStoredKakaoMergeConsent(): void {
  try {
    window.sessionStorage.removeItem("sairo-kakao-merge-consent");
  } catch {
    // 저장소가 막힌 환경에는 남은 값도 없다.
  }
}
