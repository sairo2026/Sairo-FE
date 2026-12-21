import { randomUUID } from "node:crypto";
import type { Browser, APIRequestContext, Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";
import { dbConfigured, sqlExec, sqlValue } from "./support/tenancy-db";
import {
  postSlice,
  probeSliceErrors,
  proveAccessBeyondLimit,
  requestExactCount,
  traverseWholeList,
} from "./support/capped-count";
import type { ListKind } from "./support/capped-count";
import { expectTimeOrdered } from "./support/capped-count-order";

/**
 * 1만 건 너머 접근의 실BE 확인(체크리스트 C·D·E절). browser-scale.spec.ts가 사무소 A에 넣은 대규모 합성 자료를 그대로 쓰므로
 * 같은 실행에서 그 뒤에 돌린다(자료를 다시 넣지 않는다). 규모 자료는 읽기만 하고, 삭제 시험은 이 시험이 만든 별도 합성 고객에서만 한다.
 * 지연은 기록일 뿐 판정하지 않는다. 로그에는 건수·시간·상태만 남기고 cursor·항목 번호는 남기지 않는다.
 */
test.skip(
  process.env.E2E_BROWSER_SCALE !== "1" || !dbConfigured(),
  "E2E_BROWSER_SCALE=1 과 격리 DB가 필요하다(browser-scale.spec.ts가 만든 자료를 쓴다)",
);
test.describe.configure({ mode: "serial" });
test.use({ actionTimeout: 60_000, navigationTimeout: 90_000 });

const ROWS = Number(process.env.E2E_BROWSER_SCALE_ROWS ?? "200000");
const SIZE = 25;

/** BE 계약이 받는 정렬 6종(기본 정렬 포함). 시간 정렬은 DB 값으로 순서를 따로 대조한다. */
const SORTS: Array<{
  sort: string | undefined;
  column?: "created_at" | "updated_at";
  desc?: boolean;
}> = [
  { sort: undefined, column: "updated_at", desc: true },
  { sort: "updatedAt,asc", column: "updated_at", desc: false },
  { sort: "createdAt,desc", column: "created_at", desc: true },
  { sort: "createdAt,asc", column: "created_at", desc: false },
  { sort: "name,asc" },
  { sort: "name,desc" },
];

function evidence(name: string, detail: Record<string, unknown>) {
  const line = `CAPPED-COUNT ${name} ${JSON.stringify(detail)}`;
  console.log(`SAIRO-EVIDENCE ${line}`);
  test.info().annotations.push({ type: "capped count", description: line });
}

async function withOwner<T>(
  browser: Browser,
  request: APIRequestContext,
  run: (page: Page, officeId: number) => Promise<T>,
): Promise<T> {
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.a.owner.email);
  try {
    return await run(page, world.a.officeId);
  } finally {
    await context.close();
  }
}

/** 규모 자료가 실제로 들어 있는지(다른 시험이 먼저 돌았는지)를 DB로 확인한다. */
function expectScaleSeeded(officeId: number) {
  const customers = Number(
    sqlValue(
      `select count(*) from customer where office_id = ${officeId} and data_source = 'PERF'`,
    ),
  );
  const properties = Number(
    sqlValue(
      `select count(*) from property where office_id = ${officeId} and name like '규모매물 %'`,
    ),
  );
  expect(customers, "browser-scale 시험이 넣은 규모 고객이 있어야 한다").toBeGreaterThanOrEqual(
    ROWS,
  );
  expect(properties, "browser-scale 시험이 넣은 규모 매물이 있어야 한다").toBeGreaterThanOrEqual(
    ROWS,
  );
}

/** 정확한 전체 건수. 고객은 화면의 정확한 건수 작업으로, 매물은 상한 없는 건수 조회로 센다. */
async function exactTotal(page: Page, kind: ListKind): Promise<number> {
  if (kind === "customers") {
    await page.goto("/customers");
    await expect(page.getByText("10,000명 이상")).toBeVisible({ timeout: 90_000 });
    return (await requestExactCount(page, "customers")).totalElements;
  }
  const result = await pageApi<{ totalElements: number; capped?: boolean }>(
    page,
    "POST",
    "/api/properties/count",
    { criteria: {} },
  );
  expect(result.status).toBe(200);
  expect(result.body.capped === true, "매물 필터 없음·보관 아님은 정확한 건수").toBe(false);
  return result.body.totalElements;
}

