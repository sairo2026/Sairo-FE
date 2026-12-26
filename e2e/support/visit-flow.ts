import { expect, type Page } from "@playwright/test";
import { callMockApi, clientNavigate, expireQueryCache } from "./scenario";

/** 모의 API가 시작 때 가지고 있는 대표 승인자 링크(출입승인 7001). */
export const APPROVER_LINK = "/approver/NzAwMToxNzYyNzM2NDAwMDAw.approver-token-primary-0001";
export const APPROVER_TOKEN = "NzAwMToxNzYyNzM2NDAwMDAw.approver-token-primary-0001";
export const NOTICE_VERSION = "2026-11";

/**
 * 번호 인증 계정(승인자 OTP)은 서버가 휴대폰 인증을 쓸 때만 안내된다. 모의 API는 기본이 꺼짐이라
 * 계정 화면을 시험하는 쪽에서 문서를 열기 전에 켠다(문서를 새로 열어도 저장소 값으로 다시 켜진다).
 */
export async function enableApproverPhoneAccount(page: Page): Promise<void> {
  await page.addInitScript(() =>
    window.localStorage.setItem("sairo-mock-phone-verification", "required"),
  );
}

function escapeForRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 방문 조율 만들기의 고객 검색칸에 입력해 후보 가운데 이름이 맞는 첫 고객을 고른다.
 * 검색어는 두 글자 이상이어야 서버에 묻는다(기본은 이름 전체).
 */
export async function pickVisitCustomer(page: Page, name: string, keyword: string = name) {
  await page.getByRole("combobox", { name: "고객 검색" }).fill(keyword);
  await page
    .getByRole("option", { name: new RegExp(escapeForRegExp(name)) })
    .first()
    .click();
}

/** 방문 조율 만들기의 매물 검색칸에 입력해 이름이 맞는 매물을 후보로 담는다. 목록은 열려 있어 이어서 더 담을 수 있다. */
export async function pickVisitCandidate(page: Page, name: string, keyword: string = name) {
  await page.getByRole("combobox", { name: "매물 검색" }).fill(keyword);
  await page
    .getByRole("option", { name: new RegExp(escapeForRegExp(name)) })
    .first()
    .click();
}

export type CoordinationDetail = {
  coordinationId: number;
  status: string;
  version: number;
  candidateProperties: Array<{
    candidatePropertyId: number;
    propertyId: number;
    crossOffice: boolean;
    grantState: string | null;
    applicableSlots: Array<{ startsAt: string; endsAt: string }>;
  }>;
  scheduleItems: Array<{
    itemId: number;
    candidatePropertyId: number;
    result: string;
    state: string;
    scheduledStartAt: string;
  }>;
};

export type RequestRow = {
  requestId: number;
  crossOffice: boolean;
  accessGrantId: number | null;
  candidatePropertyId: number;
  status: string;
  statusReason: string | null;
  requestKind: string;
  version: number;
};

export async function detailOf(page: Page, coordinationId = 801): Promise<CoordinationDetail> {
  const result = await callMockApi(page, "GET", `/api/visit-coordinations/${coordinationId}`);
  expect(result.status).toBe(200);
  return result.body as CoordinationDetail;
}

export async function requestsOf(page: Page, coordinationId = 801): Promise<RequestRow[]> {
  const result = await callMockApi(
    page,
    "GET",
    `/api/visit-coordinations/${coordinationId}/visit-requests`,
  );
  expect(result.status).toBe(200);
  return (result.body as { items: RequestRow[] }).items;
}

export async function noticesOf(
  page: Page,
): Promise<Array<{ requestId: number; noticeType: string }>> {
  const result = await callMockApi(page, "GET", "/api/visit-request-notices");
  return (result.body as { items: Array<{ requestId: number; noticeType: string }> }).items;
}

