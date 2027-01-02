import { readFileSync } from "node:fs";
import { expect, test } from "./support/test";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";
import { buildXlsx } from "./support/tabular-files";
import { DB_NAME, DB_CONTAINER } from "./support/tenancy-db";

test.skip(process.env.E2E_IMPORT_PARTS !== "1", "격리 조각 전송 시험 전용");
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });
const count = 10_001;
const mime = {
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
};
function sample(ext: keyof typeof mime) {
  if (ext === "xls") return readFileSync(process.env.E2E_PARTS_XLS ?? "");
  // 반복 문자열은 XLSX 압축 후 작아진다. 매번 같은 합성 바이트열로 전송 한도를 실제로 넘긴다.
  let state = 20261231;
  function memo(index: number) {
    if (ext === "csv") return String(index) + "x".repeat(416);
    const data = Buffer.alloc(512);
    for (let offset = 0; offset < data.length; offset++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      data[offset] = state >>> 24;
    }
    return String(index) + data.toString("base64");
  }
  const rows = [
    ["고객번호", "고객명", "고객메모"],
    ...Array.from({ length: count }, (_, i) => ["000" + (i + 1), "합성" + (i + 1), memo(i + 1)]),
  ];
  return ext === "csv"
    ? Buffer.from("\ufeff" + rows.map((row) => row.join(",")).join("\r\n"))
    : buildXlsx([{ name: "고객", rows }]);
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
for (const ext of ["csv", "xlsx", "xls"] as const) {
  test(ext + " 원본 자동 분할과 묶음 대사", async ({ browser, request }) => {
    test.setTimeout(360_000);
    expect(DB_NAME).toBe("sairo_launch_e2e");
    expect(DB_CONTAINER).toBe("sairo-launch-postgres");
    const world = await ensureWorld(browser, request);
    const { context, page } = await loginAs(browser, world.b.owner.email);
    try {
      await ensureSubprocessingConsent(page, browser, request, "P" + ext, (_step, status) => {
        expect(status).toBeLessThan(400);
      });
      await page.goto("/import");
      await expect(page.getByText(/XLSX·CSV 200MiB, XLS 20MiB/)).toBeVisible();
      await page.getByRole("button", { name: "새 묶음 만들기" }).click();
      await expect(page).toHaveURL(/\/import\/sessions\/\d+$/);
      const sessionId = Number(new URL(page.url()).pathname.split("/").at(-1));
      await page.getByLabel("더할 자료").selectOption({ label: "고객" });
      const buffer = sample(ext);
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
      expect(first.partCount).toBe(Math.ceil(buffer.length / (3 * 1024 ** 2)));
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
      const detail = await pageApi<{
        files: { batch: { batchId: number; targetType: string; status: string } }[];
      }>(page, "GET", "/api/import-sessions/" + sessionId);
      expect(detail.status).toBe(200);
      const batches = detail.body.files.map((item) => item.batch);
      expect(batches).toHaveLength(final.createdFiles);
      expect(new Set(batches.map((batch) => batch.batchId)).size).toBe(final.createdFiles);
      expect(
        batches.every((batch) => batch.targetType === "CUSTOMER" && batch.status === "UPLOADED"),
      ).toBe(true);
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
          }),
      );
    } finally {
      await context.close();
    }
  });
}

// 고객에게 주는 표준 양식처럼 고객과 매물 시트가 모두 찬 큰 XLSX는 시트를 하나씩 골라 두 번 올린다.
test("두 시트가 찬 큰 XLSX를 시트마다 골라 모두 가져온다", async ({ browser, request }) => {
  test.setTimeout(480_000);
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.b.owner.email);
  let state = 7;
  const memo = (index: number) => {
    const data = Buffer.alloc(900);
    for (let offset = 0; offset < data.length; offset++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      data[offset] = state >>> 24;
    }
    return String(index) + data.toString("base64");
  };
  const rows = { 고객: 2_500, 매물: 2_400 } as const;
  const numbers = (length: number) => Array.from({ length }, (_, index) => index + 1);
  const buffer = buildXlsx([
    {
      name: "고객",
      rows: [
        ["고객번호", "고객명", "고객메모"],
        ...numbers(rows.고객).map((n) => [`C${n}`, `합성고객${n}`, memo(n)]),
      ],
    },
    {
      name: "매물",
      rows: [
        ["매물번호", "매물명", "주소", "메모"],
        ...numbers(rows.매물).map((n) => [
          `P${n}`,
          `합성매물${n}`,
          `서울 종로구 시험로 ${n}`,
          memo(n),
        ]),
      ],
    },
  ]);
  expect(buffer.length).toBeGreaterThan(4_000_000);
  try {
    await ensureSubprocessingConsent(page, browser, request, "Psheets", (_step, status) => {
      expect(status).toBeLessThan(400);
    });
    await page.goto("/import");
    await page.getByRole("button", { name: "새 묶음 만들기" }).click();
    await expect(page).toHaveURL(/\/import\/sessions\/\d+$/);
    const sessionId = Number(new URL(page.url()).pathname.split("/").at(-1));
    const made: Record<string, unknown> = {};
    for (const [sheet, targetType] of [
      ["고객", "CUSTOMER"],
      ["매물", "PROPERTY"],
    ] as const) {
      await page.getByLabel("더할 자료").selectOption({ label: sheet });
      await page
        .locator("#import-session-file")
        .setInputFiles({ name: "표준양식.xlsx", buffer, mimeType: mime.xlsx });
      const initiated = page.waitForResponse(
        (r) =>
          r.request().method() === "POST" && new URL(r.url()).pathname === "/api/import-uploads",
      );
      await page.getByRole("button", { name: "올리기", exact: true }).click();
      const { uploadId } = (await (await initiated).json()) as Progress;
      const select = page.getByLabel("가져올 시트");
      await expect(select).toBeVisible({ timeout: 90_000 });
      await expect(page.getByText(/가져올 시트를 골라 이어서 나눠 주세요/)).toBeVisible();
      await expect(select.locator("option")).toHaveText(["시트를 골라 주세요", "고객", "매물"]);
      // 고르기 전에 화면을 닫았다 열어도 이어서 고를 수 있다.
      if (sheet === "고객") await page.reload();
      await select.selectOption({ label: sheet });
      await page.getByRole("button", { name: "고른 시트로 이어서 나누기" }).click();
      const status = async () =>
        (await pageApi<Progress>(page, "GET", `/api/import-uploads/${uploadId}`)).body;
      await expect
        .poll(async () => (await status()).status, { timeout: 120_000 })
        .toBe("COMPLETED");
      expect(await status()).toMatchObject({
        targetType,
        selectedSheetName: sheet,
        totalRows: rows[sheet],
        createdRows: rows[sheet],
      });
      made[sheet] = (await status()).createdFiles;
      await expect(select).toHaveCount(0);
    }
    const detail = await pageApi<{
      files: { batch: { targetType: string; rowCount?: number } }[];
    }>(page, "GET", `/api/import-sessions/${sessionId}`);
    const types = detail.body.files.map(({ batch }) => batch.targetType);
    expect(types.filter((type) => type === "CUSTOMER")).toHaveLength(Number(made.고객));
    expect(types.filter((type) => type === "PROPERTY")).toHaveLength(Number(made.매물));
    console.log("SAIRO-EVIDENCE PARTS sheets " + JSON.stringify({ rows, files: made }));
  } finally {
    await context.close();
  }
});
