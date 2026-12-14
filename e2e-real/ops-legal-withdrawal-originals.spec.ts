import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { clockOffsetMs } from "./support/env";
import { pageApi } from "./support/flows";
import { ensureWorld } from "./support/journey-world";
import { prepareOperator } from "./support/operator-setup";
import { operatorStepUp, storedOperatorLogin } from "./support/ops";
import { DB_CONTAINER, DB_NAME, sqlExec } from "./support/tenancy-db";
import { expect, test } from "./support/test";

test.use({ actionTimeout: 25_000, navigationTimeout: 35_000 });

function postResponse(page: Page, path: string) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === path,
    { timeout: 25_000 },
  );
}

test("지정 담당자가 보관 근거를 등록하고 별도 결제 운영자가 판정 원본을 검토한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(260_000);
  // This fixture must never run against a shared or production database.
  expect(DB_CONTAINER).toBe("sairo-launch-postgres");
  expect(DB_NAME).toBe("sairo_launch_e2e");
  const { a } = await ensureWorld(browser, request);
  expect(Number.isSafeInteger(a.officeId) && a.officeId > 0).toBe(true);
  const marker = "WITHDRAWAL-BROWSER-FIXTURE";
  const occurred = new Date(
    Math.floor((Date.now() + clockOffsetMs() - 2 * 86_400_000) / 1000) * 1000,
  );
  const local = (at: Date) => new Date(at.getTime() + 9 * 3_600_000).toISOString().slice(0, 19);
  const extract = "Synthetic service amount observation";
  const id = Number(
    sqlExec(`
      WITH fixture_invoice AS (
        INSERT INTO billing_invoice
          (office_id, invoice_kind, billing_period_end, amount, member_count_snapshot,
           unit_price_snapshot, vat_included_amount, price_version, consent_amount_limit,
           consented_at, status, due_at, paid_at)
        VALUES (${a.officeId}, 'ONE_TIME', now() + interval '1 day', 39000, 1,
                39000, 39000, '${marker}', 39000, now(), 'PAID', now(), now())
        RETURNING id
      ), fixture_refund AS (
        INSERT INTO refund_request (office_id, invoice_id, reason_code, reason_event_type, status)
        SELECT ${a.officeId}, id, 'LEGAL_WITHDRAWAL', 'USER_REQUEST', 'RECEIVED' FROM fixture_invoice
        RETURNING id
      ) SELECT id FROM fixture_refund
    `),
  );
  expect(Number.isSafeInteger(id) && id > 0).toBe(true);
  console.log("SAIRO-EVIDENCE disposable withdrawal fixture created");
  const api = `/api/ops/refund-requests/${id}/legal-withdrawal`;
  const url = `/ops/billing/refunds/${id}`;
  try {
    await prepareOperator(browser, request, "withdrawalauthor", ["결제담당"]);
    await prepareOperator(browser, request, "withdrawalreviewer", ["결제담당"]);
    console.log("SAIRO-EVIDENCE disposable billing operators enrolled");
    const author = await storedOperatorLogin(browser, "withdrawalauthor");
    try {
      const page = author.page;
      await operatorStepUp(author);
      await page.goto(url);
      console.log("SAIRO-EVIDENCE assignee opened withdrawal page");
      const me = await pageApi<{ operatorId: number }>(page, "GET", "/api/ops/me");
      expect(me.status).toBe(200);
      expect(Number.isSafeInteger(me.body.operatorId) && me.body.operatorId > 0).toBe(true);
      const assigned = await pageApi(page, "POST", `${api}/assignment`, {
        assigneeOperatorId: me.body.operatorId,
      });
      console.log(`SAIRO-EVIDENCE assignment HTTP ${assigned.status}`);
      expect(assigned.status).toBe(200);
      await page.reload();
      await page.getByRole("button", { name: "근거 선택 및 판정 기록" }).click();
      console.log("SAIRO-EVIDENCE opened case evidence editor");
      const editor = page.getByRole("dialog", { name: "청약철회 근거와 판정 기록" });

      async function register(
        source: string,
        text: string,
        retentionClass: string,
        scheduleId?: string,
      ) {
        console.log(`SAIRO-EVIDENCE register ${source} started`);
        await editor.getByRole("button", { name: "이 사건에 근거 등록" }).click();
        const dialog = page.getByRole("dialog", { name: "이 청약철회 사건에 근거 등록" });
        await dialog.getByLabel("근거 출처").selectOption(source);
        if (source === "BUSINESS_BASIS_SNAPSHOT") {
          await expect(dialog.getByLabel("근거 보관 분류")).toHaveValue("OPERATIONAL_SHORT");
          await dialog
            .getByLabel(/증빙 문서에 적힌 업무 근거 기한/)
            .fill(local(new Date(occurred.getTime() + 90 * 86_400_000)));
        } else {
          const schedules = scheduleId
            ? page.waitForResponse(
                (result) =>
                  result.request().method() === "GET" &&
                  new URL(result.url()).pathname === `${api}/originals/retention-schedules`,
                { timeout: 25_000 },
              )
            : null;
          await dialog.getByLabel("근거 보관 분류").selectOption(retentionClass);
          if (schedules) {
            const response = await schedules;
            console.log(`SAIRO-EVIDENCE read approved schedules HTTP ${response.status()}`);
            expect(response.status()).toBe(200);
            expect(response.headers()["cache-control"]).toContain("no-store");
            const items = (await response.json()) as { id: string; recordKind: string }[];
            expect(items).toContainEqual(
              expect.objectContaining({ id: scheduleId, recordKind: "DECISION" }),
            );
          }
        }
        if (scheduleId) {
          await expect(dialog.getByRole("option", { name: /업무 계약.*최대 5일/ })).toHaveCount(1);
          await dialog.getByLabel("이 사건의 승인된 보관 일정").selectOption(scheduleId);
          await expect(dialog.getByLabel(/근거 발생 시각/)).toHaveCount(0);
        } else {
          await dialog.getByLabel(/근거 발생 시각/).fill(local(occurred));
        }
        await dialog.getByLabel("확인에 필요한 발췌").fill(text);
        await dialog.getByRole("checkbox").check();
        const response = postResponse(page, `${api}/originals`);
        await dialog.getByRole("button", { name: "근거 등록", exact: true }).click();
        const saved = await response;
        console.log(`SAIRO-EVIDENCE register ${source} HTTP ${saved.status()}`);
        expect(saved.status()).toBe(200);
        expect(saved.headers()["cache-control"]).toContain("no-store");
        expect(saved.request().postDataJSON()).not.toHaveProperty("businessRetentionDueAt");
        if (scheduleId)
          expect(saved.request().postDataJSON()).toHaveProperty("retentionScheduleId", scheduleId);
        await expect(dialog).toBeHidden();
        return (await saved.json()) as { id: string; kind: string; retentionDueAt: string };
      }

      const basis = await register(
        "BUSINESS_BASIS_SNAPSHOT",
        "Synthetic approved basis",
        "OPERATIONAL_SHORT",
      );
      expect(basis.kind).toBe("RETENTION_BASIS");
      expect(Date.parse(basis.retentionDueAt) - occurred.getTime()).toBe(30 * 86_400_000);
      expect(basis.id).toMatch(/^[a-f0-9-]{36}$/);
      const schedule = randomUUID();
      sqlExec(`
        INSERT INTO billing_withdrawal_retention_schedule (
          id, refund_id, policy_version, basis, record_kind, anchor_at, maximum_days,
          basis_original_id, approved_by, approved_at, synthetic_only
        )
        VALUES ('${schedule}', ${id}, 'SYNTHETIC_V1', 'BUSINESS_CONTRACT', 'DECISION',
          to_timestamp(${occurred.getTime() / 1000}), 5, '${basis.id}', ${me.body.operatorId}, now(), true)
      `);
      const receipt = await register(
        "WRITTEN_EXTRACT",
        "Synthetic written notice",
        "OPERATIONAL_SHORT",
      );
      const decision = await register(
        "SERVICE_AMOUNT_SNAPSHOT",
        extract,
        "BUSINESS_DOCUMENTED",
        schedule,
      );
      expect(Date.parse(decision.retentionDueAt) - occurred.getTime()).toBe(5 * 86_400_000);
      await editor.getByLabel("실제 접수 경로").selectOption("WRITTEN");
      await editor.getByLabel("청약철회 효력일").fill(local(occurred).slice(0, 10));
      await editor.getByLabel("법정 환급 판정").selectOption("NOT_APPLICABLE");
      await editor.getByLabel("접수 근거", { exact: true }).selectOption(receipt.id);
      await editor.getByLabel("서비스·금액 판정 근거").selectOption(decision.id);
      const evidence = postResponse(page, `${api}/evidence`);
      await editor.getByRole("button", { name: "판정 저장" }).click();
      const recorded = await evidence;
      console.log(`SAIRO-EVIDENCE record determination HTTP ${recorded.status()}`);
      expect(recorded.status()).toBe(200);
      await expect(editor).toBeHidden();
      await expect(page.getByRole("button", { name: "근거 검토 확인" })).toHaveCount(0);
    } finally {
      await author.context.close();
    }
    const reviewer = await storedOperatorLogin(browser, "withdrawalreviewer");
    try {
      await operatorStepUp(reviewer);
      const page = reviewer.page;
      await page.goto(url);
      const confirm = page.getByRole("button", { name: "근거 검토 확인" });
      await expect(confirm).toBeDisabled();
      for (const name of ["접수 근거 보기", "서비스·금액 판정 근거 보기"]) {
        await page.getByRole("button", { name }).click();
        const dialog = page.getByRole("dialog", { name: "이 사건의 근거 원본" });
        await dialog.getByRole("button", { name: "내용 확인" }).click();
        await expect(dialog).toBeHidden();
      }
      await expect(page.getByText(extract)).toHaveCount(0);
      const review = postResponse(page, `${api}/originals/review`);
      await confirm.click();
      expect((await review).status()).toBe(204);
      await expect(page.getByText("현재 판정의 근거 검토가 기록되었습니다.")).toBeVisible();
      console.log(
        "SAIRO-EVIDENCE original reviewer 204; 30-day operational basis and 5-day approved schedule",
      );
    } finally {
      await reviewer.context.close();
    }
  } finally {
    sqlExec(`
      DELETE FROM refund_request WHERE id = ${id} AND office_id = ${a.officeId}
        AND invoice_id IN (SELECT id FROM billing_invoice
          WHERE office_id = ${a.officeId} AND price_version = '${marker}');
      DELETE FROM billing_invoice WHERE office_id = ${a.officeId} AND price_version = '${marker}';
    `);
  }
});
