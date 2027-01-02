import type { Page, Request } from "@playwright/test";
import { expect, test } from "./support/test";
import { clockOffsetMs } from "./support/env";
import { ensureWorld, loginAs, type JourneyWorld } from "./support/journey-world";
import { dbConfigured, sqlExec, sqlValue } from "./support/tenancy-db";

// 홈 오늘 방문 상한(todayVisitLimit), 캘린더 쪽 나눔(visitLimit·visitOffset), 헤더 알림 수(size=25)를
// 실제 BE로 확인한다. 자료는 격리 DB에 사무소 A의 합성 방문·알림만 넣고, 단언은 모두 실제 BE 응답과
// 실제 화면으로 한다. 끝나면 넣은 방문·후보·매물·알림 행을 지운다. 방문을 넣을 조율은 앞선 업무 여정이
// 만든 것을 쓰므로 scripts/launch-trial-real-ci.sh에서 업무 여정 뒤에 돌린다.

test.describe.configure({ mode: "serial", timeout: 300_000 });
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });
test.skip(
  !dbConfigured(),
  "격리 DB(E2E_DB_CONTAINER/E2E_DB_NAME)가 있어야 합성 방문을 넣을 수 있다.",
);

const RUN = Date.now().toString(36).slice(-5);
const SEEDED_VISITS = 23;
const PAGE = 20;

type HomeBody = {
  todayScheduledVisits: Array<{
    scheduleItemId: number;
    coordinationId: number;
    scheduledStartAt: string;
    propertyAddress: string;
    customerName: string;
  }>;
  todayScheduledVisitCount?: number;
  unreadNotificationCount: number;
};
type CalendarBody = {
  visits: Array<{
    scheduleItemId: number;
    coordinationId: number;
    scheduledStartAt: string;
    status: string;
    propertyName: string | null;
  }>;
  visitTotal?: number;
};
type OverviewBody = {
  today: {
    items: Array<{ kind: string; id: number; parentId?: number | null; title?: string | null }>;
    hasMore: boolean;
  };
  recontact?: { items: Array<{ id: number }> } | null;
};
type NotificationBody = { totalElements: number };

let world: JourneyWorld;
const seeded = {
  propertyIds: [] as number[],
  candidateIds: [] as number[],
  scheduledIds: [] as number[],
  noShowId: 0,
  notificationIds: [] as number[],
};

function evidence(name: string, detail: Record<string, unknown>) {
  const line = `HOME-LIMIT ${name} ${JSON.stringify(detail)}`;
  console.log(`SAIRO-EVIDENCE ${line}`);
  test.info().annotations.push({ type: "home limit", description: line });
}

function seoulToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Date.now() + clockOffsetMs()));
}

function ids(text: string): number[] {
  return text
    .split(/\r?\n/)
    .map((line) => Number(line.trim()))
    .filter((id) => Number.isSafeInteger(id) && id > 0);
}

function byContractOrder(a: { scheduledStartAt: string; scheduleItemId: number }, b: typeof a) {
  return (
    Date.parse(a.scheduledStartAt) - Date.parse(b.scheduledStartAt) ||
    a.scheduleItemId - b.scheduleItemId
  );
}

/**
 * 시험이 직접 확인하는 조회. 페이지가 아니라 같은 쿠키를 쓰는 별도 요청 컨텍스트로 보내
 * 화면이 보내는 요청 기록(page.on("request"))에 섞이지 않게 한다.
 */
async function get<T>(page: Page, path: string): Promise<{ status: number; body: T }> {
  const response = await page
    .context()
    .request.get(new URL(path, page.url()).toString(), { failOnStatusCode: false });
  const text = await response.text();
  let body = {} as T;
  try {
    body = JSON.parse(text) as T;
  } catch {
    // 본문이 JSON이 아닌 오류 응답은 상태 코드로만 판단한다.
  }
  return { status: response.status(), body };
}

