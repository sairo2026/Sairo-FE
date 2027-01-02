import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError, apiFetch } from "@/shared/api/client";
import { useWorkFeature } from "@/shared/session/work-features";

export type DeletionTarget = "properties" | "customers";

const linkWire = z.object({
  type: z.string(),
  label: z.string(),
  count: z.number(),
  more: z.boolean().optional(),
});

const deletionEffectWire = z.object({
  effect: z.string(),
  message: z.string(),
  restorable: z.boolean().optional(),
  blockedBy: z.array(linkWire).optional(),
  links: z.array(linkWire).optional(),
});
export type DeletionEffect = z.infer<typeof deletionEffectWire>;

/** 확인창이 안내한 결과. 삭제 요청에 함께 보내면 그사이 결과가 달라졌을 때 서버가 아무것도 바꾸지 않고 거절한다. */
export type ExpectedEffect = "DELETE" | "ARCHIVE";

export function expectedEffectOf(effect: DeletionEffect | undefined): ExpectedEffect | undefined {
  return effect?.effect === "DELETE" || effect?.effect === "ARCHIVE" ? effect.effect : undefined;
}

/**
 * 안내를 본 뒤 결과나 내용이 바뀌어 처리하지 않은 거절인지. 내용이 바뀐 충돌에서도 결과가 함께 달라졌을 수 있으므로
 * 둘 다 안내를 다시 읽고 확인받는다.
 */
export function isEffectStale(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && error.code === "VERSION_CONFLICT";
}

export const EFFECT_CHANGED_COPY =
  "확인하는 사이 내용이나 연결된 기록이 바뀌어 처리하지 않았습니다. 안내를 다시 확인해 주세요.";

/** 이미 삭제됐거나 볼 수 없는 기록이면 null이다. 이 조회를 제공하는 서버에만 부른다. */
async function fetchEffect(
  target: DeletionTarget,
  id: number,
  signal?: AbortSignal,
): Promise<DeletionEffect | null> {
  try {
    return await apiFetch(`/api/deletion-effects/${target}/${id}`, {
      schema: deletionEffectWire,
      cache: "no-store",
      retry: false,
      signal,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/**
 * 삭제나 보관을 누르기 전에 실제로 일어날 일을 묻는다. 서버가 제공한다고 알린 때만 묻는다.
 * 제공하지 않으면 effect가 없으므로 화면은 두 경우를 함께 설명하는 기존 안내를 쓰고, 제공하는데 최신 안내를
 * 읽지 못했으면 안내와 다르게 지워질 수 있으므로 보내지 않는다.
 */
export function useDeletionEffect(target: DeletionTarget, id: number) {
  const isSupported = useWorkFeature("deletionEffects").status === "on";
  const query = useQuery({
    queryKey: ["deletion-effect", target, id],
    queryFn: ({ signal }) => fetchEffect(target, id, signal),
    enabled: isSupported,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const isCurrent = isSupported && query.isSuccess && !query.isFetching;
  const effect = isCurrent ? (query.data ?? undefined) : undefined;
  const expected = expectedEffectOf(effect);
  return {
    isSupported,
    status: !isSupported
      ? ("off" as const)
      : query.isFetching || query.isPending
        ? ("checking" as const)
        : query.isError
          ? ("failed" as const)
          : query.data === null
            ? ("missing" as const)
            : ("ready" as const),
    effect,
    expected,
    canSend: !isSupported || expected !== undefined,
    /** 안내만 다시 읽는다. 삭제 요청은 다시 보내지 않는다. */
    recheck: async () => {
      await query.refetch();
    },
  };
}

/**
 * 보관된 기록을 지금 복원할 수 없을 때 서버가 알려 준 이유. 조회를 제공하지 않거나 읽지 못하면 없고, 이때는
 * 복원을 눌렀을 때 서버가 판단한다.
 */
export function useRestoreBlock(target: DeletionTarget, id: number, isArchived: boolean) {
  const isAsked = useWorkFeature("deletionEffects").status === "on" && isArchived;
  const { data, isSuccess } = useQuery({
    queryKey: ["deletion-effect", target, id, "restore"],
    queryFn: ({ signal }) => fetchEffect(target, id, signal),
    enabled: isAsked,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  // 다시 읽지 못했으면 앞서 받은 안내로 계속 막지 않는다.
  return isAsked && isSuccess && data?.effect === "ALREADY_ARCHIVED" && data.restorable === false
    ? data.message
    : undefined;
}

export type RemovalResult = "archived" | "deleted" | "unconfirmed";

/**
 * 삭제 요청이 성공한 뒤 결과를 확인한다. 확인창을 연 사이 연결된 기록이 생기면 예고와 다르게 끝날 수 있다.
 * 방금 볼 수 있던 기록을 지운 직후이므로 조회되지 않으면 영구 삭제된 것이다.
 */
export async function confirmRemoval(target: DeletionTarget, id: number): Promise<RemovalResult> {
  try {
    const after = await fetchEffect(target, id);
    if (after === null) return "deleted";
    return after.effect === "ALREADY_ARCHIVED" ? "archived" : "unconfirmed";
  } catch {
    return "unconfirmed";
  }
}
