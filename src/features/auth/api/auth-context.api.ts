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
} from "@/features/ops/trusted-device/trusted-device-api";
import { ApiError, apiFetch } from "@/shared/api/client";

/** 접근 상태를 직접 판정하는 요청이라 만료 전역 처리 없이 호출자가 401을 해석한다. */
export function fetchAuthContext() {
  return apiFetch("/api/auth/context", {
    schema: AuthContextResponseSchema,
    skipAuthEvents: true,
  });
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

/** 서버가 신뢰 기기 기능을 끈 상태이면 이 브라우저에 남은 신뢰 기기 표시를 지워 불필요한 갱신 요청을 막는다. */
function dropHintWhenFeatureOff(me: OperatorMe): OperatorMe {
  if (me.trustedDeviceEnabled !== true && readTrustedDeviceHint() === me.operatorId) {
    clearTrustedDeviceHint();
  }
  return me;
}

/**
 * 운영자 확인. 세션이 없거나 만료(401)이고 이 브라우저가 같은 운영자의 신뢰 기기로 등록돼 있으면
 * 신뢰 기기 갱신을 한 번만 시도하고 운영자를 다시 확인한다. 갱신이 실패하면 원래 401을 그대로 돌려줘
 * 호출한 화면이 기존대로 로그인으로 보내게 한다. 단계 인증은 갱신으로 얻지 않는다.
 */
export async function fetchOperatorMeRecovering(cachedOperatorId?: number): Promise<OperatorMe> {
  try {
    return dropHintWhenFeatureOff(await fetchOperatorMe());
  } catch (error) {
    if (!(error instanceof ApiError) || !error.isSessionExpired) throw error;
    const expected = cachedOperatorId ?? readTrustedDeviceHint() ?? undefined;
    if (!(await recoverOperatorSession(expected))) throw error;
    return dropHintWhenFeatureOff(await fetchOperatorMe());
  }
}
