import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./support/test";
import {
  forceCheck,
  openPublicPage,
  pageApi,
  pickVisitCandidate,
  pickVisitCustomer,
} from "./support/flows";
import { createCustomer, createProperty, seoulDate } from "./support/followup";
import { ensureWorld, loginAs, type JourneyWorld } from "./support/journey-world";

// 로그인하지 않은 고객, 소유자, 점유자가 받은 링크로 실제 서버에서 방문을 정한다.
// 각자 자기 링크의 일만 할 수 있고, 다른 매물의 승인자나 고객 링크로는 남의 신청을 보거나 고를 수 없다.

test.describe.configure({ mode: "serial", timeout: 420_000 });
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

const RUN = Date.now().toString(36).slice(-5);
const OWNER_PROPERTY = `소유자승인매물${RUN}`;
const OCCUPANT_PROPERTY = `점유자승인매물${RUN}`;
const CHOSEN = `선택될고객${RUN}`;
const LATE = `마감될고객${RUN}`;
const APPROVER_ACCESS = "/api/public/approver-property-links/access";
const CUSTOMER_ACCESS = "/api/public/customer-visit-links/access";

type Link = { path: string; token: string };
type Compared = {
  items: { requestId: number; version: number }[];
  privacyNotice: { noticeVersion: string; consent?: { copyVersion: string } | null };
};

let world: JourneyWorld;
let serial = 0;

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

const phone = () =>
  `0106${String(Date.now()).slice(-5)}${String((serial += 1)).padStart(2, "0")}`.slice(0, 11);

function linkOf(value: string): Link {
  const url = new URL(value);
  const token = url.hash.slice(1) || url.pathname.split("/").at(-1) || "";
  expect(token.length, "발급된 링크의 토큰").toBeGreaterThan(20);
  return { path: url.pathname + url.hash, token };
}

function dateChip(offsetDays: number): string {
  const [year = 0, month = 1, day = 1] = seoulDate(offsetDays).split("-").map(Number);
  const weekday = ["일", "월", "화", "수", "목", "금", "토"][
    new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  ];
  return `${month}월 ${day}일 (${weekday})`;
}

