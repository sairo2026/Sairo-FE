import type { Page, Request } from "@playwright/test";
import { expect, test } from "./support/test";
import { clockOffsetMs } from "./support/env";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs, type JourneyWorld } from "./support/journey-world";
import { dbConfigured, sqlExec, sqlValue } from "./support/tenancy-db";

// 홈 오늘 방문 상한(todayVisitLimit), 캘린더 쪽 나눔(visitLimit·visitOffset), 헤더 알림 수(size=25)를
// 실제 BE로 확인한다. 자료는 격리 DB에 사무소 A의 합성 방문·알림만 넣고, 단언은 모두 실제 BE 응답과
// 실제 화면으로 한다. 끝나면 넣은 방문·후보·알림 행을 지운다. 후보에 쓴 합성 매물은 이 시험이 업무 여정의
// 마지막에 돌기 때문에 남겨 둔다(지우면 매물 쪽 연결 자료와 얽힐 수 있다).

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
  todayScheduledVisits: Array<{ scheduleItemId: number; scheduledStartAt: string }>;
  todayScheduledVisitCount?: number;
  unreadNotificationCount: number;
};
type CalendarBody = {
  visits: Array<{ scheduleItemId: number; scheduledStartAt: string; status: string }>;
  visitTotal?: number;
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

async function get<T>(page: Page, path: string) {
  const result = await pageApi<T>(page, "GET", path);
  return result;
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
  seeded.propertyIds = [];
}

test.beforeAll(async ({ browser, request }) => {
  test.setTimeout(900_000);
  world = await ensureWorld(browser, request);
});

test.afterAll(() => {
  // 실패해도 다음 시험의 건수에 남지 않도록 넣은 행을 지운다.
  cleanupVisits();
  if (seeded.notificationIds.length) {
    sqlExec(`DELETE FROM notification WHERE id IN (${seeded.notificationIds.join(",")});`);
    seeded.notificationIds = [];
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

    // 화면: 홈 건수 카드는 전체 건수, 목록은 20건, 캘린더는 더 보기로 끝까지 이어 받는다.
    const calendarRequests: string[] = [];
    const record = (request: Request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/home/calendar") calendarRequests.push(url.search);
    };
    page.on("request", record);
    await page.goto("/home");
    await expect(page.getByRole("link", { name: `오늘 방문 목록 ${homeTotal}건` })).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: `오늘 방문 전체 ${homeTotal.toLocaleString("ko-KR")}건은 캘린더에서 보기`,
      }),
    ).toBeVisible();
    const calendar = page.getByRole("region", { name: "캘린더" });
    const visitLinks = calendar.locator('li a[href^="/coordinations/"]');
    await expect(visitLinks).toHaveCount(PAGE);
    while (true) {
      const more = calendar.getByRole("button", { name: /^방문 더 보기/ });
      if (!(await more.isVisible())) break;
      const shown = await visitLinks.count();
      await expect(more).toHaveAccessibleName(
        `방문 더 보기 (${shown.toLocaleString("ko-KR")}/${calendarTotal.toLocaleString("ko-KR")}건)`,
      );
      await more.click();
      await expect(visitLinks).toHaveCount(Math.min(shown + PAGE, calendarTotal));
    }
    await expect(visitLinks).toHaveCount(calendarTotal);
    page.off("request", record);
    for (const search of calendarRequests) {
      const params = new URLSearchParams(search);
      expect(params.get("visitLimit"), search).toBe(String(PAGE));
      if (params.has("visitOffset"))
        expect(Number(params.get("visitOffset")), search).toBeGreaterThan(0);
    }
    evidence("visits", {
      day,
      homeTotal,
      calendarTotal,
      calendarPages: pages.map((p) => p.length),
      calendarRequests,
    });
  } finally {
    cleanupVisits();
    await context.close();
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
    // 시험이 직접 부르는 API(pageApi)도 같은 페이지 요청으로 잡히므로, 화면을 열고 그릴 때만 기록한다.
    const homeCalls: string[] = [];
    const notificationCalls: string[] = [];
    const record = (request: Request) => {
      const url = new URL(request.url());
      if (url.pathname === "/api/home") homeCalls.push(url.search);
      if (url.pathname === "/api/notifications") notificationCalls.push(url.search);
    };
    async function renderWhileRecording(open: () => Promise<unknown>, unread: number) {
      page.on("request", record);
      try {
        await open();
        await expect(
          page.getByRole("button", {
            name: unread > 0 ? `알림 열기, 읽지 않은 알림 ${unread}건` : "알림 열기",
          }),
        ).toBeVisible();
        // 화면이 늦게 보내는 요청까지 잡도록 네트워크가 잠잠해질 때까지 기다린다.
        await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
      } finally {
        page.off("request", record);
      }
    }

    await renderWhileRecording(() => page.goto("/customers"), before.list);
    expect(homeCalls, "헤더가 홈 요약을 부르지 않는다").toEqual([]);
    expect(notificationCalls).toContain("?unreadOnly=true&page=0&size=25");

    const target = seeded.notificationIds[0];
    const read = await pageApi(page, "POST", `/api/notifications/${target}/read`);
    expect([200, 204]).toContain(read.status);
    const after = await counts();
    expect(after.home).toBe(before.home - 1);
    expect(after.list).toBe(after.home);
    await renderWhileRecording(() => page.reload(), after.list);
    expect(homeCalls, "다시 불러와도 헤더는 홈 요약을 부르지 않는다").toEqual([]);
    evidence("notifications", { before, after, notificationCalls });
  } finally {
    if (seeded.notificationIds.length) {
      sqlExec(`DELETE FROM notification WHERE id IN (${seeded.notificationIds.join(",")});`);
      seeded.notificationIds = [];
    }
    await context.close();
  }
});
