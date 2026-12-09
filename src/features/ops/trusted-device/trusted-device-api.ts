import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { z } from "zod";
import { ApiError, ApiNetworkError, apiFetch } from "@/shared/api/client";
import { OperatorMeSchema } from "../model/operator-me";

/** 서버 응답 그대로의 필드만 읽는다. 갱신 토큰은 HttpOnly 쿠키라 화면과 저장소에서 볼 수 없다. */
const TrustedDeviceSchema = z.object({
  id: z.string(),
  label: z.string(),
  createdAt: z.string(),
  lastActiveAt: z.string(),
  expiresAt: z.string(),
  current: z.boolean(),
});
const TrustedDeviceListSchema = z.array(TrustedDeviceSchema);
export type TrustedDevice = z.infer<typeof TrustedDeviceSchema>;

export const TRUSTED_DEVICE_PATHS = {
  devices: "/api/ops/auth/trusted-devices",
  refresh: "/api/ops/auth/refresh",
} as const;

export const TRUSTED_DEVICE_LABEL_MAX = 80;
export const trustedDeviceKey = ["ops", "trusted-devices"] as const;

/**
 * 서버 정책 값(BE 계약: 마지막 사용 후 30일, 등록 후 최대 90일, 계정당 10대). 서버 응답에는 기기별 만료 시각만 있고
 * 이 일수와 한도는 내려오지 않아 안내 문구용으로 한곳에서만 둔다. 서버 정책이 바뀌면 이 값만 맞춘다.
 */
export const TRUSTED_DEVICE_POLICY = { idleDays: 30, maxDays: 90, maxDevices: 10 } as const;

export function trustedDeviceDurationCopy(): string {
  const { idleDays, maxDays } = TRUSTED_DEVICE_POLICY;
  return `${idleDays}일 동안 사용하지 않거나 등록 후 ${maxDays}일이 지나면 다시 로그인해야 합니다.`;
}

/** 이 기기를 신뢰 기기로 등록한다. 서버가 목록을 돌려주면 이 기기를 표시해 두어 이후 만료 때 자동 복구에 쓴다. */
export async function enrollTrustedDevice(
  operatorId: number,
  label: string,
  options: { skipStepUp?: boolean } = {},
): Promise<TrustedDevice[]> {
  const devices = await apiFetch(TRUSTED_DEVICE_PATHS.devices, {
    method: "POST",
    body: { label },
    schema: TrustedDeviceListSchema,
    cache: "no-store",
    skipStepUp: options.skipStepUp,
  });
  if (devices.some((device) => device.current)) writeTrustedDeviceHint(operatorId);
  return devices;
}

/** 현재 신뢰 기기 목록. 기능이 꺼져 있거나 접근할 수 없으면 오류를 던진다. */
export function listTrustedDevices(): Promise<TrustedDevice[]> {
  return apiFetch(TRUSTED_DEVICE_PATHS.devices, {
    schema: TrustedDeviceListSchema,
    cache: "no-store",
    retry: false,
    skipAuthEvents: true,
    skipStepUp: true,
  });
}

/**
 * 이 브라우저가 어느 운영자의 신뢰 기기인지 기억하는 표시. 비밀값이 아니며 서버 판단을 대신하지 않는다.
 * 세션이 끝났을 때 불필요한 갱신 요청을 보내지 않고, 다른 운영자의 화면에서 갱신하지 않도록 거르는 용도로만 쓴다.
 */
const HINT_KEY = "sairo:ops-trusted-device";

