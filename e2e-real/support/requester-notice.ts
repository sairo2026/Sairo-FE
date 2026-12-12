import { createHash } from "node:crypto";
import type { APIRequestContext, Browser } from "@playwright/test";
import { clockOffsetMs } from "./env";
import { forceCheck } from "./flows";
import { operatorStepUpViaDialog, storedOperatorLogin } from "./ops";
import { prepareOperator } from "./operator-setup";
import { DB_CONTAINER, DB_NAME, sqlExec, sqlRows } from "./tenancy-db";
import { expect } from "./test";

export async function recordIsolatedRequesterNotice(
  browser: Browser,
  request: APIRequestContext,
  officeId: number,
  receipt: string,
) {
  expect(DB_CONTAINER).toBe("sairo-launch-postgres");
  expect(DB_NAME).toBe("sairo_launch_e2e");
  expect(Number.isSafeInteger(officeId) && officeId > 0).toBe(true);
  const hash = createHash("sha256").update(receipt).digest("hex");
  const businessNow = Date.now() + clockOffsetMs();
  const clock = `'${new Date(businessNow).toISOString()}'::timestamptz`;
  // The browser already created the synthetic receipt. Seed only the elapsed-time
  // history, so the browser can test actual recording without waiting for ten days.
  const seeded = sqlExec(`
    WITH target AS (
      SELECT id, office_id, request_type FROM legal_guest_privacy_intake
       WHERE receipt_hash = '${hash}' AND office_id = ${officeId} AND status = 'RECEIVED'
    ), created AS (
      INSERT INTO privacy_request
          (office_id, request_type, identity_status, received_at, legal_basis, legal_due_at,
           internal_due_at, request_scope, status, handler_type)
      SELECT office_id,
             CASE WHEN request_type = 'CONSENT_WITHDRAWAL' THEN 'WITHDRAWAL' ELSE request_type END,
             'VERIFIED', ${clock} - interval '11 days',
             '합성 시험 근거', ${clock} - interval '1 day', ${clock} - interval '1 day',
             '합성 시험 범위', 'FORWARDED', 'OFFICE'
        FROM target
      RETURNING id, office_id
    ), linked AS (
      UPDATE legal_guest_privacy_intake i
         SET status = 'CONVERTED', verification_status = 'VERIFIED', privacy_request_id = c.id,
             received_at = ${clock} - interval '11 days'
        FROM target t, created c WHERE i.id = t.id
      RETURNING i.id, i.office_id, i.privacy_request_id
    ), scheduled AS (
      INSERT INTO guest_privacy_followup
          (intake_id, privacy_request_id, office_id, action, scheduled_at, recorded_at,
           notified_owner_count)
      SELECT id, privacy_request_id, office_id, 'DUE_REQUESTER',
             ${clock} - interval '1 day', ${clock}, 0
        FROM linked
      RETURNING privacy_request_id
    )
    SELECT privacy_request_id FROM scheduled
  `);
  const requestId = Number(seeded);
  expect(Number.isSafeInteger(requestId) && requestId > 0).toBe(true);
  await prepareOperator(browser, request, "privacy-notice", ["개인정보담당"]);
  const operator = await storedOperatorLogin(browser, "privacy-notice");
  const page = operator.page;
  try {
    await page.goto(`/ops/privacy-requests/${requestId}`);
    await expect(page.getByText("안내 기록 대기")).toBeVisible();
    await page.getByRole("button", { name: "처리 기한 안내 기록" }).click();
    const dialog = page.getByRole("dialog", { name: "처리 기한 안내 기록" });
    await dialog.getByLabel("실제 안내 방법").selectOption("EMAIL");
    const seoul = new Date(businessNow + (9 * 60 - 10) * 60_000).toISOString().slice(0, 19);
    await dialog.getByLabel("실제 안내 시각 (한국시간)").fill(seoul);
    const save = dialog.getByRole("button", { name: "안내 이력 저장" });
    await expect(save).toBeDisabled();
    await forceCheck(dialog.getByRole("checkbox", { name: /승인된 방법으로 안내를 완료/ }));
    await expect(save).toBeEnabled();
    page.on("response", (response) => {
      if (
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/requester-notices/DUE_REQUESTER")
      ) {
        console.log(`SAIRO-EVIDENCE guest requester notice POST status=${response.status()}`);
      }
    });
    const accepted = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname.endsWith("/requester-notices/DUE_REQUESTER") &&
        response.ok(),
    );
    await save.click();
    await operatorStepUpViaDialog(operator, "출시 시험 개인정보담당");
    expect((await accepted).ok()).toBe(true);
    await expect(page.getByText("안내 기록 완료")).toBeVisible();
    expect(
      sqlRows(`
        SELECT c.channel, count(*)::integer AS count
          FROM guest_privacy_notice_confirmation c
          JOIN guest_privacy_followup f ON f.intake_id = c.intake_id AND f.action = c.action
         WHERE f.privacy_request_id = ${requestId}
         GROUP BY c.channel
      `),
    ).toEqual([{ channel: "EMAIL", count: 1 }]);
    console.log("SAIRO-EVIDENCE guest due notice is recorded once by the authorized operator");
  } finally {
    await operator.context.close();
  }
}