/** 매물에 대표 승인자 출입승인과 목요일 오전 방문 조건을 중개사 대리 입력으로 만들고 승인자 링크 주소를 돌려준다. */
export async function prepareApprover(
  page: Page,
  propertyId: number,
  values: { name: string; phone: string; validFrom: string },
): Promise<string> {
  const created = await callMockApi(
    page,
    "POST",
    `/api/properties/${propertyId}/access-approvals`,
    {
      approverType: "OCCUPANT",
      approverName: values.name,
      approverPhone: values.phone,
      validFrom: values.validFrom,
      validUntil: "2026-12-31T18:00:00+09:00",
      source: "DIRECT",
    },
  );
  expect(created.status).toBe(201);
  const approvalId = (created.body as { approvalId: number }).approvalId;
  const base = `/api/properties/${propertyId}/access-approvals/${approvalId}`;
  const condition = await callMockApi(page, "PUT", `${base}/approver-conditions/proxy`, {
    appliesFrom: "2026-11-10T00:00:00+09:00",
    appliesUntil: "2026-12-31T23:59:59+09:00",
    windows: [
      {
        windowType: "WEEKDAY",
        weekday: 4,
        windowDate: null,
        startsTime: "10:00",
        endsTime: "12:00",
        isException: false,
      },
    ],
    impactAcknowledged: false,
  });
  expect(condition.status).toBe(200);
  const link = await callMockApi(page, "POST", `${base}/approver-property-link`);
  expect(link.status).toBe(201);
  return `/approver/${(link.body as { token: string }).token}`;
}

/** 승인자 링크에서 신청이 들어온 탭을 열어 지정한 중개사의 신청을 선택한다. */
export async function selectOnApproverLink(
  page: Page,
  link: string,
  broker: string,
  tab: "신청 비교·선택" | "확정 일정" = "신청 비교·선택",
): Promise<void> {
  await clientNavigate(page, link);
  await page.getByRole("tab", { name: tab }).click();
  await page
    .getByRole("button", { name: `${broker} 신청 선택` })
    .first()
    .click();
  await page
    .getByRole("dialog", { name: "이 신청을 선택하시겠습니까" })
    .getByRole("button", { name: "선택하기" })
    .click();
  await expect(page.getByText(/선택한 신청이 확정되었습니다/)).toBeVisible();
  await expireQueryCache(page);
}

/** 승인자 링크의 선택 API를 직접 부른다. 승인자 화면에서 한 선택과 같은 요청이다. */
export async function selectByApi(
  page: Page,
  requestId: number,
  version: number,
  comparedRequestIds: number[],
  token: string = APPROVER_TOKEN,
) {
  return callMockApi(
    page,
    "POST",
    `/api/public/approver-property-links/access/visit-requests/${requestId}/select`,
    { token, payload: { comparedRequestIds, acknowledgedNoticeVersion: NOTICE_VERSION } },
    { "If-Match": String(version) },
  );
}

/** 조율의 일정을 저장하고 계산된 구간으로 신청 API를 불러 신청을 낸다. 낸 신청 번호를 돌려준다. */
export async function submitCalculatedRequest(
  page: Page,
  coordinationId: number,
  candidatePropertyId: number,
): Promise<number> {
  const slot = (await detailOf(page, coordinationId)).candidateProperties.find(
    (candidate) => candidate.candidatePropertyId === candidatePropertyId,
  )?.applicableSlots[0];
  if (!slot) throw new Error("신청 가능 구간이 없습니다.");
  const submitted = await callMockApi(
    page,
    "POST",
    `/api/visit-coordinations/${coordinationId}/visit-requests`,
    {
      candidatePropertyId,
      requestedStartAt: slot.startsAt,
      requestedEndAt: slot.endsAt,
      expectedDurationMinutes: 30,
    },
  );
  expect(submitted.status, JSON.stringify(submitted.body)).toBe(201);
  return (submitted.body as { requestId: number }).requestId;
}

/**
 * 같은 고객 링크 흐름으로 새 조율을 만든다. 고객이 가능한 시간을 내면 일정을 구성할 수 있고,
 * 일정을 저장하면 신청 가능 구간이 계산된다. 만든 조율 번호를 돌려준다.
 */
