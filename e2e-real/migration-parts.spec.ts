import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";
import { buildXlsx } from "./support/tabular-files";
import { DB_NAME, DB_CONTAINER } from "./support/tenancy-db";

test.skip(process.env.E2E_IMPORT_PARTS !== "1", "격리 조각 전송 시험 전용");
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });
const count = 10_001;
const WITH_XLS = process.env.E2E_IMPORT_PARTS_XLS === "1";
const COLUMNS = ["고객번호", "고객명", "고객메모"];
const MIB = 1024 ** 2;
const sizeLabel = (bytes: number) =>
  bytes % MIB === 0 ? `${bytes / MIB}MiB` : `${bytes.toLocaleString("ko-KR")}바이트`;
type Limits = { partBytes: number; maxBytes: number; xlsMaxBytes?: number | null };

/** 서버가 알려 준 한도가 설정과 같고 화면도 그 값을 그대로 안내하는지 본다. */
async function readLimits(page: Page): Promise<Limits> {
  const list = await pageApi<{ sessions?: boolean; largeUpload?: Limits }>(
    page,
    "GET",
    "/api/import-batches",
  );
  expect(list.status).toBe(200);
  expect(list.body.sessions).toBe(true);
  const limits = list.body.largeUpload;
  if (!limits) throw new Error("서버가 큰 파일 한도를 알려 주지 않았습니다.");
  expect(limits.maxBytes).toBe(Number(process.env.E2E_IMPORT_MAX_BYTES));
  return limits;
}

async function openSession(page: Page, limits: Limits): Promise<number> {
  const xls = Math.min(limits.xlsMaxBytes ?? 0, limits.maxBytes);
  expect(xls > 0).toBe(WITH_XLS);
  const hint = !WITH_XLS
    ? `파일별 최대 XLSX·CSV ${sizeLabel(limits.maxBytes)}, 자료 `
    : xls === limits.maxBytes
      ? `XLSX·CSV·XLS ${sizeLabel(xls)}`
      : `XLSX·CSV ${sizeLabel(limits.maxBytes)}, XLS ${sizeLabel(xls)}`;
  await page.goto("/import");
  await expect(page.getByText(hint)).toBeVisible();
  await page.getByRole("button", { name: "새 묶음 만들기" }).click();
  await expect(page).toHaveURL(/\/import\/sessions\/\d+$/);
  await page.getByLabel("더할 자료").selectOption({ label: "고객" });
  return Number(new URL(page.url()).pathname.split("/").at(-1));
}

type SessionBody = {
  status: string;
  stoppedReason?: string | null;
  summary: Record<"files" | "completed" | "succeededRows" | "failedRows" | "skippedRows", number>;
  files: { batch: { batchId: number; targetType: string; status: string } }[];
};
async function readSession(page: Page, sessionId: number): Promise<SessionBody> {
  const response = await pageApi<SessionBody>(page, "GET", `/api/import-sessions/${sessionId}`);
  expect(response.status).toBe(200);
  return response.body;
}

