import { readFileSync, writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";

/**
 * 시험 전용. 큰 파일을 올린 뒤 되돌리는 순서(결제 웹으로 바꾸기 → 서버 기능 끄기)와 다시 켜기를 단계마다 확인한다.
 * 단계 사이의 웹 교체와 서버 재시작은 실행 스크립트가 한다.
 */
type Phase = "prepare" | "live-on" | "live-off" | "next-off" | "next-on";
type State = { completed: number; total: number; waiting: number[]; upload: number; session: number };
type Item = {
  batchId: number;
  status: string;
  sessionId?: number | null;
  rowCount?: number | null;
  succeededCount?: number | null;
};
type Listing = { items: Item[]; sessions?: boolean; largeUpload?: { partBytes: number } | null };

const phase = process.env.E2E_PARTS_PHASE as Phase;
const stateFile = process.env.E2E_PARTS_STATE ?? "";
const ON = phase !== "live-off" && phase !== "next-off";
const COLUMNS = ["고객번호", "고객명", "고객메모"];
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });
test.skip(!phase, "되돌리기 시험 전용");

const big = (mark: string) =>
  Buffer.from(
    "\ufeff" +
      [COLUMNS, ...Array.from({ length: 10_001 }, (_, i) => [
        `${mark}${i + 1}`, `되돌림${i + 1}`, "x".repeat(mark === "A" ? 450 : 451),
      ])].map((row) => row.join(",")).join("\r\n"),
  );
const evidence = (name: string, detail: Record<string, unknown>) =>
  console.log(`SAIRO-EVIDENCE PARTS-OFF ${phase} ${name} ${JSON.stringify(detail)}`);

async function listing(page: Page) {
  const list = await pageApi<Listing>(page, "GET", "/api/import-batches");
  expect(list.status).toBe(200);
  return list.body;
}

