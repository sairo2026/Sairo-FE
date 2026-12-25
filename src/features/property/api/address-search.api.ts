import { z } from "zod";
import { apiFetch } from "@/shared/api/client";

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

export function searchPropertyAddresses(query: string, signal: AbortSignal) {
  return apiFetch("/api/addresses/search", {
    method: "POST",
    body: { query },
    cache: "no-store",
    retry: false,
    signal,
    schema: AddressSearchResponseSchema,
  });
}