/** 나뉜 파일의 열 연결부터 실행, 건수, 저장된 값까지 화면으로 확인한다. */
async function importSession(page: Page, sessionId: number, batchIds: number[], source: string) {
  const firstId = batchIds[0];
  await page.goto(`/import/${firstId}?session=${sessionId}`);
  for (const column of COLUMNS) {
    const select = page.getByLabel(`${column} 열에 연결할 사이로 항목`, { exact: true });
    await expect(select.locator("option:checked")).not.toHaveText(/제외|보존|선택/);
  }
  await page.getByLabel("원본 시스템 이름").fill(source);
  const mapped = page.waitForResponse(
    (r) =>
      r.request().method() === "PUT" &&
      new URL(r.url()).pathname === `/api/import-batches/${firstId}/mapping`,
  );
  await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
  expect((await mapped).status()).toBe(200);
  await expect(page.getByRole("table", { name: "미리보기 행" })).toBeVisible({ timeout: 60_000 });

  await page.goto(`/import/sessions/${sessionId}`);
  await page
    .getByRole("button", { name: /의 열 연결을 다른 파일에도 적용$/ })
    .first()
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "적용", exact: true }).click();
  await expect(
    page.getByText(`열 연결을 파일 ${batchIds.length - 1}개에 적용했습니다.`),
  ).toBeVisible();

  const started = Date.now();
  await page.getByRole("button", { name: "차례대로 실행", exact: true }).click();
  const executed = page.waitForResponse(
    (r) => new URL(r.url()).pathname === `/api/import-sessions/${sessionId}/execute`,
  );
  await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
  expect((await executed).ok()).toBe(true);
  await expect
    .poll(async () => (await readSession(page, sessionId)).status, {
      timeout: 1_200_000,
      intervals: [2_000, 5_000],
    })
    .toBe("IDLE");
  const done = await readSession(page, sessionId);
  if (done.summary.failedRows > 0) {
    // 저장하지 못한 줄이 있으면 내용 없이 서버가 알린 이유 코드만 남긴다.
    for (const batchId of batchIds) {
      const failed = await pageApi<{
        rows: { warnings?: { code: string; field?: string | null }[] }[];
      }>(page, "GET", `/api/import-batches/${batchId}/rows?outcome=FAILED&page=0&size=25`);
      const codes = (failed.body?.rows ?? []).flatMap((row) =>
        (row.warnings ?? []).map((item) => `${item.code}:${item.field ?? ""}`),
      );
      console.log("SAIRO-EVIDENCE 실패한 줄의 이유 " + JSON.stringify([...new Set(codes)]));
    }
  }
  expect(done.stoppedReason ?? null).toBeNull();
  expect(done.summary).toMatchObject({
    files: batchIds.length,
    completed: batchIds.length,
    succeededRows: count,
    failedRows: 0,
    skippedRows: 0,
  });
  await page.reload();
  await expect(
    page.getByText(`성공 ${count.toLocaleString("ko-KR")}건 · 실패 0건 · 중복 제외 0건`),
  ).toBeVisible();
  return Date.now() - started;
}