/** 오늘 같은 사무소의 합성 방문 23건(시각 겹침 포함)과 결과가 기록된 방문 1건을 넣는다. */
function seedVisits(officeId: number, day: string) {
  const coordination = Number(
    sqlValue(
      `select id from visit_coordination where office_id = ${officeId} and status <> 'CANCELLED' order by id desc limit 1`,
    ),
  );
  if (!Number.isSafeInteger(coordination) || coordination <= 0) {
    throw new Error("사무소 A에 취소되지 않은 방문 조율이 없어 합성 방문을 넣을 수 없습니다.");
  }
  const owner = Number(
    sqlValue(
      `select id from office_membership where office_id = ${officeId} and role = 'OWNER' and status = 'APPROVED' order by id limit 1`,
    ),
  );
  seeded.propertyIds = ids(
    sqlExec(`
      INSERT INTO property (office_id, category_id, name, address, address_detail, exclusive_area_sqm,
          supply_area_sqm, occupancy_status, managing_membership_id, registration_stage,
          created_at, updated_at)
      SELECT ${officeId},
          (SELECT min(c.id) FROM property_category c WHERE c.office_id IS NULL),
          '상한검증매물 ${RUN}-' || lpad(g::text, 2, '0'), '가상시 상한로 ' || g, '101호', 30, 36,
          'VACANT', ${owner}, 'ACTIVE', now(), now()
      FROM generate_series(1, ${SEEDED_VISITS}) g
      RETURNING id;`),
  );
  expect(seeded.propertyIds).toHaveLength(SEEDED_VISITS);
  seeded.candidateIds = ids(
    sqlExec(`
      INSERT INTO visit_candidate_property
          (coordination_id, office_id, property_id, property_office_id, sort_order)
      SELECT ${coordination}, ${officeId}, p.id, ${officeId}, 900 + row_number() OVER (ORDER BY p.id)
      FROM property p WHERE p.id IN (${seeded.propertyIds.join(",")})
      RETURNING id;`),
  );
  expect(seeded.candidateIds).toHaveLength(SEEDED_VISITS);
  // 세 건씩 같은 시각에 두어 id 순 정렬도 확인하고, 늦은 시각부터 넣어 id 순과 시각 순을 어긋나게 한다.
  seeded.scheduledIds = ids(
    sqlExec(`
      INSERT INTO visit_schedule_item (coordination_id, office_id, candidate_property_id,
          scheduled_start_at, scheduled_end_at, sort_order)
      SELECT ${coordination}, ${officeId}, x.id,
          ((DATE '${day}' + TIME '09:00') AT TIME ZONE 'Asia/Seoul') + ((x.g - 1) / 3) * interval '15 minutes',
          ((DATE '${day}' + TIME '09:30') AT TIME ZONE 'Asia/Seoul') + ((x.g - 1) / 3) * interval '15 minutes',
          900 + x.g
      FROM (SELECT c.id, row_number() OVER (ORDER BY c.id) AS g FROM visit_candidate_property c
            WHERE c.id IN (${seeded.candidateIds.join(",")})) x
      ORDER BY x.g DESC
      RETURNING id;`),
  );
  expect(seeded.scheduledIds).toHaveLength(SEEDED_VISITS);
  seeded.noShowId =
    ids(
      sqlExec(`
        INSERT INTO visit_schedule_item (coordination_id, office_id, candidate_property_id,
            scheduled_start_at, scheduled_end_at, sort_order, result)
        VALUES (${coordination}, ${officeId}, ${seeded.candidateIds[0]},
            (DATE '${day}' + TIME '08:30') AT TIME ZONE 'Asia/Seoul',
            (DATE '${day}' + TIME '08:45') AT TIME ZONE 'Asia/Seoul', 899, 'NO_SHOW')
        RETURNING id;`),
    )[0] ?? 0;
  expect(seeded.noShowId).toBeGreaterThan(0);
  return coordination;
}

