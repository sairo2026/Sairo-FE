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
 * 삭제나 보관을 누르기 전에 실제로 일어날 일을 묻는다. 서버가 제공한다고 알린 때만 묻고,
 * 제공하지 않거나 확인하지 못하면 effect가 없으므로 화면은 두 경우를 함께 설명하는 기존 안내를 쓴다.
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
  return {
    isSupported,
    isChecking: isSupported && query.isPending,
    isMissing: isSupported && query.data === null,
    effect: isSupported ? (query.data ?? undefined) : undefined,
  };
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