/** 파일마다 첫 줄을 골라 고객으로 저장된 이름과 메모가 원본과 같은지 본다. */
async function expectStoredRows(page: Page, batchIds: number[], memo: (n: number) => string) {
  const seen: number[] = [];
  for (const batchId of batchIds) {
    const rows = await pageApi<{
      rows: { targetId: number | null; sourceId: string | null }[];
      totalElements: number;
    }>(page, "GET", `/api/import-batches/${batchId}/rows?outcome=SUCCEEDED&page=0&size=25`);
    expect(rows.status).toBe(200);
    const row = rows.body.rows[0];
    const n = Number(row?.sourceId);
    expect(row?.sourceId).toBe("000" + n);
    const customer = await pageApi<{ name: string; memo?: string | null }>(
      page,
      "GET",
      `/api/customers/${row?.targetId}`,
    );
    expect(customer.status).toBe(200);
    expect(customer.body.name).toBe("합성" + n);
    // 시험이 실패해도 긴 메모를 기록에 남기지 않는다.
    expect(customer.body.memo === memo(n), `${n}번 메모`).toBe(true);
    seen.push(n);
  }
  expect(new Set(seen).size).toBe(batchIds.length);
}
const mime = {
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
};
function sample(ext: keyof typeof mime) {
  if (ext === "xls") {
    const memo = (n: number) => String(n) + "x".repeat(416);
    return { buffer: readFileSync(process.env.E2E_PARTS_XLS ?? ""), memo };
  }
  // 반복 문자열은 XLSX 압축 후 작아진다. 매번 같은 합성 글자열로 전송 한도를 실제로 넘긴다.
  // 영문과 숫자를 섞으면 서버가 비밀번호나 계좌로 보는 조합이 우연히 생기므로 한글만 쓴다.
  let state = 20261231;
  function memo(index: number) {
    if (ext === "csv") return String(index) + "x".repeat(416);
    let text = "";
    for (let length = 0; length < 400; length++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      text += String.fromCharCode(0xac00 + ((state >>> 8) % 11_172));
    }
    return `${index}번 ${text}`;
  }
  const memos = Array.from({ length: count }, (_, i) => memo(i + 1));
  const rows = [COLUMNS, ...memos.map((text, i) => ["000" + (i + 1), "합성" + (i + 1), text])];
  const buffer =
    ext === "csv"
      ? Buffer.from("\ufeff" + rows.map((row) => row.join(",")).join("\r\n"))
      : buildXlsx([{ name: "고객", rows }]);
  return { buffer, memo: (n: number) => memos[n - 1] ?? "" };
}
type Progress = {
  uploadId: number;
  sessionId: number;
  targetType: string;
  status: string;
  partCount: number;
  createdFiles: number;
  totalRows: number;
  createdRows: number;
  selectedSheetName?: string;
};
const formats = WITH_XLS ? (["csv", "xlsx", "xls"] as const) : (["csv", "xlsx"] as const);
for (const ext of formats) {
  test(ext + " 원본 자동 분할과 묶음 실행", async ({ browser, request }) => {
    test.setTimeout(1_800_000);
    expect(DB_NAME).toBe("sairo_launch_e2e");
    expect(DB_CONTAINER).toBe("sairo-launch-postgres");
    const world = await ensureWorld(browser, request);
    const { context, page } = await loginAs(browser, world.b.owner.email);
    try {
      await ensureSubprocessingConsent(page, browser, request, "P" + ext, (_step, status) => {
        expect(status).toBeLessThan(400);
      });
      const limits = await readLimits(page);
      const sessionId = await openSession(page, limits);
      const { buffer, memo } = sample(ext);
      expect(buffer.length).toBeGreaterThan(4_000_000);
      const name = "합성." + ext;
      const sent: number[] = [];
      let interrupt = ext === "csv";
      await page.route("**/api/import-uploads/*/parts/*", (route) => {
        const index = Number(new URL(route.request().url()).pathname.split("/").at(-1));
        if (interrupt && index === 1) return route.abort("connectionfailed");
        sent.push(index);
        return route.continue();
      });
      await page
        .locator("#import-session-file")
        .setInputFiles({ name, buffer, mimeType: mime[ext] });
      const initiated = page.waitForResponse(
        (r) =>
          r.request().method() === "POST" && new URL(r.url()).pathname === "/api/import-uploads",
      );
      await page.getByRole("button", { name: "올리기", exact: true }).click();
      const start = await initiated;
      expect(start.ok()).toBe(true);
      const first = (await start.json()) as Progress;
      expect(first.sessionId).toBe(sessionId);
      expect(first.partCount).toBe(Math.ceil(buffer.length / limits.partBytes));
      if (interrupt) {
        const resume = page.getByRole("button", { name: name + " 이어 올리기" });
        await expect(resume).toBeVisible({ timeout: 90_000 });
        expect(sent).toEqual([0]);
        interrupt = false;
        await resume.click();
      }
      if (ext === "xls") {
        await page.getByLabel("가져올 시트").selectOption({ label: "고객" }, { timeout: 90_000 });
        await page.getByRole("button", { name: "고른 시트로 이어서 나누기" }).click();
      }
      const status = async () => {
        const response = await pageApi<Progress>(
          page,
          "GET",
          "/api/import-uploads/" + first.uploadId,
        );
        expect(response.status).toBe(200);
        return response.body;
      };
      await expect
        .poll(async () => (await status()).status, {
          timeout: 120_000,
          intervals: [500, 1000, 2000],
        })
        .toBe("COMPLETED");
      const final = await status();
      expect(final).toMatchObject({
        uploadId: first.uploadId,
        sessionId,
        totalRows: count,
        createdRows: count,
        targetType: "CUSTOMER",
      });
      expect(final.createdFiles).toBeGreaterThanOrEqual(2);
      if (ext === "xls") expect(final.selectedSheetName).toBe("고객");
      expect(sent).toEqual(Array.from({ length: first.partCount }, (_, index) => index));
      await page.reload();
      await expect(page.getByLabel("더할 자료")).toBeVisible();
      const batches = (await readSession(page, sessionId)).files.map((item) => item.batch);
      expect(batches).toHaveLength(final.createdFiles);
      expect(new Set(batches.map((batch) => batch.batchId)).size).toBe(final.createdFiles);
      expect(
        batches.every((batch) => batch.targetType === "CUSTOMER" && batch.status === "UPLOADED"),
      ).toBe(true);
      const batchIds = batches.map((batch) => batch.batchId);
      const executeMs = await importSession(page, sessionId, batchIds, "조각 시험 " + ext);
      await expectStoredRows(page, batchIds, memo);
      console.log(
        "SAIRO-EVIDENCE PARTS " +
          ext +
          " " +
          JSON.stringify({
            bytes: buffer.length,
            parts: sent.length,
            resumed: ext === "csv",
            files: final.createdFiles,
            rows: final.createdRows,
            executeMs,
          }),
      );
    } finally {
      await context.close();
    }
  });
}

