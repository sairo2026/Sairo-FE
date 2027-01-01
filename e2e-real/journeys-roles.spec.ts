import type { APIRequestContext, Browser, Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { clockOffsetMs } from "./support/env";
import {
  confirmLegalNotice,
  loginViaUi,
  newMember,
  openPublicPage,
  pageApi,
  PASSWORD,
  signupViaUi,
  type Member,
} from "./support/flows";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";
import { addMember } from "./support/office-setup";
import {
  captureEvidence,
  ensureWorld,
  expireMemberSessions,
  loginAs,
  redisConfigured,
  updateWorld,
  type JourneyWorld,
} from "./support/journey-world";

// 여정 7·22·31·32·34·36: 역할별 허용·거부, 알림, 서버 쪽 세션 만료, 권한 회수, 다중 소속 불가, 탈퇴.

test.describe.configure({ mode: "serial", timeout: 240_000 });
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

const FORBIDDEN_TITLE = "접근 권한이 없습니다";
let world: JourneyWorld;
let agent: Member;

function responseFor(page: Page, method: string, path: RegExp | string) {
  return page.waitForResponse((r: Response) => {
    const url = new URL(r.url());
    return (
      r.request().method() === method &&
      (typeof path === "string" ? url.pathname === path : path.test(url.pathname))
    );
  });
}

/** Resolves with the first matching response that is not the 401 STEP_UP_REQUIRED retry trigger. */
function settled(page: Page, method: string, path: string) {
  return page.waitForResponse(
    (r: Response) =>
      r.request().method() === method && new URL(r.url()).pathname === path && r.status() !== 401,
  );
}

/** The FE asks for the password again when the API answers 401 STEP_UP_REQUIRED. */
async function passStepUpIfAsked(page: Page) {
  const dialog = page.getByRole("dialog", { name: "본인 확인이 필요합니다" });
  const asked = await dialog
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (!asked) return false;
  await dialog.getByLabel("비밀번호", { exact: true }).fill(PASSWORD);
  await dialog.getByRole("button", { name: "확인", exact: true }).click();
  return true;
}

async function expectForbiddenScreen(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { name: FORBIDDEN_TITLE }), path).toBeVisible();
}