const KINDS: ListKind[] = ["customers", "properties"];

test("정렬 6종 모두에서 쪽 번호와 cursor가 1만 건 너머까지 같은 항목·순서를 준다", async ({
  browser,
  request,
}) => {
  test.setTimeout(1_200_000);
  await withOwner(browser, request, async (page, officeId) => {
    expectScaleSeeded(officeId);
    for (const kind of KINDS) {
      const total = await exactTotal(page, kind);
      evidence(`${kind} 정확한 전체 건수`, { totalThousands: Math.round(total / 1_000) });
      for (const entry of SORTS) {
        const label = `${kind} 정렬 ${entry.sort ?? "기본"}`;
        const orderedIds: string[] = [];
        const proof = await proveAccessBeyondLimit(page, kind, total, {
          size: SIZE,
          pages: 4,
          repeats: 1,
          sort: entry.sort,
          onOrderedIds: (ids) => orderedIds.push(...ids),
        });
        let order: { items: number; ties: number } | undefined;
        if (entry.column) {
          order = expectTimeOrdered(kind, entry.column, entry.desc === true, orderedIds, label);
        }
        evidence(`${label} 1만 건 너머`, { ...proof, order });
      }
    }
  });
});

test("처음에서 끝까지(앞으로)와 끝에서 처음까지(뒤로) 모든 항목이 중복·누락 없이 정확한 역순이다", async ({
  browser,
  request,
}) => {
  // 쪽 수가 행 수에 비례한다(100만 행 = 종류당 1만 쪽×2방향). 100만 행 산술(매물 쪽당 p50 수십~170ms×2만 쪽 + 고객)로 100분을 둔다(단언 불변).
  test.setTimeout(6_000_000);
  await withOwner(browser, request, async (page, officeId) => {
    expectScaleSeeded(officeId);
    for (const kind of KINDS) {
      const total = await exactTotal(page, kind);
      const walked = await traverseWholeList(page, kind, total, { size: 100 });
      expect(walked.items).toBe(total);
      evidence(`${kind} 전체 훑기`, {
        itemsThousands: Math.round(walked.items / 1_000),
        pages: walked.pages,
        forward: walked.forward,
        backward: walked.backward,
      });
    }
  });
});

test("잘못된 이동 요청은 400 INVALID_REQUEST와 문제 필드(cursor·edge·size)로 거절된다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  await withOwner(browser, request, async (page) => {
    for (const kind of KINDS) {
      const first = await postSlice(page, kind, { criteria: {}, size: SIZE, page: 0 });
      expect(first.data.nextCursor).toBeTruthy();
      const cases = await probeSliceErrors(page, kind, first.data.nextCursor as string);
      evidence(`${kind} 오류 형태`, { cases });
    }
  });
});

type OldList = { items?: unknown[]; totalElements?: number; capped?: boolean; hasNext?: boolean };

test("구 번들(fa8fc81a)이 쓰는 GET 목록이 새 BE에서 같은 모양이고 구 FE의 마지막 쪽이 비어 있지 않다", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  await withOwner(browser, request, async (page, officeId) => {
    expectScaleSeeded(officeId);
    for (const [kind, keyword] of [
      ["customers", "규모고객 19999"],
      ["properties", "규모매물 19999"],
    ] as const) {
      const first = await pageApi<OldList>(page, "GET", `/api/${kind}?page=0&size=${SIZE}`);
      expect(first.status, `${kind} GET 목록 상태`).toBe(200);
      expect(Array.isArray(first.body.items), `${kind} GET 목록 items`).toBe(true);
      expect(first.body.items?.length).toBe(SIZE);
      const total = first.body.totalElements;
      expect(Number.isInteger(total), `${kind} GET 목록 totalElements`).toBe(true);
      // 구 FE는 총 건수(상한에 걸리면 하한값)로 마지막 쪽을 계산한다. 그 쪽은 비어 있지 않아야 한다.
      const lastPage = Math.ceil((total as number) / SIZE) - 1;
      const last = await pageApi<OldList>(
        page,
        "GET",
        `/api/${kind}?page=${lastPage}&size=${SIZE}`,
      );
      expect(last.status, `${kind} GET 마지막 쪽 상태`).toBe(200);
      expect(
        last.body.items?.length ?? 0,
        `${kind} 구 FE 마지막 쪽이 비어 있지 않다`,
      ).toBeGreaterThan(0);
      const searched = await pageApi<OldList>(
        page,
        "GET",
        `/api/${kind}?page=0&size=${SIZE}&keyword=${encodeURIComponent(keyword)}`,
      );
      expect(searched.status, `${kind} GET 키워드 검색 상태`).toBe(200);
      expect(searched.body.items?.length ?? 0).toBeGreaterThan(0);
      evidence(`${kind} 구 번들 GET 목록`, {
        totalThousands: Math.round((total as number) / 1_000),
        capped: first.body.capped ?? null,
        hasNext: first.body.hasNext ?? null,
        lastPageItems: last.body.items?.length ?? 0,
        keywordHits: searched.body.items?.length ?? 0,
      });
    }
  });
});

