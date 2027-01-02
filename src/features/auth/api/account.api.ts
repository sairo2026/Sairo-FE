import { z } from "zod";
import {
  ContactChangeResponseSchema,
  ContactEmailVerificationSendResponseSchema,
  ContactEmailVerifyResponseSchema,
  EmailLoginMethodLinkResponseSchema,
  EmailLoginMethodVerificationResponseSchema,
  EmailVerificationSendResponseSchema,
  EmailVerifyResponseSchema,
  KakaoLoginMethodLinkResponseSchema,
  LoginMethodEmailVerifyResponseSchema,
  LoginResponseSchema,
  MarketingUnsubscribeResponseSchema,
  MeResponseSchema,
  PasswordResetLinkResponseSchema,
  PhoneVerificationSendResponseSchema,
  PhoneVerifyResponseSchema,
  RecoveryOptionsResponseSchema,
  SignupEmailResponseSchema,
  SignupKakaoResponseSchema,
  TermsCatalogResponseSchema,
  WithdrawalPreviewResponseSchema,
} from "@/lib/api/contracts/auth.schema";
import type {
  ContactChangeRequest,
  LoginMethodLinkRequest,
  LoginRequest,
  PasswordResetLinkRequest,
  PasswordResetRequest,
  PhoneVerifyRequest,
  PhoneVerificationSendRequest,
  SignupEmailRequest,
  SignupKakaoRequest,
} from "@/lib/api/contracts/auth.schema";
import { CurrentSessionResponseSchema } from "@/lib/api/contracts/common.schema";
import { ApiError, apiFetch, withQuery } from "@/shared/api/client";
import { getStepUpHandler } from "@/shared/api/auth-events";

const PUBLIC_FLOW = { skipAuthEvents: true, skipStepUp: true } as const;

export const KAKAO_LOGIN_START_PATH = "/api/auth/kakao/start";
export const KAKAO_LINK_START_PATH = "/api/me/login-methods/kakao/start";

export function login(request: LoginRequest) {
  return apiFetch("/api/auth/login", {
    method: "POST",
    body: request,
    schema: LoginResponseSchema,
    ...PUBLIC_FLOW,
  });
}

export function fetchSignupTerms() {
  return apiFetch(withQuery("/api/terms", { context: "SIGNUP" }), {
    schema: TermsCatalogResponseSchema,
    ...PUBLIC_FLOW,
  });
}

export function sendSignupEmailVerification(email: string) {
  return apiFetch("/api/auth/signup/email/verification", {
    method: "POST",
    body: { email },
    schema: EmailVerificationSendResponseSchema,
    ...PUBLIC_FLOW,
  });
}

export function verifySignupEmail(token: string) {
  return apiFetch("/api/auth/signup/email/verify", {
    method: "POST",
    body: { token },
    schema: EmailVerifyResponseSchema,
    ...PUBLIC_FLOW,
  });
}

/**
 * 보낸 인증 링크의 상태. 보낸 탭은 statusTicket으로, 링크를 연 탭은 token으로 묻는다.
 * 인증 결과(티켓)는 주지 않으며 가입과 변경은 링크를 연 탭에서만 이어진다.
 */
export function fetchEmailLinkStatus(
  proof: { statusTicket: string } | { token: string },
  signal?: AbortSignal,
) {
  return apiFetch("/api/auth/email-verification/status", {
    method: "POST",
    body: proof,
    cache: "no-store",
    retry: false,
    signal,
    schema: z.object({ state: z.string() }),
    ...PUBLIC_FLOW,
  });
}

export function sendPhoneVerification(request: PhoneVerificationSendRequest) {
  return apiFetch("/api/auth/phone-verification", {
    method: "POST",
    body: request,
    schema: PhoneVerificationSendResponseSchema,
    skipStepUp: true,
  });
}

export function verifyPhone(request: PhoneVerifyRequest) {
  return apiFetch("/api/auth/phone-verification/verify", {
    method: "POST",
    body: request,
    schema: PhoneVerifyResponseSchema,
    skipStepUp: true,
  });
}

export function signupWithEmail(request: SignupEmailRequest) {
  return apiFetch("/api/auth/signup/email", {
    method: "POST",
    body: request,
    schema: SignupEmailResponseSchema,
    ...PUBLIC_FLOW,
  });
}

export function signupWithKakao(request: SignupKakaoRequest) {
  return apiFetch("/api/auth/signup/kakao", {
    method: "POST",
    body: request,
    schema: SignupKakaoResponseSchema,
    ...PUBLIC_FLOW,
  });
}

export type RecoveryProof =
  | { verifiedEmailTicket: string; verifiedPhoneTicket?: never }
  | { verifiedPhoneTicket: string; verifiedEmailTicket?: never };

export function fetchRecoveryOptions(proof: RecoveryProof, signal?: AbortSignal) {
  return apiFetch("/api/auth/recovery-options", {
    method: "POST",
    body: proof,
    cache: "no-store",
    signal,
    schema: RecoveryOptionsResponseSchema,
    ...PUBLIC_FLOW,
  });
}

export function requestPasswordReset(request: PasswordResetLinkRequest) {
  return apiFetch("/api/auth/password/reset-request", {
    method: "POST",
    body: request,
    schema: PasswordResetLinkResponseSchema,
    ...PUBLIC_FLOW,
  });
}