test("한도에 가까운 CSV는 올라가고 1바이트라도 넘으면 보내기 전에 막는다", async ({
  browser,
  request,
}, testInfo) => {
  test.setTimeout(900_000);
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    await ensureSubprocessingConsent(page, browser, request, "Plimit", (_step, status) => {
      expect(status).toBeLessThan(400);
    });
    const limits = await readLimits(page);
    const sessionId = await openSession(page, limits);
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && new URL(r.url()).pathname === "/api/import-uploads")
        posts.push(r.url());
    });
    // 큰 파일은 버퍼로 넘길 수 없어 시험이 끝나면 지워지는 폴더에 쓴다.
    const over = testInfo.outputPath("초과.csv");
    writeFileSync(over, Buffer.alloc(limits.maxBytes + 1, "a"));
    await page.locator("#import-session-file").setInputFiles(over);
    await expect(
      page.getByText(`CSV 파일의 자동 분할 한도는 ${sizeLabel(limits.maxBytes)}입니다.`).first(),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "올리기", exact: true })).toBeDisabled();
    expect(posts).toHaveLength(0);

    if (!WITH_XLS) {
      // 구형 XLS 조각을 열지 않은 서버에서는 4MB가 넘는 XLS를 지금처럼 보내기 전에 막는다.
      await page.goto(`/import/sessions/${sessionId}`);
      await page.getByLabel("더할 자료").selectOption({ label: "고객" });
      await page.locator("#import-session-file").setInputFiles({
        name: "합성.xls",
        buffer: readFileSync(process.env.E2E_PARTS_XLS ?? ""),
        mimeType: mime.xls,
      });
      await expect(
        page.getByText(/이 화면은 4MB 이하 파일만 올릴 수 있습니다/).first(),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "올리기", exact: true })).toBeDisabled();
      expect(posts).toHaveLength(0);
    }

    const header = Buffer.from("\ufeff" + COLUMNS.join(",") + "\r\n");
    const line = (n: number) => `000${n},합성${n},${"x".repeat(30_000)}\r\n`;
    const rows = Math.floor(
      (limits.maxBytes - header.length) / (Buffer.byteLength(line(9_999)) + 1),
    );
    const near = testInfo.outputPath("한도근처.csv");
    const body = Buffer.from(Array.from({ length: rows }, (_, i) => line(i + 1)).join(""));
    writeFileSync(near, Buffer.concat([header, body]));
    const bytes = header.length + body.length;
    expect(bytes).toBeGreaterThan(limits.maxBytes * 0.99);
    expect(bytes).toBeLessThanOrEqual(limits.maxBytes);
    await page.goto(`/import/sessions/${sessionId}`);
    await page.getByLabel("더할 자료").selectOption({ label: "고객" });
    await page.locator("#import-session-file").setInputFiles(near);
    const initiated = page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/import-uploads",
    );
    await page.getByRole("button", { name: "올리기", exact: true }).click();
    const start = await initiated;
    expect(start.ok()).toBe(true);
    const first = (await start.json()) as Progress;
    expect(first.partCount).toBe(Math.ceil(bytes / limits.partBytes));
    let last: Progress = first;
    await expect
      .poll(
        async () => {
          last = (await pageApi<Progress>(page, "GET", `/api/import-uploads/${first.uploadId}`))
            .body;
          return last.status;
        },
        { timeout: 600_000, intervals: [1_000, 3_000] },
      )
      .toMatch(/^(COMPLETED|FAILED)$/);
    expect(last).toMatchObject({ status: "COMPLETED", totalRows: rows, createdRows: rows });
    expect((await readSession(page, sessionId)).files).toHaveLength(last.createdFiles);
    console.log(
      "SAIRO-EVIDENCE PARTS limit " +
        JSON.stringify({ bytes, parts: first.partCount, files: last.createdFiles, rows }),
    );
  } finally {
    await context.close();
  }
});

