import { z } from "zod";
import { AuthContextResponseSchema } from "@/lib/api/contracts/common.schema";
import {
  PasswordStepUpResponseSchema,
  TermsReconsentResponseSchema,
} from "@/lib/api/contracts/auth.schema";
import type { StepUpPasswordRequest, TermsAgreementRequest } from "@/lib/api/contracts/auth.schema";
import { OperatorMeSchema } from "@/features/ops/model/operator-me";
import type { OperatorMe } from "@/features/ops/model/operator-me";
import {
  clearTrustedDeviceHint,
  readTrustedDeviceHint,
  recoverOperatorSession,
  writeTrustedDeviceHint,
} from "@/features/ops/trusted-device/trusted-device-api";
import { ApiError, ApiNetworkError, apiFetch } from "@/shared/api/client";
import { fetchMe } from "./account.api";
import { readTabPrincipalEpoch } from "@/shared/session/session-principal";
import { notifyMemberSessionConfirmed } from "@/shared/session/session-broadcast";
import type { SessionScope } from "@/shared/session/session-broadcast";

// 구버전 서버와 함께 쓰는 동안 생성된 계약은 그대로 두고 새 응답만 확장한다.
const sessionContextSchema = AuthContextResponseSchema.extend({
  userId: z.number().int().positive().optional(),
});
export type SessionContext = z.infer<typeof sessionContextSchema>;

/** 요청을 보낸 뒤 세션이 바뀌었으면 성공과 401 어느 쪽도 새 세션의 상태로 쓰지 않는다. */
async function inSameSession<T>(scope: SessionScope, load: () => Promise<T>): Promise<T> {
  const epoch = readTabPrincipalEpoch(scope);
  const isSame = () => readTabPrincipalEpoch(scope) === epoch;
  try {
    const value = await load();
    if (isSame()) return value;
  } catch (error) {
    if (isSame()) throw error;
  }
  throw new ApiNetworkError("aborted");
}

/** 사용자 번호를 뺀 나머지가 같은지. 사무소·역할·접근 조건 중 하나라도 다르면 이전 화면을 둘 근거가 없다. */
function isSameAccess(previous: SessionContext, next: SessionContext): boolean {
  return (
    previous.officeId === next.officeId &&
    previous.role === next.role &&
    previous.accessCondition === next.accessCondition &&
    previous.reconsentRequired === next.reconsentRequired
  );
}

async function loadContextWithUser(previous?: SessionContext): Promise<SessionContext> {
  const context = await apiFetch("/api/auth/context", {
    schema: sessionContextSchema,
    cache: "no-store",
    skipAuthEvents: true,
  });
  if (context.userId !== undefined) return context;
  try {
    return { ...context, userId: (await fetchMe()).userId };
  } catch (error) {
    if (error instanceof ApiError && error.isSessionExpired) throw error;
    // 계정을 확인해 둔 접근 상태가 그대로이고 일시적으로 실패한 때만 조회 실패로 끝낸다. 보던 화면은 두고 다음 조회에서 다시 확인한다.
    const isRefused = error instanceof ApiError && error.status < 500;
    if (!isRefused && previous?.userId !== undefined && isSameAccess(previous, context))
      throw error;
    // 첫 화면이거나 사무소·역할이 바뀌었으면 접근 상태를 먼저 알린다. 이전 서버의 계정 확인 경로가 화면을 정리하고 보호한다.
    return context;
  }
}

/**
 * 접근 상태를 직접 판정하는 요청이라 만료 전역 처리 없이 호출자가 401을 해석한다.
 * 사용자 번호를 주지 않는 이전 서버에서는 내 정보까지 읽은 뒤에 접근 상태를 돌려준다. 계정을 모르는 접근 상태가
 * 화면에 먼저 닿지 않으므로, 대기 화면이 15초마다 다시 읽어도 쓰던 화면을 가리고 계정을 확인할 일이 없다.
 */
export async function fetchAuthContext(previous?: SessionContext) {
  const context = await inSameSession("member", () => loadContextWithUser(previous));
  // 같은 계정의 소셜 로그인은 주체가 바뀌지 않아도 앱의 만료 상태를 해제해야 한다.
  notifyMemberSessionConfirmed();
  return context;
}

