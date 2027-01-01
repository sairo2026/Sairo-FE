import type { Page } from "@playwright/test";

export type MockOfficeRole =
  | "OWNER"
  | "AGENT"
  | "DEPUTY"
  | "NEW"
  | "OWNER_OVERDUE"
  | "AGENT_OVERDUE"
  | "DEPUTY_OVERDUE"
  | "OWNER_UNPAID"
  | "AGENT_UNPAID"
  | "OWNER_REVIEW"
  | "AGENT_REVIEW"
  | "OWNER_REVOKED"
  | "OWNER_SUSPENDED"
  | "AGENT_REVOKED"
  | "REMOVED"
  | "RETURN_EXPIRED";

export const MOCK_OPS_ROLES_STORAGE_KEY = "sairo-mock-ops-roles";

/** 운영 콘솔에서 보유 역할을 쉼표 목록으로 줄인다. 첫 화면이 열리기 전에 적용한다. */
export async function useMockOpsRoles(page: Page, roles: readonly string[]): Promise<void> {
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [
    MOCK_OPS_ROLES_STORAGE_KEY,
    roles.join(","),
  ] as const);
}

export const MOCK_TRUSTED_DEVICE_STORAGE_KEY = "sairo-mock-trusted-device";

/** 모의 서버가 신뢰 기기 기능을 켠 것처럼 응답하게 한다. 첫 화면이 열리기 전에 적용한다. */
export async function useMockTrustedDeviceEnabled(page: Page): Promise<void> {
  await page.addInitScript(
    (key) => window.localStorage.setItem(key, "enabled"),
    MOCK_TRUSTED_DEVICE_STORAGE_KEY,
  );
}

export const MOCK_BULK_PROPERTIES_STORAGE_KEY = "sairo-mock-bulk-properties";

/** 모의 서버에 이름이 "검색 후보 01"부터 이어지는 활성 매물을 건수만큼 더한다. 첫 화면이 열리기 전에 적용한다. */
export async function useMockBulkProperties(page: Page, count: number): Promise<void> {
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [
    MOCK_BULK_PROPERTIES_STORAGE_KEY,
    String(count),
  ] as const);
}

export const MOCK_IMPORT_CONTRACTS_STORAGE_KEY = "sairo-mock-import-contracts";

/** 모의 서버가 계약과 매물 거래 조건 가져오기를 지원하는 것처럼 응답하게 한다. 첫 화면이 열리기 전에 적용한다. */
export async function useMockImportContracts(page: Page): Promise<void> {
  await page.addInitScript(
    (key) => window.localStorage.setItem(key, "enabled"),
    MOCK_IMPORT_CONTRACTS_STORAGE_KEY,
  );
}

export const MOCK_IMPORT_SESSIONS_STORAGE_KEY = "sairo-mock-import-sessions";

/** 모의 서버가 여러 파일 묶음과 큰 파일 올리기를 받는 것처럼 응답하게 한다. 첫 화면이 열리기 전에 적용한다. */
export async function useMockImportSessions(page: Page): Promise<void> {
  await page.addInitScript(
    (key) => window.localStorage.setItem(key, "enabled"),
    MOCK_IMPORT_SESSIONS_STORAGE_KEY,
  );
}

export const MOCK_VISIT_EXTRA_STORAGE_KEY = "sairo-mock-visit-extra";

/** 모의 서버가 아직 켜지 않은 방문 기능을 제공하는 것처럼 응답하게 한다. 첫 화면이 열리기 전에 적용한다. */
export async function useMockVisitExtra(
  page: Page,
  features: ReadonlyArray<"staff" | "cobrokerage" | "followup" | "direct" | "notices">,
): Promise<void> {
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [
    MOCK_VISIT_EXTRA_STORAGE_KEY,
    features.join(","),
  ] as const);
}

export const MOCK_BUILDING_PROPERTIES_STORAGE_KEY = "sairo-mock-building-properties";

/** 모의 서버에 같은 건물의 호실 세 건을 더한다. 첫 화면이 열리기 전에 적용한다. */
export async function useMockBuildingProperties(page: Page): Promise<void> {
  await page.addInitScript(
    (key) => window.localStorage.setItem(key, "enabled"),
    MOCK_BUILDING_PROPERTIES_STORAGE_KEY,
  );
}

export const MOCK_WORK_SHARING_STORAGE_KEY = "sairo-mock-work-sharing";

/** 모의 서버가 공유 업무 기능을 제공하게 하고, 대표가 만든 공유 업무 하나를 둔다. 첫 화면이 열리기 전에 적용한다. */
export async function useMockWorkSharing(page: Page, role: "OWNER" | "AGENT"): Promise<void> {
  await page.addInitScript(
    ({ keys, value }) => {
      for (const key of keys) window.localStorage.setItem(key, value);
    },
    { keys: [MOCK_ROLE_STORAGE_KEY, MOCK_WORK_SHARING_STORAGE_KEY], value: role },
  );
}

/** 주소의 조건 이름과 값을 사람이 읽는 글자로 풀어 돌려준다. 공백을 뜻하는 `+`도 공백으로 푼다. */
export function urlSearchText(page: Page): string {
  return [...new URL(page.url()).searchParams].flat().join("\n");
}

export const MOCK_ROLE_STORAGE_KEY = "sairo-mock-office-role";

/** 모의 API가 켜진 빌드에서 첫 화면이 열리기 전에 사무소 역할을 정한다. */
export async function useMockOfficeRole(page: Page, role: MockOfficeRole | null): Promise<void> {
  await page.addInitScript(
    ([key, value]) => {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    },
    [MOCK_ROLE_STORAGE_KEY, role] as const,
  );
}

export const MOCK_OFFICE_EXTRA_STORAGE_KEY = "sairo-mock-office-extra";

/** 모의 서버가 아직 켜지 않은 사무소 기능을 제공하는 것처럼 응답하게 한다. 첫 화면이 열리기 전에 적용한다. */
export async function useMockOfficeExtra(
  page: Page,
  features: ReadonlyArray<
    "notifications" | "contact" | "invitations" | "no-invitations" | "coowners"
  >,
): Promise<void> {
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [
    MOCK_OFFICE_EXTRA_STORAGE_KEY,
    features.join(","),
  ] as const);
}

/** 화면이 자료를 다 불러올 때까지 기다린다. 로딩 표시가 남아 있으면 시간 안에 포기한다. */
export async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await page
    .waitForFunction(() => !document.querySelector('[aria-busy="true"]'), undefined, {
      timeout: 15_000,
    })
    .catch(() => undefined);
  await page.waitForTimeout(300);
}

export const MOCK_WORK_FEATURES_STORAGE_KEY = "sairo-mock-work-features";

/** 모의 서버가 고른 업무 기능만 제공하게 한다. null이면 기능 묶음이 없는 이전 서버처럼 404로 답한다. */
export async function useMockWorkFeatures(
  page: Page,
  features: readonly string[] | null,
): Promise<void> {
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [
    MOCK_WORK_FEATURES_STORAGE_KEY,
    features === null ? "none" : features.join(","),
  ] as const);
}

/** 업무 범위를 좁힌 사무소의 중개사로 본다. 302번 고객을 보기만(view) 또는 수정까지(edit) 공유받은 상태다. */
export async function useMockRecordScope(page: Page, share: "view" | "edit"): Promise<void> {
  await page.addInitScript(
    (value) => window.localStorage.setItem("sairo-mock-record-scope", value),
    share,
  );
}
