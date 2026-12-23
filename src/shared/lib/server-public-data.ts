import { cache } from "react";
import { TermsCatalogResponseSchema } from "@/lib/api/contracts/auth.schema";
import {
  PublicLaunchOfferResponseSchema,
  PublicPricingResponseSchema,
} from "@/lib/api/contracts/billing.schema";
import type { PublicLaunchOffer, PublicPricingResponse } from "@/lib/api/contracts/billing.schema";
import { PublicCompanyInfoResponseSchema } from "@/lib/api/contracts/public-site.schema";
import type { PublicCompanyInfoResponse } from "@/lib/api/contracts/public-site.schema";
import type { ZodType } from "zod";
import { LaunchAvailabilitySchema } from "@/shared/api/launch-availability";

import { effectiveLegalVersion, type LegalDocument } from "@/shared/legal/registry";

const API_TARGET = process.env.API_PROXY_TARGET ?? "http://localhost:8080";
const REVALIDATE_SECONDS = 60;
const TIMEOUT_MS = 3_000;

async function loadPublicJson<T>(
  path: string,
  schema: ZodType<T>,
  { noStore = false, redirect }: { noStore?: boolean; redirect?: RequestRedirect } = {},
): Promise<T | undefined> {
  if (
    process.env.NEXT_PUBLIC_API_MOCKING === "enabled" &&
    process.env.NEXT_PUBLIC_DEMO_MODE === "enabled"
  ) {
    return undefined;
  }
  try {
    const response = await fetch(`${API_TARGET}${path}`, {
      headers: { Accept: "application/json" },
      ...(noStore ? { cache: "no-store" as const } : { next: { revalidate: REVALIDATE_SECONDS } }),
      redirect,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const parsed = schema.safeParse(await response.json());
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

// 타임아웃 신호를 전달하는 fetch는 Next.js의 요청 내 중복 제거 대상이 아니다.
export const loadPublicCompanyInfo = cache((): Promise<PublicCompanyInfoResponse | undefined> =>
  loadPublicJson("/api/public/company-info", PublicCompanyInfoResponseSchema),
);

export function loadPublicPricing(): Promise<PublicPricingResponse | undefined> {
  return loadPublicJson("/api/public/pricing", PublicPricingResponseSchema);
}

export const loadPublicLaunchOffer = cache((): Promise<PublicLaunchOffer | undefined> =>
  loadPublicJson("/api/public/launch-offer", PublicLaunchOfferResponseSchema, { noStore: true }),
);

export const loadPublicLaunchAvailability = cache(() =>
  loadPublicJson("/api/public/launch-availability", LaunchAvailabilitySchema, {
    noStore: true,
    redirect: "error",
  }),
);

const loadCurrentSignupTerms = cache(() =>
  loadPublicJson("/api/terms?context=SIGNUP", TermsCatalogResponseSchema, { noStore: true }),
);

export async function confirmedPublicLegalVersion(document: LegalDocument, asOf: number) {
  const planned = effectiveLegalVersion(document, asOf);
  if (
    document.termsCode !== "TOS" ||
    !document.effectiveAt ||
    planned !== document.version ||
    !document.previous
  ) {
    return planned;
  }

  const response = await loadCurrentSignupTerms();
  const matching = response?.items.find(
    (item) =>
      item.termsCode === document.termsCode &&
      item.version === planned &&
      item.required &&
      !item.reconsentRequired,
  );
  return matching ? planned : document.previous.version;
}
