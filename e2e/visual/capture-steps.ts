import { expect, type Page } from "@playwright/test";
import { settle } from "../support/app";

const PHONE = "010-1234-5678";
const PASSWORD_PLACEHOLDER = "8~12자 이내의 비밀번호를 입력해 주세요.";
const CONFIRM_PLACEHOLDER = "설정한 비밀번호를 다시 입력해 주세요.";
const BUSINESS_PLACEHOLDER = "중개사무소의 사업자등록번호를 입력해 주세요.";
const AUTHORITY_PLACEHOLDER = "지역 이름(예: 성북)을 입력해 고르거나 직접 입력해 주세요.";
const LICENSE_PLACEHOLDER = "중개사무소의 개설등록번호를 입력해 주세요.";

const EVIDENCE_FILE = {
  name: "증빙.pdf",
  mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.4\n%mock\n"),
};

export async function sendEmailLink(page: Page): Promise<void> {
  await page.getByLabel(/^이름/).fill("김이름");
  await page.getByLabel(/^이메일 인증/).fill("email@email.com");
  await page.getByRole("button", { name: "인증 링크 받기" }).click();
  await page.getByRole("button", { name: "재발송" }).waitFor();
}

export async function sendPhoneCode(page: Page, phone = PHONE): Promise<void> {
  await page.getByLabel(/^휴대폰 번호 인증/).fill(phone);
  await page.getByRole("button", { name: "인증번호 받기" }).click();
  await page.getByLabel(/^인증번호/).waitFor();
}

export async function typePartialCode(page: Page): Promise<void> {
  await page.getByLabel(/^인증번호/).fill("123");
}

export async function verifyPhone(page: Page, phone = PHONE): Promise<void> {
  await sendPhoneCode(page, phone);
  await page.getByLabel(/^인증번호/).fill("123456");
  await page.getByRole("button", { name: "확인", exact: true }).click();
  await page.getByText("인증이 완료되었습니다.").first().waitFor();
  // 이메일 인증 완료 문구가 먼저 잡히므로, 휴대폰 인증이 끝나 인증번호 입력칸이 사라질 때까지 기다린다.
  await page.getByLabel(/^인증번호/).waitFor({ state: "hidden" });
}

/**
 * 메일 링크를 연 것처럼 이메일 인증을 마친 가입 화면으로 다시 연다.
 * 가입 초안은 저장 시각(savedAt)이 없거나 2시간이 지나면 버려지므로, 고정한 모의 시계와 같은 시각을 화면 안에서 읽어 함께 저장한다.
 */
export async function openEmailVerified(page: Page): Promise<void> {
  await page.evaluate(() =>
    window.localStorage.setItem(
      "sairo.signup.draft",
      JSON.stringify({
        name: "김이름",
        email: "email@email.com",
        phone: "",
        savedAt: new Date().getTime(),
      }),
    ),
  );
  await page.goto("/signup/verify-email?token=valid-token-0000000000");
  await settle(page);
}

export async function emailAndPhoneVerified(page: Page): Promise<void> {
  await openEmailVerified(page);
  await verifyPhone(page);
}

export async function agreeAllTerms(page: Page): Promise<void> {
  const checkbox = page.getByRole("checkbox", { name: /필수 약관 전체 동의/ });
  await expect(checkbox).toBeEnabled();
  await checkbox.check();
  await expect(checkbox).toBeChecked();
}

/** 법적 고지 확인 체크박스(기본 해제). 확인 전에는 다음 단계 버튼이 비활성이다. */
export async function confirmLegalNotice(
  page: Page,
  label: string = "위 내용을 확인했습니다.",
): Promise<void> {
  const checkbox = page.getByRole("checkbox", { name: label });
  // 체크박스는 서버 카탈로그를 받은 뒤에야 활성화된다.
  await expect(checkbox).toBeEnabled();
  await checkbox.check({ force: true });
}

export async function openTermsPopup(page: Page): Promise<void> {
  await page
    .getByRole("button", { name: /전문 보기/ })
    .first()
    .click();
}

export async function toPasswordStep(page: Page): Promise<void> {
  await emailAndPhoneVerified(page);
  await agreeAllTerms(page);
  await confirmLegalNotice(page);
  await page.getByRole("button", { name: "다음", exact: true }).click();
  await page.getByPlaceholder(PASSWORD_PLACEHOLDER).waitFor();
}

