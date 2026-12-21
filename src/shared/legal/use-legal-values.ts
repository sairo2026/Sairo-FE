"use client";

import { useQuery } from "@tanstack/react-query";
import { PublicCompanyInfoResponseSchema } from "@/lib/api/contracts/public-site.schema";
import type { PublicCompanyInfoResponse } from "@/lib/api/contracts/public-site.schema";
import { apiFetch } from "@/shared/api/client";
import type { LegalValues } from "./placeholders";

const COMPANY_INFO_QUERY_KEY = ["billing", "company-info"] as const;

export const LegalCompanyInfoSchema = PublicCompanyInfoResponseSchema;
export type LegalCompanyInfo = PublicCompanyInfoResponse;

export function fetchLegalCompanyInfo() {
  return apiFetch("/api/public/company-info", {
    schema: LegalCompanyInfoSchema,
    retry: false,
    skipAuthEvents: true,
  });
}

/**
 * 서버에서 먼저 읽은 회사 정보를 넘기면 서버와 브라우저의 첫 화면이 같아진다. 같은 쿼리를 쓰는 다른 영역(푸터)에
 * 초기값을 주면서 여기에는 주지 않으면 렌더 순서에 따라 첫 렌더가 달라져 하이드레이션 오류가 난다.
 */
export function useLegalCompanyInfo(initialData?: LegalCompanyInfo) {
  return useQuery({
    initialData,
    queryKey: COMPANY_INFO_QUERY_KEY,
    queryFn: fetchLegalCompanyInfo,
    retry: false,
    staleTime: 5 * 60_000,
  });
}

export function buildLegalValues(
  version: string,
  info: LegalCompanyInfo | undefined,
  effectiveDate?: string,
): LegalValues {
  return {
    버전: version,
    시행일: effectiveDate,
    연락처: info?.contactPhone || undefined,
    "지원 이메일": info?.supportEmail || undefined,
    "개인정보 문의 이메일": info?.privacyContact || undefined,
    "운영사 상호": info?.businessName || undefined,
    상호: info?.businessName || undefined,
    대표자: info?.representativeName || undefined,
    사업자등록번호: info?.businessNumber || undefined,
    주소: info?.address || undefined,
    신고번호: info?.ecommerceNotice || undefined,
  };
}
