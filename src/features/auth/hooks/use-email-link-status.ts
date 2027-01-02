import { useQuery } from "@tanstack/react-query";
import { ApiError } from "@/shared/api/client";
import { describeAuthError } from "@/shared/lib/api-messages";
import { fetchEmailLinkStatus } from "../api/account.api";

const POLL_MS = 5_000;
const POLL_AFTER_FAILURE_MS = 30_000;

/** 메일을 보낸 화면에 띄우는 안내. 기다리는 중(PENDING)이거나 모르는 값이면 지금 안내를 그대로 둔다. */
const WAITING_TAB_COPY: Record<string, string> = {
  VERIFIED: "다른 탭에서 인증을 마쳤습니다. 링크를 연 화면에서 이어서 진행해 주세요.",
  REPLACED: "더 최근에 보낸 인증 메일이 있습니다. 가장 최근에 받은 메일의 링크를 눌러 주세요.",
  EXPIRED: "인증 링크의 사용 시간이 지났습니다. 인증 링크를 다시 받아 주세요.",
};

const ALREADY_USED =
  "이미 인증에 쓴 링크입니다. 인증을 마친 화면이 열려 있으면 그 화면에서 이어서 진행하고, 닫았다면 새 링크를 받아 주세요.";
const OPENED_LINK_COPY: Record<string, string | undefined> = {
  ALREADY_USED,
  VERIFIED: ALREADY_USED,
  REPLACED: WAITING_TAB_COPY.REPLACED,
  EXPIRED: "인증 링크의 사용 시간이 지났습니다. 새 링크를 받아 주세요.",
};

/**
 * 인증 메일을 보낸 탭에서 링크가 쓰였는지 확인한다. 화면이 보일 때만 5초 간격으로 묻고 결과가 정해지면 멈춘다.
 * statusTicket을 주지 않는 서버에서는 묻지 않는다.
 */
export function useEmailLinkStatus(statusTicket: string | undefined) {
  const query = useQuery({
    queryKey: ["auth", "email-link-status", statusTicket],
    queryFn: ({ signal }) => fetchEmailLinkStatus({ statusTicket: statusTicket ?? "" }, signal),
    enabled: statusTicket !== undefined,
    staleTime: POLL_MS,
    gcTime: 0,
    retry: false,
    refetchInterval: ({ state }) => {
      if (state.status === "error") {
        const { error } = state;
        const isFinal = error instanceof ApiError && error.status < 500 && error.status !== 429;
        return isFinal ? false : POLL_AFTER_FAILURE_MS;
      }
      return state.data && state.data.state !== "PENDING" ? false : POLL_MS;
    },
  });
  const state = statusTicket === undefined ? undefined : query.data?.state;
  return {
    isVerified: state === "VERIFIED",
    notice: state === undefined ? undefined : WAITING_TAB_COPY[state],
  };
}

/** 링크를 쓸 수 없는 이유. 사유를 주지 않는 서버에서는 상태를 한 번 물어보고, 그래도 모르면 값이 없다. */
export async function findEmailLinkProblem(
  error: unknown,
  token: string,
): Promise<string | undefined> {
  if (!(error instanceof ApiError) || error.code !== "TOKEN_INVALID") return undefined;
  const known = OPENED_LINK_COPY[error.reason ?? ""];
  if (known) return known;
  try {
    const { state } = await fetchEmailLinkStatus({ token });
    return OPENED_LINK_COPY[state];
  } catch {
    // 상태를 확인하지 못하면 원래 오류의 안내를 쓴다.
    return undefined;
  }
}

/** 링크를 연 화면의 실패 안내. 이유를 모르면 원래 오류의 안내나 기본 문구를 쓴다. */
export async function describeEmailLinkFailure(
  error: unknown,
  token: string,
  fallback: string,
): Promise<string> {
  return (await findEmailLinkProblem(error, token)) ?? describeAuthError(error, fallback);
}
