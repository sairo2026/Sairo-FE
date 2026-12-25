import { z } from "zod";
import { ApiError } from "@/shared/api/api-error";
import { apiFetch } from "@/shared/api/client";
import { noteAddressRateLimit } from "../model/address-rate-limit";

const AddressSearchResponseSchema = z.object({
  available: z.boolean(),
  items: z
    .array(
      z.object({
        roadAddress: z.string().min(1).max(300),
        jibunAddress: z.string().min(1).max(300).nullable(),
      }),
    )
    .max(20),
});

export type AddressSearchResponse = z.infer<typeof AddressSearchResponseSchema>;

export async function searchPropertyAddresses(query: string, signal: AbortSignal) {
  try {
    return await apiFetch("/api/addresses/search", {
      method: "POST",
      body: { query },
      cache: "no-store",
      retry: false,
      signal,
      schema: AddressSearchResponseSchema,
    });
  } catch (caught) {
    // 한도는 입력 중 추천과 검색 대화상자가 함께 쓰므로 어느 쪽의 429든 양쪽이 알아야 한다.
    if (caught instanceof ApiError && caught.status === 429) noteAddressRateLimit(caught);
    throw caught;
  }
}