async function submitPasswords(page: Page, password: string, confirm: string): Promise<void> {
  await toPasswordStep(page);
  await page.getByPlaceholder(PASSWORD_PLACEHOLDER).fill(password);
  await page.getByPlaceholder(CONFIRM_PLACEHOLDER).fill(confirm);
  await page.getByRole("button", { name: "회원가입하기" }).click();
}

export const passwordMismatch = (page: Page) => submitPasswords(page, "abcd1234!x", "different1!");
export const passwordTooShort = (page: Page) => submitPasswords(page, "abc12", "abc12");

export async function kakaoDuplicate(page: Page): Promise<void> {
  await verifyPhone(page, "010-1111-1111");
  await agreeAllTerms(page);
  await confirmLegalNotice(page);
  await page.getByRole("button", { name: "회원가입하기" }).click();
  await page.getByText("이미 가입된 계정이 있습니다").waitFor();
}

export async function wrongPasswordLogin(page: Page): Promise<void> {
  await page.getByPlaceholder("이메일 주소를 입력해 주세요.").fill("agent@example.com");
  await page.getByPlaceholder("비밀번호를 입력해 주세요.").fill("wrong-password-1");
  await page.getByRole("button", { name: "로그인하기", exact: true }).click();
  await page.getByText("남은 시도 4회").waitFor();
}

export async function lockedLogin(page: Page): Promise<void> {
  await page.getByPlaceholder("이메일 주소를 입력해 주세요.").fill("agent@example.com");
  await page.getByPlaceholder("비밀번호를 입력해 주세요.").fill("wrong-password-1");
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const response = page.waitForResponse("**/api/auth/login");
    await page.getByRole("button", { name: "로그인하기", exact: true }).click();
    await response;
  }
  await page.getByRole("timer").waitFor();
}

export async function forgotPasswordSent(page: Page): Promise<void> {
  await page.getByPlaceholder("email@email.com").fill("email@email.com");
  await page.getByRole("button", { name: "재설정 링크 받기" }).click();
  await page.getByRole("button", { name: "재발송" }).waitFor();
}

export async function searchJoinOffice(page: Page): Promise<void> {
  await page.getByPlaceholder("000-00-00000").fill("1234567890");
  await page.getByRole("button", { name: "검색", exact: true }).click();
  await page
    .getByRole("button", { name: /참여 신청/ })
    .first()
    .waitFor();
}

export async function openJoinForm(page: Page): Promise<void> {
  await searchJoinOffice(page);
  await page
    .getByRole("button", { name: /참여 신청/ })
    .first()
    .click();
  await page.getByRole("button", { name: "참여 요청", exact: true }).waitFor();
}

export async function joinRequested(page: Page): Promise<void> {
  await openJoinForm(page);
  await confirmLegalNotice(page);
  await page.getByRole("button", { name: "참여 요청", exact: true }).click();
  await page.getByRole("dialog").waitFor();
}

export async function fillRegisterLookup(page: Page): Promise<void> {
  await page.getByPlaceholder(BUSINESS_PLACEHOLDER).fill("1234567891");
  await page.getByPlaceholder(AUTHORITY_PLACEHOLDER).fill("서울특별시 종로구");
  await page.getByPlaceholder(LICENSE_PLACEHOLDER).fill("11110-2026-00002");
}

export async function toRegisterDetails(page: Page): Promise<void> {
  await fillRegisterLookup(page);
  await page.getByRole("button", { name: "다음", exact: true }).click();
  await page.getByPlaceholder("예시: 김땡땡사무소").waitFor();
}

export async function fillRegisterDetails(page: Page): Promise<void> {
  await toRegisterDetails(page);
  await page.getByPlaceholder("예시: 김땡땡사무소").fill("김땡땡사무소");
  await page.getByPlaceholder("예시: 김땡땡", { exact: true }).fill("김땡땡");
  await page.getByPlaceholder("예시: 010-0000-0000").fill("01058153333");
  await page.getByPlaceholder("예시: 서울시 땡땡구 땡땡동").fill("서울시 땡땡구 땡땡동");
  // 입력 후 화면은 다음 단계로 넘어갈 수 있는 상태를 보여 주므로 사무소 대표 확인도 체크해 둔다.
  await confirmLegalNotice(page, "사무소 대표로서 위 내용을 확인했습니다.");
}

export async function attachEvidence(page: Page): Promise<void> {
  // 증빙 화면을 주소로 바로 열면 방금 만든 신청이 아니므로 사무소 대표 안내를 다시 확인해야 등록할 수 있다.
  await confirmLegalNotice(page, "사무소 대표로서 위 내용을 확인했습니다.");
  const inputs = page.locator('input[type="file"]');
  const count = await inputs.count();
  for (let index = 0; index < count; index += 1) {
    await inputs.nth(index).setInputFiles(EVIDENCE_FILE);
  }
}

