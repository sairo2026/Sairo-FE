import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError, apiFetch } from "@/shared/api/client";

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

function requestEffect(target: DeletionTarget, id: number, signal?: AbortSignal) {
  return apiFetch(`/api/deletion-effects/${target}/${id}`, {
    schema: deletionEffectWire,
    cache: "no-store",
    retry: false,
    signal,
  });
}

/**
 * 삭제나 보관을 누르기 전에 실제로 일어날 일을 묻는다. 대상을 이미 화면에 연 상태에서만 쓰므로
 * 404는 이 조회가 없는 서버로 보고 null을 돌려준다. 이때 화면은 두 경우를 함께 설명하는 기존 안내를 쓴다.
 */
export function useDeletionEffect(target: DeletionTarget, id: number) {
  return useQuery({
    queryKey: ["deletion-effect", target, id],
    queryFn: async ({ signal }) => {
      try {
        return await requestEffect(target, id, signal);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

export type RemovalResult = "archived" | "deleted" | "unconfirmed";

/**
 * 삭제 요청이 성공한 뒤 결과를 확인한다. 확인창을 연 사이 연결된 기록이 생기면 예고와 다르게 끝날 수 있다.
 * 앞서 이 조회에 답한 서버에만 쓴다. 그때의 404는 영구 삭제를 뜻한다.
 */
export async function confirmRemoval(target: DeletionTarget, id: number): Promise<RemovalResult> {
  try {
    const after = await requestEffect(target, id);
    return after.effect === "ALREADY_ARCHIVED" ? "archived" : "unconfirmed";
  } catch (error) {
    return error instanceof ApiError && error.status === 404 ? "deleted" : "unconfirmed";
  }
}