export function fetchTermsReconsent() {
  return apiFetch("/api/me/terms-reconsent", {
    schema: TermsReconsentResponseSchema,
    skipAuthEvents: true,
  });
}

export function recordTermsAgreement(request: TermsAgreementRequest) {
  return apiFetch<void>("/api/me/terms-agreements", {
    method: "POST",
    body: request,
    schema: z.void(),
    skipAuthEvents: true,
  });
}

export function logout() {
  return apiFetch<void>("/api/auth/logout", { method: "POST", skipAuthEvents: true });
}

export function stepUpWithPassword(request: StepUpPasswordRequest) {
  return apiFetch("/api/auth/step-up/password", {
    method: "POST",
    body: request,
    schema: PasswordStepUpResponseSchema,
    skipStepUp: true,
    skipAuthEvents: true,
  });
}

export const KAKAO_STEP_UP_START_PATH = "/api/auth/step-up/kakao/start";

export function fetchOperatorMe() {
  return apiFetch("/api/ops/me", {
    schema: OperatorMeSchema,
    skipAuthEvents: true,
    cache: "no-store",
  });
}

/**
 * 정상 응답에 담긴 신뢰 기기 기능 여부로 이 브라우저의 신뢰 기기 표시를 맞춘다.
 * - 꺼져 있으면 같은 운영자의 남은 표시를 지워 불필요한 갱신 요청을 막는다.
 * - 켜져 있으면 표시를 현재 운영자로 남긴다. 서버가 확인 코드 직후 기기를 자동 등록하면 화면의 등록 절차를 거치지 않아
 *   표시가 없으므로, 이 표시가 있어야 세션이 만료됐을 때 갱신을 한 번 시도할 수 있다. 표시는 비밀값이 아니고 서버 판단을
 *   대신하지도 않는다. 쿠키가 없거나 거절되면 갱신이 4xx로 끝나 기존 로직이 표시를 지우고 로그인으로 보내므로 되풀이되지 않는다.
 * - 표시가 다른 운영자의 것이어도 현재 로그인한 운영자로 바꾼다. 갱신 쿠키는 브라우저당 하나라 가장 최근에 로그인한 운영자의
 *   것이 이전 쿠키를 대체하고, 갱신 뒤에는 같은 운영자로 되살아났는지 다시 확인해 다르면 표시를 지운다. 그래서 다른 운영자의
 *   화면에서 갱신하지 않는다는 보호는 복구 쪽의 `표시 === 화면 운영자` 비교가 그대로 맡는다.
 */
function reconcileRecoveryHint(operatorId: number, featureOn: boolean): void {
  const remembered = readTrustedDeviceHint();
  if (featureOn) {
    if (remembered !== operatorId) writeTrustedDeviceHint(operatorId);
  } else if (remembered === operatorId) {
    clearTrustedDeviceHint();
  }
}

/** 운영자 정보를 읽고, 같은 응답으로 이 브라우저의 복구 표시를 맞춘다. 운영자 정보 객체는 그대로 돌려준다. */
async function fetchOperatorMeAndReconcile(): Promise<OperatorMe> {
  const me = await inSameSession("operator", fetchOperatorMe);
  reconcileRecoveryHint(me.operatorId, me.trustedDeviceEnabled === true);
  return me;
}

/**
 * 운영자 확인. 세션이 없거나 만료(401)이고 이 브라우저가 같은 운영자의 신뢰 기기로 등록돼 있으면
 * 신뢰 기기 갱신을 한 번만 시도하고 운영자를 다시 확인한다. 갱신이 실패하면 원래 401을 그대로 돌려줘
 * 호출한 화면이 기존대로 로그인으로 보내게 한다. 단계 인증은 갱신으로 얻지 않는다.
 */
export async function fetchOperatorMeRecovering(cachedOperatorId?: number): Promise<OperatorMe> {
  try {
    return await fetchOperatorMeAndReconcile();
  } catch (error) {
    if (!(error instanceof ApiError) || !error.isSessionExpired) throw error;
    const expected = cachedOperatorId ?? readTrustedDeviceHint() ?? undefined;
    const recovered = await inSameSession("operator", () => recoverOperatorSession(expected));
    if (!recovered) throw error;
    return fetchOperatorMeAndReconcile();
  }
}