export async function submitEvidence(page: Page): Promise<void> {
  await attachEvidence(page);
  await page.getByRole("button", { name: "등록", exact: true }).click();
  await page.waitForURL(/\/office\/review/);
  await settle(page);
}

export async function duplicatePropertyDialog(page: Page): Promise<void> {
  await page.getByLabel(/^매물 주소/).fill("서울특별시 성북구 정릉로 77");
  await page.getByLabel(/^매물명/).fill("중복 확인 매물");
  await page.getByLabel(/^건물 카테고리/).selectOption({ label: "아파트" });
  await page.getByRole("button", { name: "임시저장" }).click();
  await page.getByRole("dialog").waitFor();
}

export async function openArchiveDialog(page: Page): Promise<void> {
  await page.getByLabel("더보기", { exact: true }).click();
  await page.getByRole("button", { name: "매물 보관", exact: true }).click();
}

export async function archiveCompleted(page: Page): Promise<void> {
  await openArchiveDialog(page);
  await page.getByRole("dialog").getByRole("button", { name: "보관", exact: true }).click();
  await page.getByRole("dialog", { name: "매물 보관이 완료되었습니다." }).waitFor();
}

export async function selectAllProperties(page: Page): Promise<void> {
  await page.getByRole("link", { name: "국민대 앞 아파트" }).waitFor();
  await page.getByLabel("전체 선택").check();
}

export async function phoneCodeSent(page: Page): Promise<void> {
  await sendEmailLink(page);
  await sendPhoneCode(page);
}

export async function phoneCodeTyping(page: Page): Promise<void> {
  await phoneCodeSent(page);
  await typePartialCode(page);
}

/**
 * 참여 요청 승인 화면(/members/requests)용 합성 목록.
 * 모의 서버의 기본 데이터에는 대기 중인 직원 참여 요청이 없어, 이 캡처에서만 화면 안 fetch를 가로채 대기 행 둘을 채운다.
 * 화면이 열리기 전에 적용해야 한다.
 */
export async function seedPendingJoinRequests(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    const base = {
      status: "PENDING",
      approvedAt: null,
      requestSource: "REQUEST",
      expiresAt: "2026-12-10T09:00:00+09:00",
      invitationAcceptedAt: null,
      employmentReportConfirmed: null,
      trainingConfirmed: null,
      billable: false,
      officeId: 12,
      createdAt: "2026-11-10T09:00:00+09:00",
      updatedAt: "2026-11-10T09:00:00+09:00",
      version: 1,
    };
    const items = [
      {
        ...base,
        membershipId: 51,
        userId: 151,
        displayName: "최직원",
        role: "AGENT",
        qualificationNumber: "자격-51",
      },
      {
        ...base,
        membershipId: 52,
        userId: 152,
        displayName: "정보조",
        role: "DEPUTY",
        qualificationNumber: null,
      },
    ];
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      const method = (
        init?.method ?? (input instanceof Request ? input.method : "GET")
      ).toUpperCase();
      if (
        method === "GET" &&
        url.pathname === "/api/offices/current/memberships" &&
        url.searchParams.get("status") === "PENDING"
      ) {
        return Promise.resolve(
          Response.json({ items, page: 0, size: 25, totalElements: items.length }),
        );
      }
      return originalFetch(input, init);
    };
  });
}

export async function pendingRequestsListed(page: Page): Promise<void> {
  const table = page.getByRole("table", { name: "승인 대기 목록" });
  const rows = table.getByRole("row").filter({ has: page.getByRole("cell") });
  await expect(rows).toHaveCount(2);
  // 버튼은 표 전체가 아니라 이름 칸이 있는 각 행 안에서만 찾는다. 행마다 승인·거절 버튼 둘뿐이어야 한다.
  const expected = [
    { name: "최직원", index: 0 },
    { name: "정보조", index: 1 },
  ];
  for (const { name, index } of expected) {
    const row = rows.filter({ has: page.getByRole("cell", { name, exact: true }) });
    await expect(row).toHaveCount(1);
    await expect(rows.nth(index)).toContainText(name);
    await expect(row.getByRole("cell", { name: "참여 요청", exact: true })).toHaveCount(1);
    await expect(row.getByRole("button")).toHaveCount(2);
    const approve = row.getByRole("button", { name: `${name} 승인`, exact: true });
    const reject = row.getByRole("button", { name: `${name} 거절`, exact: true });
    await expect(approve).toHaveCount(1);
    await expect(reject).toHaveCount(1);
    await expect(approve).toBeEnabled();
    await expect(reject).toBeEnabled();
  }
  await expect(page.getByRole("button", { name: /승인$|거절$/ })).toHaveCount(4);
}