async function issueApprover(page: Page, propertyPath: string, type: string): Promise<Link> {
  await page.goto(`${propertyPath}/access-approvals`);
  await page.getByRole("button", { name: "+ 출입승인 등록" }).click();
  const dialog = page.getByRole("dialog", { name: "출입승인 등록" });
  await dialog.getByLabel("승인자 유형").selectOption({ label: type });
  await dialog.getByLabel("승인자 이름").fill(`${type}${RUN}`);
  await dialog.getByLabel("승인자 연락처").fill(phone());
  await dialog.getByLabel("승인 시작일").fill(seoulDate(-1));
  await dialog.getByLabel("승인 종료일").fill("2099-12-31");
  await dialog.getByRole("button", { name: "등록", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(type, { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "링크 발급" }).click();
  const issued = page.getByRole("dialog", { name: "승인자 링크" });
  const link = linkOf(await issued.getByLabel("발급된 링크").inputValue());
  await issued.getByRole("button", { name: "닫기" }).first().click();
  return link;
}

async function onPublicPage<T>(browser: Browser, work: (page: Page) => Promise<T>): Promise<T> {
  const { context, page } = await openPublicPage(browser);
  try {
    return await work(page);
  } finally {
    await context.close();
  }
}

/** 서버가 비회원 필수 동의를 받으면 체크하기 전에는 보낼 수 없어야 한다. 받지 않는 서버에는 체크칸이 없다. */
async function agreeIfRequired(page: Page, submit: string) {
  const agreement = page
    .getByRole("region", { name: "개인정보 수집·이용 동의", exact: true })
    .getByRole("checkbox");
  const button = page.getByRole("button", { name: submit });
  await expect(button).toBeVisible();
  const isRequired = (await agreement.count()) > 0;
  console.log(`SAIRO-EVIDENCE LINK ${submit} 필수 동의 ${isRequired}`);
  if (!isRequired) return;
  await expect(agreement).not.toBeChecked();
  await expect(button).toBeDisabled();
  await forceCheck(agreement);
  await expect(button).toBeEnabled();
}

async function saveConditions(browser: Browser, link: Link) {
  await onPublicPage(browser, async (page) => {
    await page.goto(link.path);
    await expect(page.getByRole("tab", { name: "조건 등록" })).toBeVisible();
    for (const day of ["월", "화", "수", "목", "금", "토", "일"]) {
      await page.getByRole("button", { name: `${day}요일 시간대 추가` }).click();
    }
    await page.getByLabel("하루 최대 방문 횟수").fill("4");
    await agreeIfRequired(page, "조건 저장");
    // 저장은 영향 확인과 저장 두 요청으로 이어진다. 실패하면 어느 요청이 왜 거절됐는지 남긴다.
    const answers: string[] = [];
    page.on("response", async (response) => {
      const { pathname } = new URL(response.url());
      if (!pathname.startsWith(`${APPROVER_ACCESS}/conditions`)) return;
      const body = (await response.json().catch(() => null)) as {
        code?: string;
        fieldErrors?: { field?: string }[];
      } | null;
      const fields = (body?.fieldErrors ?? []).map((item) => item.field).join(",");
      answers.push(
        `${response.request().method()} ${pathname.slice(APPROVER_ACCESS.length)} HTTP ${response.status()} ${body?.code ?? ""} ${fields}`.trim(),
      );
    });
    await page.getByRole("button", { name: "조건 저장" }).click();
    try {
      await expect(page.getByText(/조건 \d+번 버전으로 저장했습니다/)).toBeVisible();
    } catch (error) {
      const alerts = await page.getByRole("alert").allInnerTexts();
      const dialogs = await page.getByRole("dialog").count();
      console.log(
        `SAIRO-EVIDENCE LINK 조건 저장 응답 ${answers.join(" | ") || "없음"} 안내 ${alerts.join(" | ") || "없음"} 창 ${dialogs}`,
      );
      throw error;
    }
  });
}

/** 조율을 만들고, 고객이 링크에서 시간을 내고, 중개사가 방문을 신청한다. */
async function requestVisit(
  page: Page,
  browser: Browser,
  customer: string,
  property: string,
  partySize: number,
): Promise<{ path: string; link: Link; requestId: number }> {
  await page.goto("/coordinations/new");
  await pickVisitCustomer(page, customer);
  await pickVisitCandidate(page, property);
  await page.getByRole("button", { name: "조율 만들기" }).click();
  await expect(page).toHaveURL(/\/coordinations\/\d+$/);
  const path = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "고객 링크 발급" }).click();
  const link = linkOf(await page.getByLabel("발급된 링크").inputValue());

  await onPublicPage(browser, async (guest) => {
    await guest.goto(link.path);
    await guest.getByRole("button", { name: dateChip(2) }).click();
    for (let minutes = 10 * 60; minutes < 18 * 60; minutes += 30) {
      const time = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
      await guest.getByRole("button", { name: time, exact: true }).click();
    }
    await agreeIfRequired(guest, "가능한 시간 제출");
    await guest.getByRole("button", { name: "가능한 시간 제출" }).click();
    await expect(guest.getByText("가능한 시간을 제출했습니다.")).toBeVisible();
  });

  await page.goto(path);
  await expect(page.getByText("조율 가능").first()).toBeVisible();
  await page.getByRole("button", { name: "일정 저장" }).click();
  await expect(page.getByText(/일정 구성을 저장했습니다/)).toBeVisible();
  await page.getByRole("button", { name: "방문 신청", exact: true }).first().click();
  const form = page.locator("form").filter({ hasText: "신청 가능 구간" });
  await form.getByRole("button", { name: / ~ / }).first().click();
  await form.getByLabel("방문 인원 (선택)").fill(String(partySize));
  const submitted = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `/api/visit-${path.slice(1)}/visit-requests`,
  );
  await form.getByRole("button", { name: "방문 신청 제출" }).click();
  const { requestId } = (await (await submitted).json()) as { requestId: number };
  expect(Number.isSafeInteger(requestId)).toBe(true);
  await expect(page.getByText(/방문 신청을 제출했습니다/)).toBeVisible();
  return { path, link, requestId };
}

async function requestsSeenBy(page: Page, token: string): Promise<Compared> {
  const seen = await pageApi<Compared>(page, "POST", `${APPROVER_ACCESS}/visit-requests/read`, {
    token,
  });
  expect(seen.status).toBe(200);
  return seen.body;
}