function cleanupVisits() {
  const items = [...seeded.scheduledIds, seeded.noShowId].filter((id) => id > 0);
  if (items.length) sqlExec(`DELETE FROM visit_schedule_item WHERE id IN (${items.join(",")});`);
  if (seeded.candidateIds.length)
    sqlExec(`DELETE FROM visit_candidate_property WHERE id IN (${seeded.candidateIds.join(",")});`);
  seeded.scheduledIds = [];
  seeded.noShowId = 0;
  seeded.candidateIds = [];
  if (seeded.propertyIds.length) {
    // 후보를 먼저 지웠으므로 이 매물에 붙은 자료는 없다. 지우지 못하면 시험 실패로 드러낸다.
    const ids = seeded.propertyIds;
    seeded.propertyIds = [];
    sqlExec(`DELETE FROM property WHERE id IN (${ids.join(",")});`);
  }
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

function cleanupNotifications() {
  if (!seeded.notificationIds.length) return;
  const ids = seeded.notificationIds;
  seeded.notificationIds = [];
  sqlExec(`DELETE FROM notification WHERE id IN (${ids.join(",")});`);
}

test.afterAll(() => {
  // 실패해도 다음 시험의 건수에 남지 않도록 넣은 행을 지운다. 한쪽 정리가 실패해도 다른 쪽은 지운다.
  try {
    cleanupVisits();
  } finally {
    cleanupNotifications();
  }
});

test("홈 오늘 방문 20건 상한과 캘린더 20건씩 받기가 실서버에서 누락·중복 없이 같은 순서다", async ({
  browser,
}) => {
  const day = seoulToday();
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    const homeBefore = await get<HomeBody>(page, "/api/home");
    expect(homeBefore.status).toBe(200);
    expect(typeof homeBefore.body.todayScheduledVisitCount, "BE가 전체 건수를 준다").toBe("number");
    const calendarBefore = await get<CalendarBody>(page, `/api/home/calendar?date=${day}`);
    expect(calendarBefore.status).toBe(200);
    expect(typeof calendarBefore.body.visitTotal, "BE가 그날 전체 건수를 준다").toBe("number");
    const homeBase = homeBefore.body.todayScheduledVisitCount ?? 0;
    const calendarBase = calendarBefore.body.visitTotal ?? 0;

    seedVisits(world.a.officeId, day);
    const homeTotal = homeBase + SEEDED_VISITS;
    const calendarTotal = calendarBase + SEEDED_VISITS + 1;

    // 홈: 상한 20건은 상한 없는 목록의 앞 20건과 같고, 전체 건수는 상한과 관계없다.
    const homeAll = await get<HomeBody>(page, "/api/home");
    const home20 = await get<HomeBody>(page, `/api/home?todayVisitLimit=${PAGE}`);
    expect(homeAll.status).toBe(200);
    expect(home20.status).toBe(200);
    expect(homeAll.body.todayScheduledVisitCount).toBe(homeTotal);
    expect(home20.body.todayScheduledVisitCount).toBe(homeTotal);
    expect(homeAll.body.todayScheduledVisits).toHaveLength(homeTotal);
    expect(home20.body.todayScheduledVisits).toHaveLength(PAGE);
    const homeAllIds = homeAll.body.todayScheduledVisits.map((v) => v.scheduleItemId);
    expect(home20.body.todayScheduledVisits.map((v) => v.scheduleItemId)).toEqual(
      homeAllIds.slice(0, PAGE),
    );
    expect([...homeAll.body.todayScheduledVisits].sort(byContractOrder)).toEqual(
      homeAll.body.todayScheduledVisits,
    );
    for (const id of seeded.scheduledIds) expect(homeAllIds).toContain(id);
    expect(homeAllIds, "결과가 기록된 방문은 오늘 방문 목록에 없다").not.toContain(seeded.noShowId);

    // 캘린더: 20건씩 받은 쪽을 이으면 상한 없는 목록과 같고, 누락·중복이 없다.
    const calendarAll = await get<CalendarBody>(page, `/api/home/calendar?date=${day}`);
    expect(calendarAll.status).toBe(200);
    expect(calendarAll.body.visitTotal).toBe(calendarTotal);
    expect(calendarAll.body.visits).toHaveLength(calendarTotal);
    const pages: number[][] = [];
    for (let offset = 0; offset < calendarTotal; offset += PAGE) {
      const path =
        offset === 0
          ? `/api/home/calendar?date=${day}&visitLimit=${PAGE}`
          : `/api/home/calendar?date=${day}&visitLimit=${PAGE}&visitOffset=${offset}`;
      const part = await get<CalendarBody>(page, path);
      expect(part.status, path).toBe(200);
      expect(part.body.visitTotal, path).toBe(calendarTotal);
      expect(part.body.visits, path).toHaveLength(Math.min(PAGE, calendarTotal - offset));
      pages.push(part.body.visits.map((v) => v.scheduleItemId));
    }
    const joined = pages.flat();
    expect(new Set(joined).size, "쪽 사이 중복 없음").toBe(joined.length);
    expect(joined).toEqual(calendarAll.body.visits.map((v) => v.scheduleItemId));
    expect([...calendarAll.body.visits].sort(byContractOrder)).toEqual(calendarAll.body.visits);
    for (const id of homeAllIds)
      expect(joined, "홈 방문은 모두 캘린더에서 볼 수 있다").toContain(id);
    expect(calendarAll.body.visits.find((v) => v.scheduleItemId === seeded.noShowId)?.status).toBe(
      "NO_SHOW",
    );

    // 서버가 거절하는 요청 형태: FE는 보내지 않지만 계약이 바뀌지 않았는지 확인한다.
    for (const [path, expected] of [
      [`/api/home/calendar?date=${day}&visitOffset=0`, 400],
      [`/api/home/calendar?date=${day}&visitLimit=0`, 400],
      [`/api/home/calendar?date=${day}&visitLimit=101`, 400],
      [`/api/home?todayVisitLimit=0`, 400],
      [`/api/home?todayVisitLimit=101`, 400],
    ] as const) {
      expect((await get(page, path)).status, path).toBe(expected);
    }

    // 홈 한눈에 보기가 켜진 서버에서는 화면이 새 홈을 연다. 꺼진 서버에서는 기존 홈을 그대로 확인한다.
    const features = await get<{ homeOverview?: boolean }>(page, "/api/work/features");
    const isOverview = features.status === 200 && features.body.homeOverview === true;
    const overview = isOverview ? await get<OverviewBody>(page, "/api/home/overview") : null;
    if (overview) {
      expect(overview.status).toBe(200);
      const todayVisitIds = overview.body.today.items
        .filter((item) => item.kind === "VISIT")
        .map((item) => item.id);
      expect(overview.body.today.items, "한눈에 보기는 앞 20건만 준다").toHaveLength(PAGE);
      expect(overview.body.today.hasMore, "나머지가 더 있음을 알린다").toBe(true);
      expect(todayVisitIds.length, "오늘 방문이 한눈에 보기에 온다").toBeGreaterThan(0);
      expect(todayVisitIds, "홈 요약과 같은 순서의 앞부분이다").toEqual(
        homeAllIds.slice(0, todayVisitIds.length),
      );
    }

    // 화면: 홈 건수 카드는 전체 건수, 목록은 20건, 캘린더는 더 보기로 끝까지 이어 받는다.
    const homeRequests: string[] = [];
    const calendarRequests: string[] = [];
    const record = (request: Request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/home") homeRequests.push(url.search);
      if (url.pathname === "/api/home/calendar") calendarRequests.push(url.search);
    };
    const calendarResponse = (offset: number | null) =>
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          url.pathname === "/api/home/calendar" &&
          url.searchParams.get("date") === day &&
          url.searchParams.get("visitOffset") === (offset === null ? null : String(offset)) &&
          response.status() === 200
        );
      });
    page.on("request", record);
    try {
      const firstPage = calendarResponse(null);
      await page.goto("/home");
      await firstPage;
      const totalCard = page.getByRole("link", { name: `오늘 방문 목록 ${homeTotal}건` });
      if (overview) {
        const today = page.getByRole("region", { name: "오늘 일정과 업무" });
        const recontact = new Set(overview.body.recontact?.items.map((item) => item.id));
        const expected = overview.body.today.items.filter(
          (item) => item.kind !== "TASK" || !recontact.has(item.id),
        );
        await expect(today.getByRole("listitem")).toHaveCount(expected.length);
        await expect(today.getByText("더 있음", { exact: true })).toBeVisible();
        await expect(today.getByRole("link", { name: "캘린더에서 오늘 보기" })).toBeVisible();
        const visitHrefs = await today
          .locator('li a[href^="/coordinations/"]')
          .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
        expect(visitHrefs).toEqual(
          expected
            .filter((item) => item.kind === "VISIT")
            .map((item) => `/coordinations/${item.parentId}`),
        );
        // 전체 건수는 현황을 펼칠 때만 기존 홈 요약으로 받는다.
        await expect(totalCard).toHaveCount(0);
        expect(homeRequests).not.toContain(`?todayVisitLimit=${PAGE}`);
        await page.getByRole("button", { name: "방문·계약 현황 보기" }).click();
        await expect(totalCard).toBeVisible();
        expect(homeRequests).toContain(`?todayVisitLimit=${PAGE}`);
      } else {
        await expect(totalCard).toBeVisible();
        await expect(
          page.getByRole("link", {
            name: `오늘 방문 전체 ${homeTotal.toLocaleString("ko-KR")}건은 캘린더에서 보기`,
          }),
        ).toBeVisible();
        const work = page.getByRole("region", { name: "오늘 업무 리스트" });
        const homeLinks = work.locator('li a[href^="/coordinations/"]');
        await expect(homeLinks).toHaveCount(PAGE);
        // 홈 목록은 실제 BE 상한 응답의 앞 20건과 같은 순서·주소·고객·조율 링크다.
        const homeHrefs = await homeLinks.evaluateAll((links) =>
          links.map((link) => link.getAttribute("href")),
        );
        const homeTexts = await homeLinks.allInnerTexts();
        home20.body.todayScheduledVisits.forEach((visit, index) => {
          expect(homeHrefs[index], `홈 ${index + 1}번째 방문 링크`).toBe(
            `/coordinations/${visit.coordinationId}`,
          );
          expect(homeTexts[index], `홈 ${index + 1}번째 방문`).toContain(visit.propertyAddress);
          expect(homeTexts[index], `홈 ${index + 1}번째 방문`).toContain(visit.customerName);
        });
        expect(homeRequests).toContain(`?todayVisitLimit=${PAGE}`);
      }

      const calendar = page.getByRole("region", { name: "캘린더" });
      const visitLinks = calendar.locator('li a[href^="/coordinations/"]');
      await expect(visitLinks).toHaveCount(PAGE);
      const pageCount = Math.ceil(calendarTotal / PAGE);
      for (let shown = PAGE; shown < calendarTotal; shown += PAGE) {
        const more = calendar.getByRole("button", {
          name: `방문 더 보기 (${shown.toLocaleString("ko-KR")}/${calendarTotal.toLocaleString("ko-KR")}건)`,
        });
        await expect(more).toBeEnabled();
        // 다음 쪽은 앞 쪽 마지막 방문 1건을 겹쳐 받는다.
        const next = calendarResponse(shown - 1);
        await more.click();
        await next;
        await expect(visitLinks).toHaveCount(Math.min(shown + PAGE, calendarTotal));
      }
      await expect(calendar.getByRole("button", { name: /^방문 더 보기/ })).toHaveCount(0);
      await expect(calendar.getByText(/빠진 방문이 있을 수 있습니다/)).toHaveCount(0);
      // 화면의 방문 순서와 이름이 실제 BE의 그날 전체 목록과 같다.
      const expectedNames = calendarAll.body.visits.map(
        (visit) => visit.propertyName?.trim() || "상세에서 방문 대상 확인",
      );
      const shownTexts = await visitLinks.allInnerTexts();
      const shownHrefs = await visitLinks.evaluateAll((links) =>
        links.map((link) => link.getAttribute("href")),
      );
      expect(shownTexts).toHaveLength(expectedNames.length);
      expectedNames.forEach((name, index) => {
        expect(shownTexts[index], `캘린더 ${index + 1}번째 방문`).toContain(name);
        expect(shownHrefs[index], `캘린더 ${index + 1}번째 방문 링크`).toBe(
          `/coordinations/${calendarAll.body.visits[index]?.coordinationId}`,
        );
      });
      expect(calendarRequests).toHaveLength(pageCount);
    } finally {
      page.off("request", record);
    }
    // 홈 진입부터 캘린더 마지막 쪽까지 화면이 보낸 모든 /api/home 요청에 상한이 있어야 한다.
    // 세션 확인은 1, 홈 요약은 20이다. 상한 없는 홈 요청이 함께 나가는 회귀를 잡는다.
    const allowedHomeQueries = new Set(["?todayVisitLimit=1", `?todayVisitLimit=${PAGE}`]);
    expect(
      homeRequests.filter((query) => !allowedHomeQueries.has(query)),
      "상한 없는 홈 요청",
    ).toEqual([]);
    calendarRequests.forEach((search, index) => {
      const params = new URLSearchParams(search);
      if (index === 0) {
        expect(params.get("visitLimit"), search).toBe(String(PAGE));
        expect(params.has("visitOffset"), search).toBe(false);
      } else {
        expect(params.get("visitLimit"), search).toBe(String(PAGE + 1));
        expect(params.get("visitOffset"), search).toBe(String(index * PAGE - 1));
      }
    });
    // 넣은 방문은 시작할 때의 서울 날짜 기준이다. 시험 중 자정이 지났으면 다른 날을 본 것이므로 실패로 드러낸다.
    expect(seoulToday(), "시험 중 서울 자정이 지났다. 다시 실행한다.").toBe(day);
    evidence("visits", {
      day,
      home: isOverview ? "overview" : "classic",
      homeTotal,
      calendarTotal,
      calendarPages: pages.map((p) => p.length),
      calendarRequests,
      homeRequests,
    });
  } finally {
    try {
      cleanupVisits();
    } finally {
      await context.close();
    }
  }
});