const APPROVE_NOTICE_BODY =
  "승인하면 이 직원은 사무소의 고객·매물 정보를 이용할 수 있고 사무소 등록 정보도 볼 수 있습니다. 직원의 자격, 고용 신고, 업무 범위를 관리할 책임은 사무소에 있으며 사이로는 이를 확인하지 않습니다.";
const ROLE_CHANGE_NOTICE_BODY =
  "사이로의 계정 역할이 대표와 직원 두 가지로 단순해졌습니다. 기존에 입력된 자격·고용 관련 기록은 삭제되지 않으며 대표만 볼 수 있습니다. 사이로의 계정 역할은 소프트웨어 이용 권한이며 법적 자격이나 중개행위 권한과 별개입니다.";

type WatchedRequest = { method: string; url: string };

const watchedRequests = new WeakMap<Page, WatchedRequest[]>();

/**
 * 화면을 열기 전(goto 전)에 등록해 스텝이 끝난 뒤(캡처 이후)까지 유지하는 요청 기록.
 * 승인·확인 같은 쓰기 요청이 실제로 나갔는지는 캡처 뒤 마지막 단언에서 판정한다.
 */
function watchRequests(page: Page): void {
  const seen: WatchedRequest[] = [];
  watchedRequests.set(page, seen);
  page.on("request", (request) => {
    seen.push({ method: request.method(), url: request.url() });
  });
}

function watched(page: Page): WatchedRequest[] {
  const seen = watchedRequests.get(page);
  if (!seen)
    throw new Error(
      "요청 기록이 등록되지 않았습니다. prepare에서 watchRequests를 먼저 호출하세요.",
    );
  return seen;
}

/** 기록이 실제로 동작하는지(카탈로그 조회가 잡히는지) 확인한 뒤 해당 쓰기 요청이 없음을 단언한다. */
function expectNoWrites(page: Page, pattern: RegExp): void {
  const seen = watched(page);
  // 기록 장치가 비어 있어서 통과하는 일이 없도록, 이 화면이 받는 법적 고지 카탈로그 조회가 잡혔는지 먼저 본다.
  expect(
    seen.some(
      (item) =>
        item.method === "GET" && new URL(item.url).pathname === "/api/legal-notices/catalog",
    ),
  ).toBe(true);
  expect(seen.filter((item) => item.method !== "GET" && pattern.test(item.url))).toEqual([]);
}

const APPROVE_REQUEST_PATTERN = /\/memberships\/\d+\/approve/;
const CONFIRM_REQUEST_PATTERN = /\/api\/legal-notices\/confirmations/;
const APPROVE_DIALOG_NAME = "최직원님의 참여를 승인합니다.";

/** ⑤ 승인 대화상자 캡처의 준비: 합성 참여 요청을 채우고, 화면을 열기 전부터 요청 기록을 시작한다. */
export async function prepareApproveDialog(page: Page): Promise<void> {
  await seedPendingJoinRequests(page);
  watchRequests(page);
}

/**
 * ⑤ 대표의 직원 승인 대화상자를 '최직원' 행에서 열어 체크 전 상태를 확인한다(체크 전에는 승인 버튼이 비활성).
 * 승인 요청은 보내지 않는다.
 */
export async function approveDialogBeforeCheck(page: Page): Promise<void> {
  await pendingRequestsListed(page);
  await page.getByRole("button", { name: "최직원 승인", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: APPROVE_DIALOG_NAME, exact: true });
  await expect(dialog).toBeVisible();
  const notice = dialog.getByRole("group", { name: "직원 승인 안내", exact: true });
  await expect(notice).toHaveCount(1);
  // 본문 전문과 정확히 일치하는 요소여야 한다(앞뒤에 문구가 더 붙으면 실패).
  await expect(notice.getByText(APPROVE_NOTICE_BODY, { exact: true })).toHaveCount(1);
  const checkbox = dialog.getByRole("checkbox", { name: "위 내용을 확인했습니다.", exact: true });
  // 체크박스는 서버 카탈로그를 받은 뒤에야 활성화되고, 늘 해제된 채로 시작한다.
  await expect(checkbox).toBeEnabled();
  await expect(checkbox).not.toBeChecked();
  await expect(dialog.getByRole("button", { name: "승인", exact: true })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "취소", exact: true })).toBeEnabled();
}