test("소유자와 점유자는 자기 매물의 신청만 보고, 고른 방문만 확정되며, 다른 링크로는 닿지 못한다", async ({
  browser,
}) => {
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    const manager = world.a.owner.name;
    const ownerPath = await createProperty(page, OWNER_PROPERTY, manager);
    const occupantPath = await createProperty(page, OCCUPANT_PROPERTY, manager);
    for (const name of [CHOSEN, LATE]) {
      await createCustomer(page, name, `link${serial}${RUN}@example.com`, manager, phone());
    }
    const byOwner = await issueApprover(page, ownerPath, "소유자");
    const byOccupant = await issueApprover(page, occupantPath, "점유자");
    await saveConditions(browser, byOwner);
    await saveConditions(browser, byOccupant);

    const chosen = await requestVisit(page, browser, CHOSEN, OWNER_PROPERTY, 2);
    const late = await requestVisit(page, browser, LATE, OWNER_PROPERTY, 3);

    await test.step("다른 승인자와 고객의 링크로는 신청을 보거나 고를 수 없다", async () => {
      await onPublicPage(browser, async (guest) => {
        await guest.goto(byOccupant.path);
        await expect(guest.getByRole("tab", { name: "신청 비교·선택" })).toBeVisible();
        const own = await requestsSeenBy(guest, byOwner.token);
        expect(own.items.map((item) => item.requestId).sort((a, b) => a - b)).toEqual(
          [chosen.requestId, late.requestId].sort((a, b) => a - b),
        );
        expect((await requestsSeenBy(guest, byOccupant.token)).items).toEqual([]);
        const target = own.items[0];
        if (!target) throw new Error("소유자 매물의 신청이 없습니다.");
        for (const [who, token] of [
          ["점유자", byOccupant.token],
          ["고객", chosen.link.token],
        ] as const) {
          // 소유자가 보낼 때와 같은 본문이다. 링크만 달라야 형식 오류가 아닌 권한 때문에 막힌 것이다.
          const taken = await pageApi<{ code?: string }>(
            guest,
            "POST",
            `${APPROVER_ACCESS}/visit-requests/${target.requestId}/select`,
            {
              token,
              payload: {
                comparedRequestIds: own.items.map((item) => item.requestId),
                selectionNote: null,
                acknowledgedNoticeVersion: own.privacyNotice.noticeVersion,
                ...(own.privacyNotice.consent
                  ? {
                      privacyConsent: {
                        copyVersion: own.privacyNotice.consent.copyVersion,
                        accepted: true,
                      },
                    }
                  : {}),
              },
            },
            { "If-Match": String(target.version), "Idempotency-Key": crypto.randomUUID() },
          );
          console.log(`SAIRO-EVIDENCE LINK ${who} 선택 HTTP ${taken.status} ${taken.body.code}`);
          expect([403, 404], `${who} 링크로 남의 신청 선택`).toContain(taken.status);
        }
        const crossed = await pageApi(guest, "POST", `${APPROVER_ACCESS}/visit-requests/read`, {
          token: chosen.link.token,
        });
        expect([403, 404, 410]).toContain(crossed.status);
        const back = await pageApi(guest, "POST", `${CUSTOMER_ACCESS}/read`, {
          token: byOwner.token,
        });
        expect([403, 404, 410]).toContain(back.status);
        expect((await requestsSeenBy(guest, byOwner.token)).items).toEqual(own.items);
      });
    });

    await test.step("소유자가 하나를 고르면 그 방문만 확정되고 나머지는 마감된다", async () => {
      let selected = 0;
      await onPublicPage(browser, async (guest) => {
        await guest.goto(byOwner.path);
        await guest.getByRole("tab", { name: "신청 비교·선택" }).click();
        const choices = guest.getByRole("button", { name: /신청 선택/ });
        await expect(choices).toHaveCount(2);
        // 승인자에게는 고객의 이름을 보이지 않는다.
        for (const name of [CHOSEN, LATE]) await expect(guest.getByText(name)).toHaveCount(0);
        // 화면에서 고른 항목(방문 인원 2명)과 서버에 보낸 번호가 같은 신청인지 본다.
        await guest
          .getByRole("listitem")
          .filter({ hasText: "방문 인원: 2" })
          .getByRole("button", { name: /신청 선택/ })
          .click();
        const selecting = guest.waitForRequest(/\/visit-requests\/\d+\/select$/);
        const dialog = guest.getByRole("dialog", { name: "이 신청을 선택하시겠습니까" });
        const agreement = dialog
          .getByRole("region", { name: "개인정보 수집·이용 동의", exact: true })
          .getByRole("checkbox");
        if ((await agreement.count()) > 0) await forceCheck(agreement);
        await dialog.getByRole("button", { name: "선택하기" }).click();
        selected = Number(/\/(\d+)\/select$/.exec((await selecting).url())?.[1]);
        await expect(guest.getByText(/선택한 신청이 확정되었습니다/)).toBeVisible();
        await expect(guest.getByText(/다른 신청 1건은 시간 마감되었습니다/)).toBeVisible();
      });
      expect(selected).toBe(chosen.requestId);
      for (const { path, requestId } of [chosen, late]) {
        await page.goto(path);
        const outcome = page.getByText(/^(확정 완료|시간 마감)$/).first();
        await expect(outcome).toHaveText(requestId === selected ? "확정 완료" : "시간 마감");
      }
    });
  } finally {
    await context.close();
  }
});