export async function createCoordinationWithTimes(
  page: Page,
  input: {
    customerId: number;
    propertyId: number;
    times?: { startsAt: string; endsAt: string };
  },
): Promise<number> {
  const created = await callMockApi(page, "POST", "/api/visit-coordinations", {
    customerId: input.customerId,
    candidatePropertyIds: [input.propertyId],
    periodStartDate: "2026-11-11",
    periodEndDate: "2026-11-20",
  });
  expect(created.status).toBe(201);
  const coordinationId = (created.body as { coordinationId: number }).coordinationId;
  const link = await callMockApi(
    page,
    "POST",
    `/api/visit-coordinations/${coordinationId}/customer-link`,
  );
  expect(link.status).toBe(201);
  const token = (link.body as { token: string }).token;
  const submitted = await callMockApi(
    page,
    "POST",
    "/api/public/customer-visit-links/access/available-times",
    {
      token: token,
      payload: {
        timeSlots: [
          input.times ?? {
            startsAt: "2026-11-12T10:00:00+09:00",
            endsAt: "2026-11-12T14:00:00+09:00",
          },
        ],
        acknowledgedNoticeVersion: "visit-customer-v1",
      },
    },
  );
  expect(submitted.status).toBe(200);
  const detail = await detailOf(page, coordinationId);
  const schedule = await callMockApi(
    page,
    "PUT",
    `/api/visit-coordinations/${coordinationId}/schedule`,
    {
      items: detail.candidateProperties.map((candidate, index) => ({
        candidatePropertyId: candidate.candidatePropertyId,
        sortOrder: index + 1,
        visitDurationMinutes: 30,
        travelDurationMinutes: 15,
      })),
    },
    { "If-Match": String(detail.version) },
  );
  expect(schedule.status).toBe(200);
  return coordinationId;
}

/** 조율 801을 열어 정릉 상가의 승인자 준비와 일정 저장을 마치고, 국민대 앞 아파트에 화면으로, 정릉 상가에 같은 신청 API로 신청한다. */
export async function submitBothRequests(page: Page): Promise<string> {
  await page.goto("/coordinations/801");
  await expect(page.getByText("조율 가능").first()).toBeVisible();
  const secondLink = await prepareApprover(page, 502, {
    name: "정상가",
    phone: "01055556666",
    validFrom: "2026-11-01T09:00:00+09:00",
  });
  await page.getByRole("button", { name: "일정 저장" }).click();
  await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();

  await page.getByRole("button", { name: "방문 신청", exact: true }).first().click();
  const form = page.locator("form").filter({ hasText: "신청 가능 구간" });
  await form.getByRole("button", { name: / ~ / }).first().click();
  await form.getByRole("button", { name: "방문 신청 제출" }).click();
  await expect(page.getByText(/방문 신청을 제출했습니다/)).toBeVisible();

  await submitCalculatedRequest(page, 801, 8012);
  return secondLink;
}

/** 두 후보 매물의 신청을 승인자가 모두 선택해 조율을 확정 완료로 만든다. */
export async function confirmBothVisits(page: Page): Promise<string> {
  const secondLink = await submitBothRequests(page);
  await selectOnApproverLink(page, APPROVER_LINK, "이중개");
  await selectOnApproverLink(page, secondLink, "이중개");
  await clientNavigate(page, "/coordinations/801");
  await expect(page.getByText("확정 완료").first()).toBeVisible();
  return secondLink;
}

/** 조율의 첫 후보 매물이 가진 첫 신청 가능 구간. */
export function detailSlot(detail: CoordinationDetail): { startsAt: string; endsAt: string } {
  const slot = detail.candidateProperties[0]?.applicableSlots[0];
  if (!slot) throw new Error("신청 가능 구간이 없습니다.");
  return slot;
}