export function resetPassword(request: PasswordResetRequest) {
  return apiFetch<void>("/api/auth/password/reset", {
    method: "POST",
    body: request,
    schema: z.void(),
    ...PUBLIC_FLOW,
  });
}

export function unsubscribeMarketing(token: string) {
  return apiFetch("/api/public/marketing-unsubscribe", {
    method: "POST",
    body: { token },
    schema: MarketingUnsubscribeResponseSchema,
    ...PUBLIC_FLOW,
  });
}

export function fetchMe() {
  return apiFetch("/api/me", { cache: "no-store", schema: MeResponseSchema, skipAuthEvents: true });
}

export function sendLoginMethodEmailVerification(request: { email: string }) {
  return apiFetch("/api/me/login-methods/email/verification", {
    method: "POST",
    body: request,
    schema: EmailLoginMethodVerificationResponseSchema,
  });
}

export function verifyLoginMethodEmail(token: string) {
  return apiFetch("/api/me/login-methods/email/verify", {
    method: "POST",
    body: { token },
    schema: LoginMethodEmailVerifyResponseSchema,
  });
}

/** `mergeUnusedAccount`는 합치기를 되묻는 409를 받고 사용자가 동의한 뒤에만 더한다. */
export function linkEmailLoginMethod(
  request: LoginMethodLinkRequest & { mergeUnusedAccount?: true },
) {
  return apiFetch("/api/me/login-methods/email", {
    method: "POST",
    body: request,
    schema: EmailLoginMethodLinkResponseSchema,
  });
}

export function linkKakaoLoginMethod(request: { code: string; state: string }) {
  return apiFetch("/api/me/login-methods/kakao", {
    method: "POST",
    body: request,
    schema: KakaoLoginMethodLinkResponseSchema,
  });
}

/**
 * 합치기 동의. 카카오 인증 결과를 함께 보내지 않는다.
 * 재인증이 필요하면 자동으로 다시 보내지 않고 화면이 토큰의 기한과 회원을 확인한 뒤 이어서 보낸다.
 */
export function mergeKakaoAccount(mergeTicket: string) {
  return apiFetch("/api/me/login-methods/kakao", {
    method: "POST",
    body: { mergeTicket, mergeUnusedAccount: true },
    schema: KakaoLoginMethodLinkResponseSchema,
    skipStepUp: true,
  });
}

export function unlinkLoginMethod(method: "email" | "kakao") {
  return apiFetch<void>(`/api/me/login-methods/${method}`, {
    method: "DELETE",
    schema: z.void(),
  });
}

export function sendContactEmailVerification(email: string) {
  return apiFetch("/api/me/contact/email/verification", {
    method: "POST",
    body: { email },
    schema: ContactEmailVerificationSendResponseSchema,
  });
}

export function verifyContactEmail(token: string) {
  return apiFetch("/api/me/contact/email/verify", {
    method: "POST",
    body: { token },
    schema: ContactEmailVerifyResponseSchema,
  });
}

export function changeContact(request: ContactChangeRequest) {
  return apiFetch("/api/me/contact", {
    method: "PATCH",
    body: request,
    schema: ContactChangeResponseSchema,
  });
}

export async function ensureStepUp(): Promise<boolean> {
  const session = await apiFetch("/api/me/session", { schema: CurrentSessionResponseSchema });
  if (session.stepUpValid) return true;
  const handler = getStepUpHandler();
  return handler ? handler() : false;
}

export function fetchWithdrawalPreview() {
  return apiFetch("/api/me/withdrawal-preview", { schema: WithdrawalPreviewResponseSchema });
}

export type SessionProbe = "active" | "ended" | "unknown";

/**
 * 탈퇴 요청을 보내기 전후에 세션 상태를 본다. 조회가 성공하면 세션이 살아 있다(active),
 * 로그인 필요(401 UNAUTHENTICATED)면 로그인이 끝난 것(ended)이다. 탈퇴 처리와 세션 만료를 구분할 수 없으므로
 * ended만으로 탈퇴가 처리됐다고 단정하지 않는다(탈퇴 완료는 DELETE의 성공 응답으로만 인정한다).
 * 연결 실패·5xx·추가 인증 요구·코드 없는 401은 어느 쪽의 증거도 아니므로 확인하지 못한 것(unknown)으로 둔다.
 */
export async function probeSession(): Promise<SessionProbe> {
  return (await probeSessionAccount()).state;
}

export type SessionAccountProbe = { state: SessionProbe; accountId?: string | number };

/** probeSession과 같지만 세션이 살아 있으면 지금 로그인한 계정의 ID도 함께 돌려준다(응답에 없으면 생략). */
export async function probeSessionAccount(): Promise<SessionAccountProbe> {
  try {
    const me = await apiFetch<unknown>("/api/me", { skipAuthEvents: true, retry: false });
    const id =
      typeof me === "object" && me !== null && "userId" in me
        ? (me as { userId: unknown }).userId
        : undefined;
    return {
      state: "active",
      accountId: typeof id === "string" || typeof id === "number" ? id : undefined,
    };
  } catch (error) {
    return { state: error instanceof ApiError && error.isSessionExpired ? "ended" : "unknown" };
  }
}

export function withdrawAccount() {
  return apiFetch<void>("/api/me", { method: "DELETE", schema: z.void() });
}