test("같은 원본은 확인 없이 두 번 접수하지 않는다", async ({ browser, request }) => {
  test.setTimeout(900_000);
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.b.owner.email);
  try {
    await ensureSubprocessingConsent(page, browser, request, "Pdup", (_step, status) => {
      expect(status).toBeLessThan(400);
    });
    const limits = await readLimits(page);
    const sessionId = await openSession(page, limits);
    const { buffer } = sample("csv");
    const sha256 = createHash("sha256").update(buffer).digest("hex");
    const uploads = async () =>
      (await pageApi<{ uploads: Progress[] }>(page, "GET", `/api/import-sessions/${sessionId}`))
        .body.uploads;
    const start = (extra: Record<string, unknown> = {}) =>
      pageApi<{ uploadId?: number; code?: string; existingUploadId?: number }>(
        page,
        "POST",
        "/api/import-uploads",
        {
          fileName: "합성.csv",
          size: buffer.length,
          sha256,
          targetType: "CUSTOMER",
          sessionId,
          ...extra,
        },
        { "Idempotency-Key": randomUUID() },
      );

    // 동시에 두 번 접수해도 올리기는 하나다.
    const both = await Promise.all([start(), start()]);
    expect(both.map(({ status }) => status)).toEqual([201, 201]);
    expect(both[0]?.body.uploadId).toBe(both[1]?.body.uploadId);
    const uploadId = both[0]?.body.uploadId;

    // 이름만 바꾼 같은 파일 둘을 한 번에 고르면 첫째는 이어 올리고 둘째는 묻는다.
    await page.goto(`/import/sessions/${sessionId}`);
    await page.getByLabel("더할 자료").selectOption({ label: "고객" });
    await page.locator("#import-session-file").setInputFiles([
      { name: "합성.csv", buffer, mimeType: mime.csv },
      { name: "합성 (1).csv", buffer, mimeType: mime.csv },
    ]);
    await page.getByRole("button", { name: "파일 2개 올리기", exact: true }).click();
    await expect(page.getByText(/같은 파일일 수|같은 파일이면/)).toBeVisible({ timeout: 120_000 });
    expect((await uploads()).map((item) => item.uploadId)).toEqual([uploadId]);

    // 확인 없이 접수하면 서버도 거절한다.
    const refused = await start();
    expect([refused.status, refused.body.code, refused.body.existingUploadId]).toEqual([
      409,
      "IMPORT_UPLOAD_ALREADY_EXISTS",
      uploadId,
    ]);
    await expect
      .poll(async () => (await uploads())[0]?.status, { timeout: 120_000 })
      .toBe("COMPLETED");
    const files = (await readSession(page, sessionId)).files.length;
    expect(files).toBe((await uploads())[0]?.createdFiles);

    // 사용자가 그대로 올리겠다고 하면 새 올리기로 접수한다.
    await page.getByRole("button", { name: "합성 (1).csv 그대로 올리기" }).click();
    await expect.poll(async () => (await uploads()).length, { timeout: 120_000 }).toBe(2);
    console.log("SAIRO-EVIDENCE PARTS duplicate " + JSON.stringify({ files, refused: 409 }));
  } finally {
    await context.close();
  }
});