/** 국민대 앞 아파트의 대표 승인자 출입승인 7001로 다른 사무소에 신청을 허용한다. 허용 번호를 돌려준다. */
export async function grantOffice(page: Page, granteeOfficeId: number): Promise<number> {
  const granted = await callMockApi(
    page,
    "POST",
    "/api/properties/501/access-approvals/7001/apply-grants",
    { granteeOfficeId },
  );
  expect(granted.status).toBe(201);
  return (granted.body as { grantId: number }).grantId;
}

/**
 * 허용한 사무소와 허용받은 사무소를 한 화면 세션에서 번갈아 시험하려고 지금 화면을 쓰는 사무소를 바꾼다.
 * 모의 API 전용 처리이며 실제 서버에는 없다.
 */
export async function actAsOffice(page: Page, officeId: number): Promise<void> {
  const switched = await callMockApi(page, "POST", "/api/mock-control/acting-office", { officeId });
  expect(switched.status).toBe(204);
}

/**
 * 인증에 쓸 번호(010-1234-5678)로 출입승인을 등록한다. propertyId가 없으면 propertyName의 새 매물을 만든다.
 * 이 번호로 번호 인증 계정을 만들면 이 출입승인이 연결 제안으로 나온다. 출입승인 번호를 돌려준다.
 */
export async function registerApprovalWithPhone(
  page: Page,
  target: { propertyId: number } | { propertyName: string },
): Promise<number> {
  let propertyId: number;
  if ("propertyId" in target) {
    propertyId = target.propertyId;
  } else {
    const property = await callMockApi(page, "POST", "/api/properties", {
      name: target.propertyName,
      categoryId: 3,
      address: "서울특별시 성북구 보국문로 20",
    });
    expect(property.status).toBe(201);
    propertyId = (property.body as { propertyId: number }).propertyId;
  }
  const created = await callMockApi(
    page,
    "POST",
    `/api/properties/${propertyId}/access-approvals`,
    {
      approverType: "OWNER",
      approverName: "정승인",
      approverPhone: "010-1234-5678",
      validFrom: "2026-11-01T09:00:00+09:00",
      validUntil: "2026-12-31T18:00:00+09:00",
      source: "DIRECT",
    },
  );
  expect(created.status).toBe(201);
  return (created.body as { approvalId: number }).approvalId;
}

/** 승인자 링크에서 번호 인증으로 계정을 만들어 내 매물 모아보기까지 간다. */
export async function createAccountFromLink(page: Page): Promise<void> {
  await clientNavigate(page, APPROVER_LINK);
  const link = page.getByRole("link", { name: "번호 인증 계정 만들기·로그인" });
  const target = new URL((await link.getAttribute("href")) ?? "", page.url());
  expect(target.pathname).toBe("/approver/account/login");
  expect(target.search).toBe("");
  expect(target.hash).not.toBe("");
  expect(await link.getAttribute("referrerpolicy")).toBe("no-referrer");
  // 실제 링크는 문서를 새로 여는 일반 링크라 브라우저 메모리에 있는 모의 API 상태가 처음으로 돌아간다.
  // 앞 단계에서 모의 API에 등록한 출입승인을 유지하려고 같은 주소로 문서 안에서 이동한다.
  // 링크를 실제로 눌러 문서를 새로 여는 흐름은 시나리오 16 첫 시험과 approver-account-fragment.spec.ts가 검사한다.
  await page.evaluate((url) => {
    const router = (window as unknown as { next?: { router?: { push(url: string): void } } }).next
      ?.router;
    if (!router) throw new Error("Next 라우터를 찾을 수 없습니다.");
    router.push(url);
  }, `${target.pathname}${target.hash}`);
  await expect(page.getByRole("heading", { name: "번호 인증으로 계정 만들기" })).toBeVisible();
  await expect(page).toHaveURL(
    (url) => url.pathname === "/approver/account/login" && url.hash === "",
  );
  await page.getByLabel("휴대폰 번호").fill("010-1234-5678");
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await page.getByLabel("인증번호 6자리").fill("123456");
  await page.getByRole("button", { name: "인증하고 계정 만들기" }).click();
  await expect(page.getByRole("heading", { name: "내 매물 모아보기" })).toBeVisible();
}