test("헤더 알림 수는 홈 요약 없이 size=25 건수로 받고 홈 요약과 같으며 읽으면 함께 줄어든다", async ({
  browser,
}) => {
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    const userId = Number(
      sqlValue(
        `select id from app_user where lower(email) = lower('${world.a.owner.email.replace(/'/g, "''")}')`,
      ),
    );
    expect(userId).toBeGreaterThan(0);
    seeded.notificationIds = ids(
      sqlExec(`
        INSERT INTO notification (office_id, recipient_user_id, notification_type, message, target_type)
        SELECT ${world.a.officeId}, ${userId}, 'NOTICE', '알림 건수 검증 ${RUN}-' || g, 'NONE'
        FROM generate_series(1, 3) g
        RETURNING id;`),
    );
    expect(seeded.notificationIds).toHaveLength(3);

    async function counts() {
      const home = await get<HomeBody>(page, "/api/home?todayVisitLimit=1");
      const list = await get<NotificationBody>(
        page,
        "/api/notifications?unreadOnly=true&page=0&size=25",
      );
      expect(home.status).toBe(200);
      expect(list.status).toBe(200);
      return { home: home.body.unreadNotificationCount, list: list.body.totalElements };
    }
    const before = await counts();
    expect(before.list).toBe(before.home);
    expect(before.home).toBeGreaterThanOrEqual(3);
    expect(
      (await get(page, "/api/notifications?unreadOnly=true&page=0&size=1")).status,
      "서버는 25·50·100 밖의 쪽 크기를 거절한다",
    ).toBe(400);

    // 화면: 고객 목록 같은 다른 사무소 화면에서 헤더는 /api/home을 부르지 않는다.
    // 시험의 직접 조회는 별도 요청 컨텍스트로 보내므로, 화면 요청은 처음 이동부터 끝까지 기록한다.
    const homeCalls: string[] = [];
    const notificationCalls: string[] = [];
    const record = (request: Request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/home") homeCalls.push(url.search);
      if (url.pathname === "/api/notifications") notificationCalls.push(url.search);
    };
    const unreadCount = () =>
      page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          response.request().method() === "GET" &&
          url.pathname === "/api/notifications" &&
          url.searchParams.get("unreadOnly") === "true" &&
          response.status() === 200
        );
      });
    const bell = (unread: number) =>
      page.getByRole("button", {
        name: unread > 0 ? `알림 열기, 읽지 않은 알림 ${unread}건` : "알림 열기",
      });
    const target = seeded.notificationIds[0];
    const message = sqlValue(`select message from notification where id = ${target}`);
    let after = before;
    page.on("request", record);
    try {
      const firstCount = unreadCount();
      await page.goto("/customers");
      await firstCount;
      await expect(bell(before.list)).toBeVisible();

      // 패널에서 읽음 처리하면 새로 고치지 않아도 헤더 건수가 바로 준다.
      await bell(before.list).click();
      const panel = page.getByRole("dialog", { name: "알림" });
      const recount = unreadCount();
      await panel.getByRole("button", { name: `${message} 읽음 처리` }).click();
      await recount;
      await expect(bell(before.list - 1)).toBeVisible();
      after = await counts();
      expect(after.home).toBe(before.home - 1);
      expect(after.list).toBe(after.home);
      await panel.getByRole("button", { name: "알림 닫기" }).click();

      const reloaded = unreadCount();
      await page.reload();
      await reloaded;
      await expect(bell(after.list)).toBeVisible();
      // 늦게 시작하는 요청까지 기록에 들어오도록 네트워크가 잠잠해질 때까지 기다린다.
      await page
        .waitForLoadState("networkidle", { timeout: 15_000 })
        .catch(() => evidence("networkidle-timeout", { url: page.url() }));
    } finally {
      page.off("request", record);
    }
    expect(homeCalls, "헤더와 알림 패널이 홈 요약을 부르지 않는다").toEqual([]);
    expect(notificationCalls).toContain("?unreadOnly=true&page=0&size=25");
    evidence("notifications", { before, after, notificationCalls });
  } finally {
    try {
      cleanupNotifications();
    } finally {
      await context.close();
    }
  }
});