async function checkImportIsolation(browser: Browser, request: APIRequestContext, agentPage: Page) {
  const owner = await loginAs(browser, world.a.owner.email);
  const deputy = await loginAs(browser, world.deputy.email);
  try {
    // 격리된 업무 여정은 다른 사무소의 CSV 시험보다 먼저 실행될 수도 있다.
    // 직원이 아니라 이 사무소의 합성 대표가 시험용 필수 문서를 확인한다.
    expect(["localhost", "127.0.0.1"]).toContain(new URL(owner.page.url()).hostname);
    const access = async (page: Page) => {
      const result = await pageApi<{
        enabled: boolean;
        open: boolean;
        canManage: boolean;
        restricted: boolean;
      }>(page, "GET", "/api/offices/current/subprocessing-consent?view=access");
      expect(result.status).toBe(200);
      return result.body;
    };
    const initial = await access(owner.page);
    expect(initial.canManage).toBe(true);
    console.log(
      `SAIRO-EVIDENCE STAFF before enabled=${initial.enabled} open=${initial.open} restricted=${initial.restricted}`,
    );
    if (initial.enabled) {
      await ensureSubprocessingConsent(owner.page, browser, request, "StaffImport", (_, status) =>
        console.log(`SAIRO-EVIDENCE STAFF test notice HTTP ${status}`),
      );
    }
    const permissions = async (member: Member) => {
      await owner.page.goto("/members");
      const href = await owner.page
        .getByRole("link", { name: member.name + " 상세" })
        .getAttribute("href");
      if (!href || !/^\/members\/\d+$/.test(href)) throw new Error("소속 조회 실패");
      return "/api/import-permissions/" + href.split("/").at(-1);
    };
    const change = async (path: string, allowed: boolean) => {
      const update = await pageApi<{ allowed: boolean }>(owner.page, "PUT", path, { allowed });
      expect(update.status).toBe(200);
      expect(update.body.allowed).toBe(allowed);
    };
    const upload = async (page: Page, tag: string) => {
      await page.goto("/import");
      const status = await access(page);
      expect(status.canManage).toBe(page === owner.page);
      expect(status.restricted).toBe(false);
      if (status.enabled) expect(status.open).toBe(true);
      await page.getByLabel("가져올 자료").selectOption("CUSTOMER");
      await page.locator("#import-file").setInputFiles({
        name: tag + ".csv",
        mimeType: "text/csv",
        buffer: Buffer.from("고객번호,고객명\n" + tag + ",합성검수\n"),
      });
      await expect(page.getByLabel("가져올 자료")).toHaveValue("CUSTOMER");
      await expect(page.locator("#import-missing")).toHaveCount(0);
      console.log("SAIRO-EVIDENCE STAFF sending " + tag);
      const sent = responseFor(page, "POST", "/api/import-batches");
      await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
      const response = await sent;
      expect(response.ok()).toBe(true);
      const { batchId } = (await response.json()) as { batchId: number };
      expect(Number.isSafeInteger(batchId) && batchId > 0).toBe(true);
      await expect(page).toHaveURL(new RegExp("/import/" + batchId + "$"));
      return batchId;
    };
    const detail = async (page: Page, id: number) =>
      (await pageApi(page, "GET", "/api/import-batches/" + id)).status;
    const ownOnly = async (page: Page, id: number) => {
      const list = await pageApi<{ items: { batchId: number }[] }>(
        page,
        "GET",
        "/api/import-batches",
      );
      expect(list.status).toBe(200);
      expect(list.body.items.map((item) => item.batchId)).toEqual([id]);
      expect(await detail(page, id)).toBe(200);
    };
    const revoked = async (page: Page, id: number) => {
      const result = await pageApi<{ allowed: boolean }>(page, "GET", "/api/import-permissions/me");
      expect(result.status).toBe(200);
      expect(result.body.allowed).toBe(false);
      expect(await detail(page, id)).toBe(403);
      expect((await pageApi(page, "GET", "/api/import-batches")).status).toBe(403);
      await expectForbiddenScreen(page, "/import");
    };
    const staffPath = await permissions(agent);
    const deputyPath = await permissions(world.deputy);
    expect(staffPath === deputyPath).toBe(false);
    expect((await pageApi(agentPage, "PUT", deputyPath, { allowed: true })).status).toBe(403);
    const primary = await upload(owner.page, "office");
    const mine = await upload(agentPage, "agent");
    await ownOnly(agentPage, mine);
    expect(await detail(agentPage, primary)).toBe(404);
    expect(await detail(owner.page, mine)).toBe(200);
    await change(deputyPath, true);
    const third = await upload(deputy.page, "assistant");
    await ownOnly(deputy.page, third);
    await ownOnly(agentPage, mine);
    expect(await detail(deputy.page, primary)).toBe(404);
    expect(await detail(agentPage, third)).toBe(404);
    expect(await detail(deputy.page, mine)).toBe(404);
    expect((await pageApi(deputy.page, "GET", "/api/exports")).status).toBe(403);
    await change(deputyPath, false);
    await revoked(deputy.page, third);
    await change(staffPath, false);
    await revoked(agentPage, mine);
    expect(await detail(owner.page, third)).toBe(200);
    console.log(
      "SAIRO-EVIDENCE STAFF three uploads, own list and detail, grant and revocations verified",
    );
  } finally {
    await deputy.context.close();
    await owner.context.close();
  }
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

test("여정 7 중개보조원과 소속공인중개사는 대표 전용 화면과 API가 막히고 허용 업무는 된다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  if (world.agent && !world.agentConsumed) {
    agent = world.agent;
  } else {
    const owner = await loginAs(browser, world.a.owner.email);
    const added = await addMember(
      owner.page,
      browser,
      request,
      "AGENT",
      `여정A소속중개사${Date.now().toString(36).slice(-4)}`,
    );
    agent = added.member;
    await added.close();
    await owner.context.close();
    world = updateWorld({ agent, agentConsumed: false });
  }

  await test.step("중개보조원: 대표 전용·중개사 전용 화면은 권한 없음 화면이다", async () => {
    const { context, page } = await loginAs(browser, world.deputy.email);
    try {
      if (process.env.E2E_IMPORT_GRANTS === "1") {
        const access = await pageApi<{ allowed: boolean }>(
          page,
          "GET",
          "/api/import-permissions/me",
        );
        expect(access.status).toBe(200);
        expect(access.body.allowed).toBe(false);
      }
      const menu = page.getByRole("navigation", { name: "주요 메뉴" });
      await expect(menu.getByRole("link")).toHaveText([
        "홈 (오늘 할 일)",
        "방문 조율",
        "사무소 관리",
        "사용법",
      ]);
      for (const path of [
        "/members/requests",
        "/billing",
        "/office/close",
        "/import",
        "/exports",
        "/contracts",
        "/properties",
        "/customers",
      ]) {
        await expectForbiddenScreen(page, path);
      }
      await captureEvidence(page, "j07-deputy-forbidden-customers.png");
      const denied: [string, string, unknown?][] = [
        [
          "POST",
          "/api/offices/current/memberships/invite",
          { email: "x@example.com", role: "AGENT" },
        ],
        ["POST", "/api/offices/current/close", {}],
        ["GET", "/api/import-batches"],
        ["GET", "/api/exports"],
        ["GET", "/api/contracts"],
        ["GET", "/api/properties"],
        ["GET", "/api/customers"],
        ["GET", "/api/billing/promotion-periods"],
        ["PUT", "/api/offices/current/export-policy", { allowedTables: ["CUSTOMER"] }],
      ];
      for (const [method, path, body] of denied) {
        const result = await pageApi<{ code: string }>(page, method, path, body);
        expect(result.status, `${method} ${path}`).toBe(403);
        expect(result.body.code).toBe("FORBIDDEN");
      }
      for (const path of ["/api/home", "/api/notifications", "/api/offices/current/memberships"]) {
        expect((await pageApi(page, "GET", path)).status, path).toBe(200);
      }
      await page.goto("/members");
      await expect(
        page.getByText("접근 상태 같은 자세한 정보는 대표만 볼 수 있습니다."),
      ).toBeVisible();
      await page.goto("/coordinations");
      await expect(page.getByRole("heading", { name: FORBIDDEN_TITLE })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  await test.step("소속공인중개사: 대표 전용은 막히고 매물·고객·계약·내보내기 화면은 열린다", async () => {
    const { context, page } = await loginAs(browser, agent.email);
    try {
      const importDefault = process.env.E2E_AGENT_IMPORT_DEFAULT === "1";
      if (process.env.E2E_IMPORT_GRANTS === "1") {
        const access = await pageApi<{ allowed: boolean }>(
          page,
          "GET",
          "/api/import-permissions/me",
        );
        expect(access.status).toBe(200);
        expect(access.body.allowed).toBe(importDefault);
      }
      if (importDefault) {
        await page.goto("/import");
        await expect(page.getByLabel("가져올 자료")).toBeVisible();
        await expect(page.getByRole("heading", { name: FORBIDDEN_TITLE })).toHaveCount(0);
        const own = await pageApi<{ items: unknown[] }>(page, "GET", "/api/import-batches");
        expect(own.status).toBe(200);
        expect(own.body.items).toHaveLength(0);
        await checkImportIsolation(browser, request, page);
      } else {
        await expectForbiddenScreen(page, "/import");
        expect((await pageApi(page, "GET", "/api/import-batches")).status).toBe(403);
      }
      for (const path of ["/members/requests", "/billing", "/office/close"]) {
        await expectForbiddenScreen(page, path);
      }
      const denied: [string, string, unknown?][] = [
        [
          "POST",
          "/api/offices/current/memberships/invite",
          { email: "x@example.com", role: "AGENT" },
        ],
        ["POST", "/api/offices/current/close", {}],
        ["PUT", "/api/offices/current/export-policy", { allowedTables: ["CUSTOMER"] }],
        ["POST", "/api/exports", { scope: "FULL" }],
        ["POST", "/api/exports", { scope: "TABLES", tables: ["CUSTOMER"] }],
      ];
      for (const [method, path, body] of denied) {
        const result = await pageApi<{ code: string }>(page, method, path, body);
        expect(result.status, `${method} ${path} ${JSON.stringify(result.body)}`).toBe(403);
      }
      for (const path of ["/api/contracts", "/api/properties", "/api/customers", "/api/exports"]) {
        expect((await pageApi(page, "GET", path)).status, path).toBe(200);
      }
      for (const path of ["/properties", "/customers", "/contracts", "/exports"]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
        await expect(page.getByRole("heading", { name: FORBIDDEN_TITLE })).toHaveCount(0);
      }
      await page.goto("/exports");
      await captureEvidence(page, "j07-agent-exports.png");

      // 공동 대표 기능이 없거나 꺼진 서버에서는 직원 화면에 권한 확인 실패 안내도 공동 대표 영역도 보이지 않는다.
      const coOwners = page.waitForResponse(
        (r) => new URL(r.url()).pathname === "/api/offices/current/co-owners",
      );
      await page.goto("/members");
      const answer = await coOwners;
      console.log(`SAIRO-EVIDENCE STAFF co-owners HTTP ${answer.status()}`);
      expect([200, 404]).toContain(answer.status());
      if (answer.status() === 200) expect((await answer.json()).enabled).toBe(false);
      await expect(
        page.getByText("사무소에 속한 구성원의 이름과 역할을 확인합니다."),
      ).toBeVisible();
      await expect(page.getByText(agent.name).first()).toBeVisible();
      // 응답을 화면이 반영한 뒤에 본다. 반영 전에는 안내가 없는 것이 당연하다.
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(500);
      await expect(page.getByText(/대표가 맡긴 권한이 있는지 확인하지 못했습니다/)).toHaveCount(0);
      await expect(page.getByText("공동 대표")).toHaveCount(0);
      await expect(page.getByRole("link", { name: "참여 요청·초대" })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});

test("공동 담당을 지원하는 사무소에서 대표가 매물에 직원을 추가하고 회수한다", async ({
  browser,
}) => {
  const { page, context } = await loginAs(browser, world.a.owner.email);
  try {
    const availability = await pageApi<{ workSharingAvailable?: boolean }>(
      page,
      "GET",
      "/api/public/launch-availability",
    );
    expect(availability.status).toBe(200);
    test.skip(
      availability.body.workSharingAvailable !== true,
      "이 서버는 공동 담당을 열지 않았습니다.",
    );
    await page.goto("/properties/new");
    const name = "공동담당시험" + Date.now().toString(36);
    await page.getByLabel(/^매물명/).fill(name);
    await page.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "아파트" });
    await page.getByLabel("매물 주소").fill("서울특별시 종로구 합성시험로");
    await page.getByLabel("담당자").selectOption({ label: world.a.owner.name });
    await page.getByRole("button", { name: "활성 등록" }).click();
    await expect(page).toHaveURL(/\/properties\/\d+$/);
    const id = Number(new URL(page.url()).pathname.split("/").at(-1));
    const panel = page.getByRole("region", { name: "공동 담당자" });
    const toggle = panel.getByRole("button", { name: "공동 담당자 보기" });
    for (const add of [true, false]) {
      await toggle.click();
      await panel.getByRole("searchbox", { name: "담당자 검색" }).fill(agent.name);
      const box = panel.getByRole("checkbox").filter({ visible: true });
      await expect(box).toHaveCount(1);
      await expect(box).toBeChecked({ checked: !add });
      await box.setChecked(add);
      const saved = responseFor(page, "PUT", "/api/work/shares/PROPERTY/" + id);
      await panel.getByRole("button", { name: "공동 담당자 저장" }).click();
      expect((await saved).status()).toBe(200);
      await expect(panel.getByText("공동 담당자를 저장했습니다.")).toBeVisible();
      await expect(
        panel.getByText("현재 공동 담당자 · " + (add ? agent.name : "없음"), { exact: true }),
      ).toBeVisible();
      await page.reload();
    }
    await toggle.click();
    await expect(panel.getByText("현재 공동 담당자 · 없음", { exact: true })).toBeVisible();
  } finally {
    await context.close();
  }
});

test("여정 22 참여 요청 알림이 대표 알림함과 API에 나오고 읽음 처리된다", async ({ browser }) => {
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    // 헤더도 읽지 않은 알림 수를 /api/notifications?unreadOnly=true로 받으므로 알림함 목록 요청만 기다린다.
    const listed = page.waitForResponse((r: Response) => {
      const url = new URL(r.url());
      return (
        r.request().method() === "GET" &&
        url.pathname === "/api/notifications" &&
        url.searchParams.get("unreadOnly") !== "true"
      );
    });
    await page.goto("/notifications");
    const listResponse = await listed;
    expect(listResponse.status()).toBe(200);
    const body = (await listResponse.json()) as {
      items: { notificationId: number; type: string; message: string; read: boolean }[];
    };
    const item = body.items
      .filter(
        (entry) =>
          entry.type === "MEMBERSHIP_APPROVAL_NEEDED" &&
          entry.message.includes(`${agent.name}님이`),
      )
      .sort((x, y) => y.notificationId - x.notificationId)[0];
    expect(item, JSON.stringify(body.items)).toBeTruthy();
    if (!item) return;
    await expect(page.getByText(item.message).first()).toBeVisible();
    await captureEvidence(page, "j22-owner-notifications.png");
    if (!item.read) {
      const [read] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.request().method() === "POST" &&
            new URL(r.url()).pathname === `/api/notifications/${item.notificationId}/read`,
          { timeout: 45_000 },
        ),
        page.getByRole("button", { name: `${item.message} 읽음 처리` }).click(),
      ]);
      expect(read.status()).toBe(204);
    }
    const after = await pageApi<{ items: { notificationId: number; read: boolean }[] }>(
      page,
      "GET",
      "/api/notifications?unreadOnly=false&page=0&size=50",
    );
    expect(after.body.items.find((n) => n.notificationId === item.notificationId)?.read).toBe(true);
    const unread = await pageApi<{ items: { notificationId: number }[] }>(
      page,
      "GET",
      "/api/notifications?unreadOnly=true&page=0&size=50",
    );
    expect(unread.body.items.some((n) => n.notificationId === item.notificationId)).toBe(false);
    console.log(`J22 notificationId=${item.notificationId}`);
  } finally {
    await context.close();
  }
});

test("여정 31 서버에서 세션을 끝내면 다음 요청이 401이고 로그인 화면을 거쳐 다시 일한다", async ({
  browser,
}) => {
  test.skip(
    !redisConfigured(),
    "E2E_REDIS_CONTAINER/E2E_REDIS_DB 가 없으면 서버 세션을 지울 수 없다",
  );
  const { context, page } = await loginAs(browser, world.deputy.email);
  try {
    const me = await pageApi<{ userId: number }>(page, "GET", "/api/me");
    expect(me.status).toBe(200);
    await page.goto("/home");
    const coordination = page
      .getByRole("navigation", { name: "주요 메뉴" })
      .getByRole("link", { name: "방문 조율" });
    await expect(coordination).toBeVisible();
    const removed = expireMemberSessions(me.body.userId);
    expect(removed.length).toBeGreaterThan(0);
    console.log(`J31 userId=${me.body.userId} removedSessions=${removed.length}`);

    const direct = await pageApi<{ code: string }>(page, "GET", "/api/home");
    expect(direct.status).toBe(401);
    expect(direct.body.code).toBe("UNAUTHENTICATED");

    const expired = page.getByRole("dialog", { name: "로그인 시간이 끝났습니다" });
    const expirationShown = async () => (await expired.isVisible()) || /\/login/.test(page.url());
    // Session revalidation can remove the old menu before the next action takes place.
    if (!(await expirationShown())) {
      await coordination.click({ timeout: 3_000 }).catch(async (error: unknown) => {
        if (!(await expirationShown())) throw error;
      });
    }
    await expect.poll(expirationShown, { timeout: 15_000 }).toBe(true);
    await captureEvidence(page, "j31-session-expired.png");
    if (await expired.isVisible()) {
      console.log("J31 expiry dialog shown");
      await expired.getByRole("button", { name: "로그인하기" }).click();
    } else {
      console.log(`J31 redirected to ${page.url()}`);
    }
    await expect(page).toHaveURL(/\/login/);
    await loginViaUi(page, world.deputy.email, /\/home$/);
    expect((await pageApi(page, "GET", "/api/home")).status).toBe(200);
    await page.goto("/coordinations");
    await expect(page.getByRole("heading", { name: FORBIDDEN_TITLE })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

let agentMembershipId = 0;

test("여정 32 접속 중인 구성원의 역할을 낮추고 내보내면 다음 요청부터 거부되고 자료가 보이지 않는다", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  world = updateWorld({ agentConsumed: true });
  const owner = await loginAs(browser, world.a.owner.email);
  const member = await loginAs(browser, agent.email);
  try {
    expect((await pageApi(member.page, "GET", "/api/contracts")).status).toBe(200);
    await member.page.goto("/contracts");
    await expect(member.page.getByRole("heading", { name: FORBIDDEN_TITLE })).toHaveCount(0);

    await test.step("대표가 구성원 권한을 낮춘다", async () => {
      await owner.page.goto("/members");
      await owner.page.getByRole("link", { name: `${agent.name} 상세` }).click();
      await expect(owner.page).toHaveURL(/\/members\/\d+$/);
      agentMembershipId = Number(new URL(owner.page.url()).pathname.split("/").at(-1));
      // 화면에는 역할 변경 단추가 없다(대표와 직원 두 역할). 서버의 변경 API를 직접 불러 강등을 일으킨다.
      await expect(owner.page.getByRole("button", { name: "역할 변경" })).toHaveCount(0);
      const stepUp = await pageApi(owner.page, "POST", "/api/auth/step-up/password", {
        password: PASSWORD,
      });
      expect(stepUp.status).toBeLessThan(300);
      const current = await pageApi<{ version: number }>(
        owner.page,
        "GET",
        `/api/memberships/${agentMembershipId}`,
      );
      const changed = await pageApi<{ role: string }>(
        owner.page,
        "PATCH",
        `/api/memberships/${agentMembershipId}/role`,
        { role: "DEPUTY" },
        { "If-Match": String(current.body.version) },
      );
      expect(changed.status).toBe(200);
      expect(changed.body).toMatchObject({ role: "DEPUTY" });
      const reread = await pageApi<{ role: string; status: string }>(
        owner.page,
        "GET",
        `/api/memberships/${agentMembershipId}`,
      );
      expect(reread.body).toMatchObject({ role: "DEPUTY", status: "APPROVED" });
    });

    await test.step("구성원의 살아 있는 세션은 즉시 중개보조원 권한이 된다", async () => {
      const contracts = await pageApi<{ code: string }>(member.page, "GET", "/api/contracts");
      expect(contracts.status).toBe(403);
      await member.page.goto("/contracts");
      await expect(member.page.getByRole("heading", { name: FORBIDDEN_TITLE })).toBeVisible();
      await captureEvidence(member.page, "j32-role-downgraded-contracts.png");
      const notices = await pageApi<{ items: { type: string; message: string }[] }>(
        member.page,
        "GET",
        "/api/notifications",
      );
      expect(notices.status).toBe(200);
      expect(
        notices.body.items.some((n) => n.type === "SECURITY_ALERT" && /역할/.test(n.message)),
      ).toBe(true);
    });

    await test.step("직원 계정으로는 운영자 화면과 API를 열 수 없다", async () => {
      for (const path of ["/api/ops/me", "/api/ops/home", "/api/ops/members"]) {
        expect([401, 403], path).toContain((await pageApi(member.page, "GET", path)).status);
      }
      await member.page.goto("/ops");
      await expect(member.page).toHaveURL(/\/ops\/login/);
    });

    await test.step("접근을 정지하면 바로 자료를 볼 수 없고 해제하면 다시 일한다", async () => {
      await owner.page.goto(`/members/${agentMembershipId}`);
      await owner.page.getByRole("button", { name: "접근 정지" }).click();
      const dialog = owner.page.getByRole("dialog", { name: "접근 정지" });
      await dialog.getByLabel("사유").fill("여정 시험의 접근 정지");
      await dialog.getByRole("button", { name: "정지", exact: true }).click();
      await passStepUpIfAsked(owner.page);
      await expect(owner.page.getByText("접근을 정지했습니다.")).toBeVisible();
      for (const path of ["/api/home", "/api/customers", "/api/properties"]) {
        expect([401, 403], path).toContain((await pageApi(member.page, "GET", path)).status);
      }
      await member.page.goto("/customers");
      await expect(member.page).not.toHaveURL(/\/customers/);

      await owner.page.getByRole("button", { name: "정지 해제" }).click();
      await owner.page
        .getByRole("dialog", { name: "접근 정지를 해제하시겠습니까" })
        .getByRole("button", { name: "해제", exact: true })
        .click();
      await passStepUpIfAsked(owner.page);
      await expect(owner.page.getByText("접근 정지를 해제했습니다.")).toBeVisible();
      await member.context.clearCookies();
      await loginViaUi(member.page, agent.email, /\/home$/);
      expect((await pageApi(member.page, "GET", "/api/home")).status).toBe(200);
    });

    await test.step("대표가 업무를 넘기면 이전 담당자에게서 빠지고 받는 사람에게 보인다", async () => {
      const title = `여정 인계 업무 ${Date.now().toString(36).slice(-5)}`;
      const created = await pageApi<{ taskId: number }>(owner.page, "POST", "/api/tasks", {
        title,
        assigneeMembershipId: agentMembershipId,
        dueDate: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
          Date.now() + clockOffsetMs(),
        ),
      });
      expect([200, 201]).toContain(created.status);
      const { taskId } = created.body;
      const tasksOf = async (page: Page, assignee: number | null) => {
        const query = assignee === null ? "" : `&assigneeMembershipId=${assignee}`;
        const list = await pageApi<{ items: { taskId: number; assigneeMembershipId: number }[] }>(
          page,
          "GET",
          `/api/tasks?status=TODO&page=0&size=100${query}`,
        );
        expect(list.status).toBe(200);
        return list.body.items.map((item) => item.taskId);
      };
      expect(await tasksOf(member.page, null)).toContain(taskId);
      const members = await pageApi<{ items: { membershipId: number; role: string }[] }>(
        owner.page,
        "GET",
        "/api/offices/current/memberships",
      );
      const ownerId = members.body.items.find((item) => item.role === "OWNER")?.membershipId ?? 0;
      expect(ownerId).toBeGreaterThan(0);

      await owner.page.goto(`/members/${agentMembershipId}`);
      await owner.page.getByLabel(/받을 사람/).selectOption(String(ownerId));
      const handedOver = settled(
        owner.page,
        "POST",
        `/api/offices/current/memberships/${agentMembershipId}/work-handover`,
      );
      await owner.page.getByRole("button", { name: "업무 넘기기" }).click();
      await owner.page
        .getByRole("dialog")
        .getByRole("button", { name: "넘기기", exact: true })
        .click();
      await passStepUpIfAsked(owner.page);
      const response = await handedOver;
      expect(response.status()).toBe(200);
      expect(((await response.json()) as { handedOver: { TASK?: number } }).handedOver.TASK).toBe(
        1,
      );
      await expect(owner.page.getByText(/업무 1건을 넘겼습니다/)).toBeVisible();

      // 기존 담당자가 다시 읽어도 목록과 화면에 남지 않고, 대표의 목록에만 있다.
      expect(await tasksOf(member.page, null)).not.toContain(taskId);
      expect(await tasksOf(owner.page, agentMembershipId)).not.toContain(taskId);
      expect(await tasksOf(owner.page, ownerId)).toContain(taskId);
      const listed = member.page.waitForResponse((r: Response) => {
        const { pathname } = new URL(r.url());
        return pathname === "/api/tasks" || pathname === "/api/tasks/search";
      });
      await member.page.goto("/tasks");
      expect((await listed).status()).toBe(200);
      await expect(
        member.page.getByRole("heading", { name: "업무", exact: true }).first(),
      ).toBeVisible();
      await expect(member.page.getByText(title)).toHaveCount(0);
    });

    await test.step("대표가 구성원을 내보낸다", async () => {
      await owner.page.goto(`/members/${agentMembershipId}`);
      await owner.page.getByRole("button", { name: "내보내기" }).click();
      const dialog = owner.page.getByRole("dialog", { name: "구성원 내보내기" });
      await dialog.getByLabel("사유").fill("여정 시험의 권한 회수");
      const removed = settled(owner.page, "DELETE", `/api/memberships/${agentMembershipId}`);
      await dialog.getByRole("button", { name: "내보내기" }).click();
      await passStepUpIfAsked(owner.page);
      const response = await removed;
      expect(response.status()).toBe(204);
      await expect(owner.page).toHaveURL(/\/members$/);
      await expect(owner.page.getByRole("link", { name: `${agent.name} 상세` })).toHaveCount(0);
      const list = await pageApi<{ items: { membershipId: number }[] }>(
        owner.page,
        "GET",
        "/api/offices/current/memberships",
      );
      expect(list.body.items.some((m) => m.membershipId === agentMembershipId)).toBe(false);
    });

    await test.step("내보낸 구성원의 다음 요청은 401이고 다시 로그인하면 내보내짐 안내만 보인다", async () => {
      const next = await pageApi<{ code: string }>(member.page, "GET", "/api/home");
      expect(next.status).toBe(401);
      await member.page.goto("/home");
      await expect(member.page).toHaveURL(/\/login/);
      await loginViaUi(member.page, agent.email, /\/removed$/);
      await expect(
        member.page.getByRole("heading", { name: "사무소에서 내보내졌습니다" }),
      ).toBeVisible();
      await captureEvidence(member.page, "j32-removed.png");
      const context = await pageApi<{ accessCondition: string; removalReason?: string }>(
        member.page,
        "GET",
        "/api/auth/context",
      );
      expect(context.body).toMatchObject({ accessCondition: "REMOVED" });
      for (const path of ["/api/properties", "/api/customers", "/api/home", "/api/notifications"]) {
        expect((await pageApi(member.page, "GET", path)).status, path).toBe(403);
      }
      await member.page.goto("/customers");
      await expect(member.page).toHaveURL(/\/(access|removed)/);
    });
  } finally {
    await owner.context.close();
    await member.context.close();
  }
});

test("여정 34 한 사용자는 두 사무소에 동시에 소속될 수 없고 사무소 전환 기능이 없다", async ({
  browser,
}) => {
  const ownerB = await loginAs(browser, world.b.owner.email);
  const deputy = await loginAs(browser, world.deputy.email);
  try {
    await ownerB.page.goto("/members/requests");
    await ownerB.page.getByLabel("초대할 이메일").fill(world.deputy.email);
    const invited = responseFor(ownerB.page, "POST", "/api/offices/current/memberships/invite");
    await ownerB.page.getByRole("button", { name: "초대 보내기" }).click();
    const response = await invited;
    expect(response.status()).toBe(409);
    expect(await response.json()).toMatchObject({ code: "PENDING_MEMBERSHIP_EXISTS" });
    await expect(ownerB.page.getByText(/이 주소로는 지금 초대를 보낼 수 없습니다/)).toBeVisible();
    await captureEvidence(ownerB.page, "j34-invite-conflict.png");

    const join = await pageApi<{ code: string }>(
      deputy.page,
      "POST",
      `/api/offices/${world.b.officeId}/memberships`,
      {},
    );
    expect(join.status).toBe(409);
    expect(join.body.code).toBe("PENDING_MEMBERSHIP_EXISTS");
    const mine = await pageApi<{ officeId: number; status: string }>(
      deputy.page,
      "GET",
      "/api/memberships/me",
    );
    expect(mine.body).toMatchObject({ officeId: world.a.officeId, status: "APPROVED" });
    await deputy.page.goto("/office/join");
    await expect(deputy.page).not.toHaveURL(/\/office\/join/);
  } finally {
    await ownerB.context.close();
    await deputy.context.close();
  }
});

test("직원이 사무소를 찾아 직접 참여를 요청하면 승인 전과 거절 뒤에는 업무 자료를 볼 수 없다", async ({
  browser,
  request,
}) => {
  const applicant = newMember("여정직접신청");
  const { context, page } = await openPublicPage(browser);
  const ownerB = await loginAs(browser, world.b.owner.email);
  const expectNoWork = async () => {
    for (const path of ["/api/home", "/api/customers", "/api/properties", "/api/contracts"]) {
      expect((await pageApi(page, "GET", path)).status, path).toBe(403);
    }
    await page.goto("/customers");
    await expect(page).not.toHaveURL(/\/customers/);
  };
  try {
    await signupViaUi(page, request, applicant);
    await page.goto("/office/join");
    await page.getByRole("radio", { name: "사무소명과 지역" }).click();
    await page.getByLabel("사무소명", { exact: true }).fill(world.b.officeName);
    await page.getByRole("button", { name: "검색", exact: true }).click();
    await page.getByRole("button", { name: `${world.b.officeName} 참여 신청` }).click();
    await confirmLegalNotice(page);
    const sent = responseFor(page, "POST", `/api/offices/${world.b.officeId}/memberships`);
    await page.getByRole("button", { name: "참여 요청", exact: true }).click();
    expect([200, 201]).toContain((await sent).status());
    const done = page.getByRole("dialog", { name: /사무소 참여 요청이 완료되었습니다/ });
    await done.getByRole("button", { name: "확인", exact: true }).click();
    await expect(page).toHaveURL(/\/office\/membership$/);

    await test.step("승인 전에는 업무 화면과 API가 막힌다", expectNoWork);

    await test.step("대표가 요청을 거절하면 신청자에게 거절로 보이고 계속 막힌다", async () => {
      await ownerB.page.goto("/members/requests");
      await ownerB.page.getByRole("button", { name: `${applicant.name} 거절` }).click();
      const dialog = ownerB.page.getByRole("dialog", { name: "참여 요청 거절" });
      await dialog.getByLabel("거절 사유").fill("여정 시험의 참여 거절");
      await dialog.getByRole("button", { name: "거절", exact: true }).click();
      await passStepUpIfAsked(ownerB.page);
      await expect(ownerB.page.getByText("참여 요청을 거절했습니다.")).toBeVisible();
      await page.goto("/office/membership");
      await expect(page.getByText("참여 요청이 거절되었습니다.").first()).toBeVisible();
      await expectNoWork();
    });
  } finally {
    await ownerB.context.close();
    await context.close();
  }
});

test("여정 36 내보내진 구성원이 회원 탈퇴하면 로그인할 수 없고 계정이 탈퇴 상태가 된다", async ({
  browser,
}) => {
  const { context, page } = await loginAs(browser, agent.email, /\/removed$/);
  try {
    const preview = await pageApi<{ isOwner: boolean; isLastOwner: boolean }>(
      page,
      "GET",
      "/api/me/withdrawal-preview",
    );
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({ isOwner: false, isLastOwner: false });
    const me = await pageApi<{ userId: number }>(page, "GET", "/api/me");
    await page.goto("/account/withdrawal");
    await expect(page.getByRole("heading", { name: "회원 탈퇴" })).toBeVisible();
    await page.getByLabel("위 내용을 확인했습니다.").check({ force: true });
    const withdrawn = settled(page, "DELETE", "/api/me");
    await page.getByRole("button", { name: "탈퇴하기" }).click();
    await passStepUpIfAsked(page);
    const response = await withdrawn;
    expect(response.status()).toBeLessThan(300);
    await expect(page).toHaveURL(/\/login\?notice=withdrawn/);
    await expect(page.getByRole("status")).toContainText("회원 탈퇴가 완료되었습니다.");
    await captureEvidence(page, "j36-withdrawn.png");
    expect((await pageApi(page, "GET", "/api/auth/context")).status).toBe(401);

    await page.getByRole("link", { name: "이메일로 로그인하기" }).click();
    await page.getByLabel(/^이메일/).fill(agent.email);
    await page.getByLabel(/^비밀번호/).fill(PASSWORD);
    const login = responseFor(page, "POST", "/api/auth/login");
    await page.getByRole("button", { name: "로그인하기", exact: true }).click();
    const failed = await login;
    expect(failed.status()).toBe(401);
    expect(await failed.json()).toMatchObject({ code: "INVALID_CREDENTIALS" });
    await expect(page.getByText(/이메일 또는 비밀번호가 맞지 않습니다/)).toBeVisible();
    console.log(`J36 withdrawn userId=${me.body.userId}`);
  } finally {
    await context.close();
  }
});
