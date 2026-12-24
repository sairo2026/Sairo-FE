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

/**
 * 화면이 열릴 때마다 카탈로그를 다시 받도록 staleTime을 0으로 둔다. 서버가 300초 캐시로 내려주므로 부담이 작고,
 * 캐시(같은 시점에 여러 화면이 쓰는 요청의 합치기, 이전 값 보관)는 그대로 쓰되 확인은 이번에 받은 값 기준으로만
 * 열린다(`resolveCatalogState`가 재조회 중인 캐시를 믿지 않는다).
 */
export function useLegalNoticeCatalog({
  enabled = true,
  refetchOnMount = true,
}: {
  enabled?: boolean;
  /**
   * false이면 이미 받은 값이 있을 때 마운트만으로는 다시 받지 않는다(값이 없으면 받는다). 호스트가 막 새로 받은
   * 카탈로그를 이어서 쓰는 모달이 같은 요청을 곧바로 되풀이하지 않게 한다.
   */
  refetchOnMount?: boolean;
} = {}) {
  return useQuery({
    queryKey: legalNoticeQueryKeys.catalog,
    queryFn: ({ signal }) => fetchLegalNoticeCatalog(signal),
    enabled,
    staleTime: 0,
    refetchOnMount,
  });
}

/** 버튼 하나로 확인하는 경로(⑥)의 확정 버튼 문구. */
const BUTTON_CONFIRM_TEXT = "확인";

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
  // 체크박스로 받는 경로는 CHECKBOX, 버튼 하나로 받는 경로(⑥)는 BUTTON이어야 한다. 방식이 다르면 사용자가 하는
  // 확인의 의미가 달라지므로 쓰지 않는다.
  if (item.confirmationMethod !== (local.checkLabel ? "CHECKBOX" : "BUTTON")) {
    return { kind: "mismatch" };
  }
  if (item.version === LEGAL_NOTICE_VERSION) {
    const expectedConfirmText = local.checkLabel ?? BUTTON_CONFIRM_TEXT;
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

export type CatalogNoticeState = "loading" | "error" | "mismatch" | "ready";

/**
 * 카탈로그 조회 결과를 확인 가능 여부로 바꾼다. 캐시에 값이 남아 있어도 최신 상태를 먼저 본다(fail closed).
 *
 * 1. 다시 받는 중이고 캐시가 오래됐거나(무효 처리 포함) 직전 조회가 실패했거나 값이 없으면 loading
 * 2. 조회가 실패한 상태이면 캐시된 이전 값이 있어도 error
 * 3. 값이 있으면 DOCS 확정본과 대조해 mismatch 또는 ready
 *
 * 그래서 문구가 바뀌었다는 409 뒤에 재조회가 끝나기 전·실패한 뒤에는 이전 문구로 다시 확인할 수 없다.
 */
export function resolveCatalogState(
  local: LegalNotice,
  catalog: Pick<
    ReturnType<typeof useLegalNoticeCatalog>,
    "data" | "isError" | "isFetching" | "isStale"
  >,
): { state: CatalogNoticeState; ready: Extract<CatalogResolution, { kind: "ready" }> | null } {
  if (catalog.isFetching && (catalog.isError || catalog.isStale || !catalog.data)) {
    return { state: "loading", ready: null };
  }
  if (catalog.isError) return { state: "error", ready: null };
  if (!catalog.data) return { state: "loading", ready: null };
  const resolution = resolveCatalogNotice(local, catalog.data);
  return resolution.kind === "ready"
    ? { state: "ready", ready: resolution }
    : { state: "mismatch", ready: null };
}
