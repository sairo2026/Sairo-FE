import { expect, test } from "./support/test";
import { pageApi } from "./support/flows";
import { ensureWorld, loginAs } from "./support/journey-world";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";
import { DB_CONTAINER, DB_NAME, sqlValue } from "./support/tenancy-db";

// 시험 전용 가지에서만 쓴다. 병합하지 않는다.
test.skip(process.env.E2E_IMPORT_PARTS !== "1", "격리 활성 등록 시험 전용");
test.use({ actionTimeout: 45_000, navigationTimeout: 60_000 });

const HEADERS =
  "매물번호,매물명,기본주소,상세주소,전용면적,공용면적,공급면적,대지면적,연면적,입주가능일,입주협의,관리비,관리비포함항목,점유상태,매물설명,매물메모".split(
    ",",
  );
function file(name: string, prefix: string, count: number, missing: number) {
  const rows = Array.from({ length: count }, (_, index) => {
    const address = index < missing ? "" : `합성시 합성로 ${prefix.length}${index + 1}`;
    return [prefix + "-" + (index + 1), prefix + " " + (index + 1), address, `${index + 1}호`]
      .concat(Array(HEADERS.length - 4).fill(""))
      .join(",");
  });
  return {
    name,
    mimeType: "text/csv",
    buffer: Buffer.from("\ufeff" + [HEADERS.join(","), ...rows].join("\r\n")),
  };
}

test("여러 매물 파일을 한 번에 가져와 한 번에 활성 등록하고 되돌린다", async ({
  browser,
  request,
}) => {
  test.setTimeout(900_000);
  expect(DB_NAME).toBe("sairo_launch_e2e");
  expect(DB_CONTAINER).toBe("sairo-launch-postgres");
  const world = await ensureWorld(browser, request);
  const { context, page } = await loginAs(browser, world.b.owner.email);
  const refused: string[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith("/api/property-activations") && response.status() >= 400)
      refused.push(`${response.status()} ${response.request().method()} ${url.pathname}`);
  });
  const stage = (value: string) =>
    Number(
      sqlValue(
        `SELECT count(*) FROM property WHERE office_id=${world.b.officeId} AND name LIKE '활성%' AND registration_stage='${value}'`,
      ),
    );
  try {
    await ensureSubprocessingConsent(page, browser, request, "ACTIVATION", (_step, status) => {
      expect(status).toBeLessThan(400);
    });
    await page.goto("/import");
    await page.getByRole("button", { name: "새 묶음 만들기" }).click();
    await expect(page).toHaveURL(/\/import\/sessions\/\d+$/);
    const sessionId = Number(new URL(page.url()).pathname.split("/").at(-1));
    await page.getByLabel("더할 자료").selectOption({ label: "매물" });
    await page
      .locator("#import-session-file")
      .setInputFiles([file("활성 첫째.csv", "활성가", 1_200, 0), file("활성 둘째.csv", "활성나다", 30, 3)]);
    await page.getByRole("button", { name: "파일 2개 올리기" }).click();
    const files = async () => {
      const detail = await pageApi<{
        files: { batch: { batchId: number; status: string } }[];
      }>(page, "GET", "/api/import-sessions/" + sessionId);
      expect(detail.status).toBe(200);
      return detail.body.files.map(({ batch }) => batch.status);
    };
    await expect.poll(async () => (await files()).length, { timeout: 120_000 }).toBe(2);
    await page.getByLabel(/원본 시스템/).fill("합성 활성 장부");
    await page.getByRole("button", { name: "전체 가져오기" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 180_000 });
    await dialog.getByRole("button", { name: "실행" }).click();
    await expect
      .poll(files, { timeout: 300_000, intervals: [2_000, 5_000] })
      .toEqual(["COMPLETED", "COMPLETED"]);
    expect(stage("DRAFT")).toBe(1_230);

    await page.reload();
    await page.getByRole("button", { name: "활성 등록할 매물 확인" }).click();
    await expect(
      page.getByText(/임시저장 매물 1,230건 가운데 1,227건을 활성 등록할 수/),
    ).toBeVisible();
    await expect(
      page.getByRole("list", { name: "임시저장으로 남는 매물" }).getByRole("listitem"),
    ).toHaveCount(1);
    const started = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/api/property-activations",
    );
    await page.getByRole("button", { name: "1,227건 활성 등록" }).click();
    expect((await started).status()).toBe(201);
    // 창을 닫아도 서버가 끝까지 한다.
    await page.goto("/home");
    await expect.poll(() => stage("ACTIVE"), { timeout: 300_000 }).toBe(1_227);
    await page.goto("/import/sessions/" + sessionId);
    await expect(page.getByText("활성 등록을 마쳤습니다.")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/활성 등록 1,227건/)).toBeVisible();
    expect(stage("DRAFT")).toBe(3);
    const owners = Number(
      sqlValue(
        `SELECT count(*) FROM property p JOIN office_membership m ON m.id=p.managing_membership_id WHERE p.office_id=${world.b.officeId} AND p.name LIKE '활성%' AND p.registration_stage='ACTIVE' AND m.role='OWNER'`,
      ),
    );
    expect(owners).toBe(1_227);
    const left = page.locator("details").filter({ hasText: /3건/ }).first();
    await left.locator("summary").click();
    await expect(left.getByRole("listitem")).toHaveCount(3);

    await page.getByRole("button", { name: "활성 등록 되돌리기" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "되돌리기" }).click();
    await expect.poll(() => stage("DRAFT"), { timeout: 300_000 }).toBe(1_230);
    await expect(page.getByText("되돌리기를 마쳤습니다.")).toBeVisible({ timeout: 60_000 });
    expect(refused).toEqual([]);
    console.log(
      "SAIRO-EVIDENCE PARTS activation " +
        JSON.stringify({ files: 2, rows: 1_230, active: 1_227, left: 3, undone: 1_227 }),
    );
  } finally {
    await context.close();
  }
});
