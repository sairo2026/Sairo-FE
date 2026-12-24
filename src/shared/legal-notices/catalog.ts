import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { apiFetch } from "@/shared/api/client";
import { LEGAL_NOTICE_VERSION } from "./notices";
import type { LegalNotice, LegalNoticePath } from "./notices";

/**
 * 서버가 내려주는 법적 고지 카탈로그(GET /api/legal-notices/catalog, 로그인 없이 호출).
 * 서버에 확인을 기록할 때는 카탈로그가 준 항목 코드·버전·내용 해시를 그대로 돌려보낸다.
 * 해시는 클라이언트가 계산하지 않고 문구도 해시와 함께 보내지 않는다.
 */
export const LegalNoticeCatalogItemSchema = z.object({
  routeCode: z.string(),
  itemCode: z.string(),
  version: z.string(),
  title: z.string(),
  body: z.string(),
  confirmText: z.string(),
  confirmationMethod: z.string(),
  contentHash: z.string(),
});
export type LegalNoticeCatalogItem = z.infer<typeof LegalNoticeCatalogItemSchema>;

const LegalNoticeCatalogSchema = z.object({ items: z.array(LegalNoticeCatalogItemSchema) });
export type LegalNoticeCatalog = z.infer<typeof LegalNoticeCatalogSchema>;

export const legalNoticeQueryKeys = {
  catalog: ["legal-notices", "catalog"] as const,
  status: ["legal-notices", "status"] as const,
};

export function fetchLegalNoticeCatalog(signal?: AbortSignal) {
  return apiFetch("/api/legal-notices/catalog", {
    signal,
    schema: LegalNoticeCatalogSchema,
    // 가입 전 비인증 화면에서도 부른다. 세션 만료 전역 처리와 무관한 공개 조회다.
    skipAuthEvents: true,
  });
}

/** 서버가 문구를 5분 캐시로 내려주므로 같은 간격으로 쓴다. */
const CATALOG_STALE_MS = 5 * 60_000;

export function useLegalNoticeCatalog({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: legalNoticeQueryKeys.catalog,
    queryFn: ({ signal }) => fetchLegalNoticeCatalog(signal),
    enabled,
    staleTime: CATALOG_STALE_MS,
  });
}

const CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;

export type CatalogResolution =
  { kind: "ready"; item: LegalNoticeCatalogItem; notice: LegalNotice } | { kind: "mismatch" };

/**
 * 카탈로그 항목을 화면에 쓸 수 있는지 판정한다.
 *
 * - 경로의 항목이 없거나 항목 코드·해시 형식이 이상하면 쓰지 않는다(mismatch).
 * - 서버 문구 버전이 DOCS 확정본(notices.ts)과 같은데 제목·본문·확인 문구가 다르면 쓰지 않는다. 같은 버전의
 *   문구는 같아야 하므로 어느 쪽이 맞는지 알 수 없는 상태이며, 이때는 확인을 막는다(mismatch).
 * - 서버 문구 버전이 더 새 버전이면(DOCS 확정본과 다르면) 서버 카탈로그를 그대로 화면에 쓴다. 사용자가 읽은 문구와
 *   서버에 기록되는 문구·해시가 같은 카탈로그 항목이라 일치한다.
 */
export function resolveCatalogNotice(
  local: LegalNotice,
  catalog: LegalNoticeCatalog | undefined,
): CatalogResolution {
  const item = catalog?.items.find((candidate) => candidate.routeCode === local.path);
  if (!item || item.itemCode !== local.itemCode || !CONTENT_HASH_PATTERN.test(item.contentHash)) {
    return { kind: "mismatch" };
  }
  if (item.version === LEGAL_NOTICE_VERSION) {
    const expectedConfirmText = local.checkLabel ?? item.confirmText;
    if (
      item.title !== local.title ||
      item.body !== local.body ||
      item.confirmText !== expectedConfirmText
    ) {
      return { kind: "mismatch" };
    }
  }
  const notice: LegalNotice = {
    path: local.path as LegalNoticePath,
    itemCode: item.itemCode,
    version: item.version,
    title: item.title,
    body: item.body,
    checkLabel: item.confirmationMethod === "CHECKBOX" ? item.confirmText : undefined,
  };
  return { kind: "ready", item, notice };
}
