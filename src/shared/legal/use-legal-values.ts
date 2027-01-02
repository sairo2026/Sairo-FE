"use client";

import { useQuery } from "@tanstack/react-query";
import { PublicCompanyInfoResponseSchema } from "@/lib/api/contracts/public-site.schema";
import type { PublicCompanyInfoResponse } from "@/lib/api/contracts/public-site.schema";
import { apiFetch } from "@/shared/api/client";
import { SITE_URL } from "@/shared/lib/site-metadata";
import { unresolvedPlaceholders } from "./placeholders";
import type { LegalValues } from "./placeholders";

/** 로그인 없이 볼 수 있는 최신 수탁사 목록. 사무소가 문안을 옮겨 붙여도 열리도록 전체 주소로 적는다. */
export const PROVIDER_LIST_URL = `${SITE_URL}/legal/processing-outsourcing`;

const COMPANY_INFO_QUERY_KEY = ["billing", "company-info"] as const;

export const LegalCompanyInfoSchema = PublicCompanyInfoResponseSchema;
export type LegalCompanyInfo = PublicCompanyInfoResponse;

export function fetchLegalCompanyInfo() {
  return apiFetch("/api/public/company-info", {
    schema: LegalCompanyInfoSchema,
    cache: "no-store",
    retry: false,
    skipAuthEvents: true,
  });
}

/**
 * 서버에서 먼저 읽은 회사 정보를 넘기면 서버와 브라우저의 첫 화면이 같아진다. 같은 쿼리를 쓰는 다른 영역(푸터)에
 * 초기값을 주면서 여기에는 주지 않으면 렌더 순서에 따라 첫 렌더가 달라져 하이드레이션 오류가 난다.
 */
export function useLegalCompanyInfo(initialData?: LegalCompanyInfo, fresh = false) {
  return useQuery({
    initialData,
    queryKey: COMPANY_INFO_QUERY_KEY,
    queryFn: fetchLegalCompanyInfo,
    retry: false,
    staleTime: 5 * 60_000,
    ...(fresh
      ? { refetchOnMount: "always" as const, refetchOnWindowFocus: "always" as const }
      : {}),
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
    "위탁업무 목록 링크": PROVIDER_LIST_URL,
  };
}

const COMPANY_VALUE_NAMES: ReadonlySet<string> = new Set([
  "연락처",
  "지원 이메일",
  "개인정보 문의 이메일",
  "운영사 상호",
  "상호",
  "대표자",
  "사업자등록번호",
  "주소",
  "신고번호",
]);

/** 본문에 필요한 회사 정보 가운데 아직 모르는 값이 있는지. 응답을 받았어도 값이 비어 있으면 모르는 것으로 본다. */
export function isMissingCompanyValue(body: string, info: LegalCompanyInfo | undefined): boolean {
  const values = buildLegalValues("", info);
  return unresolvedPlaceholders(body).some(
    (name) => COMPANY_VALUE_NAMES.has(name) && !values[name],
  );
}