export function readTrustedDeviceHint(): number | null {
  try {
    const value = Number(window.localStorage.getItem(HINT_KEY));
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export function writeTrustedDeviceHint(operatorId: number): void {
  try {
    window.localStorage.setItem(HINT_KEY, String(operatorId));
  } catch {
    // 저장소를 쓸 수 없으면 자동 복구만 쓰지 못하고 로그인 흐름은 그대로 동작한다.
  }
}

export function clearTrustedDeviceHint(): void {
  try {
    window.localStorage.removeItem(HINT_KEY);
  } catch {
    // 위와 같다.
  }
}

/** 서버가 기능을 열지 않았으면 404를 돌려준다. 오류로 보이지 않게 "기능 꺼짐"으로 구분한다. */
export type TrustedDeviceState =
  { available: false } | { available: true; devices: TrustedDevice[] };

async function fetchTrustedDevices(): Promise<TrustedDeviceState> {
  try {
    const devices = await apiFetch(TRUSTED_DEVICE_PATHS.devices, {
      schema: TrustedDeviceListSchema,
      cache: "no-store",
    });
    return { available: true, devices };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { available: false };
    throw error;
  }
}

export function useTrustedDevices(operatorId: number, enabled = true) {
  const query = useQuery({
    queryKey: [...trustedDeviceKey, operatorId],
    queryFn: fetchTrustedDevices,
    retry: false,
    enabled,
  });
  const state = query.data;
  useEffect(() => {
    // 서버가 현재 기기를 알려 주면 그 사실을 따르고, 신뢰 기기가 없으면 남은 표시를 지운다.
    if (!state?.available) return;
    if (state.devices.some((device) => device.current)) writeTrustedDeviceHint(operatorId);
    else if (readTrustedDeviceHint() === operatorId) clearTrustedDeviceHint();
  }, [state, operatorId]);
  return query;
}

export function useTrustedDeviceActions(operatorId: number) {
  const client = useQueryClient();
  const key = [...trustedDeviceKey, operatorId];
  // 현재 기기나 전체를 해제하면 서버가 이 세션을 끝낸다. 그 직후 목록을 다시 읽으면 만료로 보이므로 화면이 직접 다시 읽는다.
  const settle = () => client.invalidateQueries({ queryKey: key });
  return {
    enroll: useMutation({
      // 최근 MFA가 필요하면 공통 재인증 대화상자가 먼저 열리고 성공하면 같은 요청이 한 번 다시 간다.
      mutationFn: (label: string) => enrollTrustedDevice(operatorId, label),
      onSuccess: (devices) => {
        const next: TrustedDeviceState = { available: true, devices };
        client.setQueryData(key, next);
      },
      onError: settle,
    }),
    refresh: settle,
    revoke: useMutation({
      mutationFn: (id: string) =>
        apiFetch(`${TRUSTED_DEVICE_PATHS.devices}/${encodeURIComponent(id)}`, {
          method: "DELETE",
          schema: z.void(),
        }),
    }),
    revokeAll: useMutation({
      mutationFn: () =>
        apiFetch(TRUSTED_DEVICE_PATHS.devices, { method: "DELETE", schema: z.void() }),
    }),
  };
}

const REFRESH_LOCK_NAME = "sairo-ops-trusted-device-refresh";

/** 같은 운영자로 로그인돼 있으면 true, 다른 운영자이거나 로그인이 아니면 false, 서버 응답을 받지 못해 알 수 없으면 null. */
async function isSameOperatorSignedIn(expectedOperatorId: number): Promise<boolean | null> {
  try {
    const me = await apiFetch("/api/ops/me", {
      schema: OperatorMeSchema,
      cache: "no-store",
      retry: false,
      skipAuthEvents: true,
      skipStepUp: true,
    });
    return me.operatorId === expectedOperatorId;
  } catch (error) {
    return error instanceof ApiError ? false : null;
  }
}

/** 요청이 서버에 닿았는지 알 수 없는 오류. 닿았다면 갱신 토큰은 이미 소비됐다. */
function isAmbiguousDelivery(error: unknown): boolean {
  return error instanceof ApiNetworkError && (error.kind === "timeout" || error.kind === "network");
}

async function refreshOnce(expectedOperatorId: number): Promise<boolean> {
  // 다른 탭이 이미 갱신했다면 같은 갱신 토큰을 다시 쓰지 않는다. 한 번 쓴 토큰의 재사용은 서버가 기기 탈취로 보고 기기를 폐기한다.
  if ((await isSameOperatorSignedIn(expectedOperatorId)) === true) return true;
  try {
    await apiFetch(TRUSTED_DEVICE_PATHS.refresh, {
      method: "POST",
      schema: z.void(),
      retry: false,
      skipAuthEvents: true,
      skipStepUp: true,
    });
  } catch (error) {
    // 서버가 거절했으면 이 기기는 더 이상 신뢰 기기가 아니다. 응답이 유실됐을 수 있는 오류도 같은 토큰을 다시 보내면
    // 재사용으로 기기가 폐기되므로 자동 복구를 멈추고 로그인으로 돌려보낸다. 요청이 나가지 못한 오프라인은 표시를 남긴다.
    if (error instanceof ApiError || isAmbiguousDelivery(error)) clearTrustedDeviceHint();
    return false;
  }
  const restored = await isSameOperatorSignedIn(expectedOperatorId);
  // 갱신이 성공했는데 같은 운영자의 세션이 확인되지 않으면 같은 요청이 되풀이되지 않도록 표시를 지운다.
  if (restored === false) clearTrustedDeviceHint();
  return restored === true;
}

async function refreshWithLock(locks: LockManager, expectedOperatorId: number): Promise<boolean> {
  try {
    return await locks.request(REFRESH_LOCK_NAME, () => refreshOnce(expectedOperatorId));
  } catch {
    return false;
  }
}

let inFlight: Promise<boolean> | null = null;

/**
 * 만료된 운영자 세션을 신뢰 기기 갱신으로 한 번 되살린다. 같은 탭의 동시 요청은 하나로 합치고, 다른 탭과는 Web Locks로 순서를 맞춘다.
 * 실패해도 다시 시도하지 않고 호출한 쪽이 기존 세션 만료 처리를 하도록 false를 돌려준다.
 */
export function recoverOperatorSession(expectedOperatorId: number | undefined): Promise<boolean> {
  if (expectedOperatorId === undefined || readTrustedDeviceHint() !== expectedOperatorId) {
    return Promise.resolve(false);
  }
  // 탭 사이 순서를 맞출 수 없으면 두 탭이 같은 갱신 토큰을 쓸 수 있어 복구하지 않는다.
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return Promise.resolve(false);
  // 정리는 대입이 끝난 뒤에 실행되도록 finally를 약속에 붙인다. 안에서 정리하면 먼저 끝나는 경로가 낡은 결과를 남긴다.
  const running =
    inFlight ??
    refreshWithLock(locks, expectedOperatorId).finally(() => {
      inFlight = null;
    });
  inFlight = running;
  return running;
}