/** 열 연결부터 실행까지 화면으로 마친다. 결제 웹과 합친 웹에서 같은 단추를 쓴다. */
async function finish(page: Page, batchId: number, source: string) {
  for (const column of COLUMNS) {
    const select = page.getByLabel(`${column} 열에 연결할 사이로 항목`, { exact: true });
    await expect(select.locator("option:checked")).not.toHaveText(/제외|보존|선택/);
  }
  await page.getByLabel("원본 시스템 이름").fill(source);
  await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
  await expect(page.getByRole("table", { name: "미리보기 행" })).toBeVisible({ timeout: 90_000 });
  await page.getByRole("button", { name: "가져오기 실행" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
  let done: Item | undefined;
  await expect
    .poll(
      async () => {
        const detail = await pageApi<Item>(page, "GET", `/api/import-batches/${batchId}`);
        done = detail.body;
        return done.status;
      },
      { timeout: 300_000, intervals: [1_000, 3_000] },
    )
    .toMatch(/^(COMPLETED|FAILED)$/);
  const rows = await pageApi<{ totalElements: number }>(
    page,
    "GET",
    `/api/import-batches/${batchId}/rows?outcome=SUCCEEDED&page=0&size=25`,
  );
  return { status: done?.status, succeeded: rows.body.totalElements };
}

test(`큰 파일 되돌리기 단계 ${phase}`, async ({ browser, request }) => {
  test.setTimeout(900_000);
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    const list = await listing(page);
    expect(list.sessions ?? false).toBe(ON);
    expect(Boolean(list.largeUpload)).toBe(ON);

    if (phase === "prepare") {
      const completed = list.items.find((item) => item.sessionId && item.status === "COMPLETED");
      if (!completed) throw new Error("앞 시험이 마친 묶음 파일이 없습니다.");
      await page.goto("/import");
      await page.getByRole("button", { name: "새 묶음 만들기" }).click();
      await expect(page).toHaveURL(/\/import\/sessions\/\d+$/);
      const session = Number(new URL(page.url()).pathname.split("/").at(-1));
      await page.getByLabel("더할 자료").selectOption({ label: "고객" });
      await page
        .locator("#import-session-file")
        .setInputFiles({ name: "나눈파일.csv", mimeType: "text/csv", buffer: big("A") });
      await page.getByRole("button", { name: "올리기", exact: true }).click();
      const own = async () => (await listing(page)).items.filter((item) => item.sessionId === session);
      type Uploads = { uploads: { uploadId: number; status: string; createdFiles: number }[] };
      const uploads = async () =>
        (await pageApi<Uploads>(page, "GET", `/api/import-sessions/${session}`)).body.uploads;
      await expect
        .poll(async () => (await uploads())[0]?.status, { timeout: 180_000 })
        .toBe("COMPLETED");
      const waiting = (await own()).map((item) => item.batchId);
      expect(waiting.length).toBeGreaterThanOrEqual(2);

      // 두 번째 조각이 끊긴 채 남은 파일을 만든다.
      await page.route("**/api/import-uploads/*/parts/*", (route) =>
        route.request().url().endsWith("/0") ? route.continue() : route.abort("connectionfailed"),
      );
      await page.goto(`/import/sessions/${session}`);
      await page.getByLabel("더할 자료").selectOption({ label: "고객" });
      await page
        .locator("#import-session-file")
        .setInputFiles({ name: "끊긴파일.csv", mimeType: "text/csv", buffer: big("B") });
      await page.getByRole("button", { name: "올리기", exact: true }).click();
      await expect(page.getByRole("button", { name: "끊긴파일.csv 이어 올리기" })).toBeVisible({
        timeout: 120_000,
      });
      const upload = (await uploads()).find((item) => item.status !== "COMPLETED")?.uploadId;
      if (!upload) throw new Error("끊긴 올리기가 남지 않았습니다.");
      const state: State = {
        completed: completed.batchId,
        total: completed.succeededCount ?? 0,
        waiting,
        upload,
        session,
      };
      expect(state.total).toBeGreaterThan(0);
      writeFileSync(stateFile, JSON.stringify(state));
      evidence("준비", { waiting: waiting.length, completedRows: state.total });
      return;
    }

    const state = JSON.parse(readFileSync(stateFile, "utf8")) as State;
    // 1) 이미 가져온 묶음 파일의 결과는 언제나 열린다.
    await page.goto(`/import/${state.completed}`);
    const total = state.total.toLocaleString("ko-KR");
    await expect(
      page.getByText(new RegExp(`전체 (${total}|${state.total})건 중 성공 (${total}|${state.total})건`)),
    ).toBeVisible({ timeout: 60_000 });

    // 2) 작은 파일 가져오기는 어느 상태에서도 끝까지 된다.
    await page.goto("/import");
    await page.getByLabel("가져올 자료").selectOption("CUSTOMER");
    await page.locator("#import-file").setInputFiles({
      name: `작은파일-${phase}.csv`,
      mimeType: "text/csv",
      buffer: Buffer.from(
        `\ufeff${COLUMNS.join(",")}\r\n${phase}1,작은고객하나,메모\r\n${phase}2,작은고객둘,메모\r\n`,
      ),
    });
    await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
    await expect(page).toHaveURL(/\/import\/\d+$/, { timeout: 60_000 });
    const small = Number(new URL(page.url()).pathname.split("/").at(-1));
    expect(await finish(page, small, `되돌리기 작은 ${phase}`)).toEqual({
      status: "COMPLETED",
      succeeded: 2,
    });

    // 3) 나뉘기만 하고 아직 실행하지 않은 파일도 한 개씩 이어서 가져올 수 있다.
    const turn = { "live-on": 0, "live-off": 1 }[phase as string];
    if (turn !== undefined) {
      const batchId = state.waiting[turn];
      if (!batchId) throw new Error("남은 묶음 파일이 없습니다.");
      await page.goto(`/import/${batchId}`);
      const result = await finish(page, batchId, `되돌리기 묶음 ${phase}`);
      expect(result.status).toBe("COMPLETED");
      expect(result.succeeded).toBeGreaterThan(0);
      evidence("남은 묶음 파일 실행", result);
    }

    // 4) 기능이 꺼지면 남은 자료는 읽을 수 있고, 새로 만들기와 차례 실행만 거절된다.
    if (!ON) {
      const kept = await pageApi<{ files?: unknown[] }>(page, "GET", `/api/import-sessions/${state.session}`);
      expect(kept.status).toBe(200);
      const upload = await pageApi<{ status: string }>(page, "GET", `/api/import-uploads/${state.upload}`);
      expect(upload.status).toBe(200);
      const key = () => ({ "Idempotency-Key": crypto.randomUUID() });
      const refused = [
        await pageApi(page, "POST", "/api/import-sessions", { name: "꺼진 묶음" }, key()),
        await pageApi(
          page,
          "POST",
          `/api/import-sessions/${state.session}/execute`,
          { files: [{ batchId: state.waiting[0], version: 0 }] },
          key(),
        ),
      ].map(({ status }) => status);
      evidence("꺼진 동안", { kept: kept.status, upload: upload.body.status, refused });
      expect(refused).toEqual([404, 404]);
    }
    if (phase === "next-off") {
      await page.goto("/import");
      await expect(page.getByLabel("가져올 자료")).toBeVisible();
      await expect(page.getByRole("button", { name: "새 묶음 만들기" })).toHaveCount(0);
      // 묶음 화면은 열리고 남은 파일을 보인다. 파일을 더하려 해도 서버가 거절해 개수가 그대로다.
      const count = async () =>
        (await pageApi<{ files: unknown[] }>(page, "GET", `/api/import-sessions/${state.session}`)).body
          .files.length;
      const before = await count();
      await page.goto(`/import/sessions/${state.session}`);
      const main = page.getByRole("main");
      await expect(main).toContainText("나눈파일", { timeout: 60_000 });
      const add = page.getByRole("button", { name: "올리기", exact: true });
      if (await add.isVisible()) {
        await page.getByLabel("더할 자료").selectOption({ label: "고객" });
        await page.locator("#import-session-file").setInputFiles({
          name: "꺼진동안.csv",
          mimeType: "text/csv",
          buffer: Buffer.from(`\ufeff${COLUMNS.join(",")}\r\n꺼짐1,꺼진고객,메모\r\n`),
        });
        const answer = page.waitForResponse(
          (response) =>
            response.request().method() === "POST" && response.url().includes("/api/import-batches"),
        );
        await add.click();
        expect((await answer).status()).toBe(404);
        await expect(main.getByText(/꺼진동안\.csv/).first()).toBeVisible();
      }
      expect(await count()).toBe(before);
      evidence("꺼진 묶음 화면", { text: (await main.innerText()).replace(/\s+/g, " ").slice(-400) });
    }
    // 5) 다시 켜면 끊겼던 올리기를 이어서 마칠 수 있다.
    if (phase === "next-on") {
      await page.goto(`/import/sessions/${state.session}`);
      await expect(page.getByText("끊긴파일.csv").first()).toBeVisible({ timeout: 60_000 });
      await page.getByLabel("더할 자료").selectOption({ label: "고객" });
      await page
        .locator("#import-session-file")
        .setInputFiles({ name: "끊긴파일.csv", mimeType: "text/csv", buffer: big("B") });
      await page.getByRole("button", { name: /^(올리기|이어 올리기)$/ }).click();
      await expect
        .poll(
          async () =>
            (await pageApi<{ status: string }>(page, "GET", `/api/import-uploads/${state.upload}`))
              .body.status,
          { timeout: 180_000 },
        )
        .toBe("COMPLETED");
      evidence("이어 올리기", { completed: true });
    }
    evidence("끝", { sessions: ON });
  } finally {
    await context.close();
  }
});