/** ⑤ 승인 대화상자에서 확인 체크박스를 체크한 상태(승인 버튼 활성). 승인은 누르지 않고 멈춘다. */
export async function approveDialogChecked(page: Page): Promise<void> {
  await approveDialogBeforeCheck(page);
  const dialog = page.getByRole("dialog", { name: APPROVE_DIALOG_NAME, exact: true });
  await confirmLegalNotice(page, "위 내용을 확인했습니다.");
  await expect(
    dialog.getByRole("checkbox", { name: "위 내용을 확인했습니다.", exact: true }),
  ).toBeChecked();
  await expect(dialog.getByRole("button", { name: "승인", exact: true })).toBeEnabled();
}

/**
 * ⑤ 캡처 뒤 마무리: '취소'로 대화상자를 닫고, 진입부터 지금까지 승인 요청이 한 번도 나가지 않았음을 단언한다.
 * 닫은 뒤에도 승인 요청이 늦게 나가지 않는지 잠시 기다린 뒤 본다.
 */
export async function approveDialogClosedWithoutApproval(page: Page): Promise<void> {
  const dialog = page.getByRole("dialog", { name: APPROVE_DIALOG_NAME, exact: true });
  await dialog.getByRole("button", { name: "취소", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "최직원 승인", exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  expectNoWrites(page, APPROVE_REQUEST_PATTERN);
}

/**
 * ⑥ 기존 이용자 변경 고지가 뜨도록 화면 안 fetch를 가로채 법적 고지 상태를 '확인 대기'로 바꾼다.
 * 모의 서버 상태는 브라우저 번들 안에 있어 시험에서 바꿀 수 없다. 화면이 열리기 전에 적용해야 한다.
 */
export async function seedLegalNoticePending(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      const method = (
        init?.method ?? (input instanceof Request ? input.method : "GET")
      ).toUpperCase();
      if (method === "GET" && url.pathname === "/api/legal-notices/status") {
        return Promise.resolve(Response.json({ legalNoticePending: true, routes: [] }));
      }
      return originalFetch(input, init);
    };
  });
}

/** ⑥ 캡처의 준비: 법적 고지 상태를 '확인 대기'로 바꾸고, 화면을 열기 전부터 요청 기록을 시작한다. */
export async function prepareRoleChangeNotice(page: Page): Promise<void> {
  await seedLegalNoticePending(page);
  watchRequests(page);
}

/** ⑥ '계정 역할 변경 안내' 대화상자(체크박스 없이 확인 버튼 하나). 확인은 누르지 않고 멈춘다. */
export async function roleChangeNoticeShown(page: Page): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "계정 역할 변경 안내", exact: true });
  await expect(dialog).toBeVisible();
  // 본문 전문과 정확히 일치하는 요소여야 한다(앞뒤에 문구가 더 붙으면 실패).
  await expect(dialog.getByText(ROLE_CHANGE_NOTICE_BODY, { exact: true })).toHaveCount(1);
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "확인", exact: true })).toBeEnabled();
  // 문구를 정상으로 받은 상태에서는 '나중에 다시 확인'이나 오류 안내가 없다.
  await expect(dialog.getByRole("button", { name: "나중에 다시 확인", exact: true })).toHaveCount(
    0,
  );
  await expect(dialog.getByRole("alert")).toHaveCount(0);
}

/** ⑥ 캡처 뒤 마무리: 확인 버튼을 누르지 않은 채, 진입부터 지금까지 확인 요청이 한 번도 나가지 않았음을 단언한다. */
export async function roleChangeNoticeNotConfirmed(page: Page): Promise<void> {
  await expect(
    page.getByRole("dialog", { name: "계정 역할 변경 안내", exact: true }),
  ).toBeVisible();
  await page.waitForTimeout(500);
  expectNoWrites(page, CONFIRM_REQUEST_PATTERN);
}

/** 참여 요청 완료 팝업에서 '확인'을 눌러 '승인 대기' 상태 화면으로 넘어간 모습이다. */
export async function joinRequestConfirmed(page: Page): Promise<void> {
  await joinRequested(page);
  await page.getByRole("dialog").getByRole("button", { name: "확인", exact: true }).click();
  await page.waitForURL(/\/office\/membership/);
  await page.getByText("대표의 승인을 기다리고 있습니다.").waitFor();
  await settle(page);
}

export async function accessNoticeShown(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/access(?:\?|$)/);
  await page.getByText("대표의 이용 시작을 기다리고 있습니다").first().waitFor();
}