test("이동 중 항목이 삭제되어 빈 쪽이 오면 hasPrevious만 남고 cursor는 없다(합성 고객 구간)", async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  await withOwner(browser, request, async (page, officeId) => {
    const owner = Number(
      sqlValue(
        `select id from office_membership where office_id = ${officeId} and role = 'OWNER' and status = 'APPROVED' order by id limit 1`,
      ),
    );
    expect(Number.isSafeInteger(owner) && owner > 0, "사무소 소유자").toBe(true);
    // 숫자만으로 된 짧은 검색어는 서버가 따로 처리하므로, 숫자가 섞이지 않게 영문자만으로 고유 표지를 만든다.
    const tag = `삭제시험${randomUUID()
      .replace(/[^a-f]/g, "")
      .slice(0, 8)
      .padEnd(8, "x")}`;
    const COUNT = 60;
    sqlExec(`
      INSERT INTO customer (office_id, is_corporation, name, managing_membership_id, phone,
          data_source, data_purpose, retention_until, created_at, updated_at)
      SELECT ${officeId}, false, '${tag} ' || g, ${owner}, '000-0000-' || lpad(g::text, 4, '0'),
          'PERF', 'PERF', current_date + 1825, now(), now()
      FROM generate_series(1, ${COUNT}) g;
    `);
    try {
      const criteria = { keyword: tag };
      const first = await postSlice(page, "customers", { criteria, size: SIZE, page: 0 });
      expect(first.ids.length).toBe(SIZE);
      expect(first.data.hasNext).toBe(true);
      const cursor = first.data.nextCursor as string;
      expect(cursor).toBeTruthy();
      const lastPage = await postSlice(page, "customers", { criteria, size: SIZE, page: 2 });
      expect(lastPage.ids.length, "합성 구간의 마지막 쪽").toBe(COUNT - 2 * SIZE);

      // 이동하는 사이 이 합성 구간의 고객이 모두 삭제된다.
      sqlExec(`DELETE FROM customer WHERE office_id = ${officeId} AND name LIKE '${tag} %'`);

      const byCursor = await postSlice(page, "customers", { criteria, size: SIZE, cursor });
      const byPage = await postSlice(page, "customers", { criteria, size: SIZE, page: 2 });
      for (const [label, result] of [
        ["cursor 이동", byCursor],
        ["쪽 번호 이동", byPage],
      ] as const) {
        expect(result.ids.length, `${label}: 삭제 뒤 빈 쪽`).toBe(0);
        expect(result.data.hasNext, `${label}: 다음 쪽 없음`).toBe(false);
        expect(result.data.hasPrevious, `${label}: 이전 쪽 표지는 남는다`).toBe(true);
        expect(Boolean(result.data.nextCursor), `${label}: 다음 cursor 없음`).toBe(false);
        expect(Boolean(result.data.prevCursor), `${label}: 이전 cursor 없음`).toBe(false);
      }
      const firstAfter = await postSlice(page, "customers", { criteria, size: SIZE, page: 0 });
      expect(firstAfter.ids.length, "삭제 뒤 첫 쪽은 일반 빈 목록").toBe(0);
      expect(firstAfter.data.hasPrevious ?? false).toBe(false);
      evidence("이동 중 삭제(합성 구간)", { rows: COUNT, emptyPageStatus: "hasPrevious만 남음" });
    } finally {
      sqlExec(`DELETE FROM customer WHERE office_id = ${officeId} AND name LIKE '${tag} %'`);
    }
  });
});
