import { mkdir, writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { settle, useMockOfficeRole } from "../support/app";
import { fixMockClock } from "../support/scenario";

// 진단 전용. 병합하지 않는다. 좁은 화면에서 눌리거나 잘린 글자를 찾는다.
const OFFICE =
  "/home /tasks /tasks/open /calendar /work-status /notifications /properties /properties/new /properties/501 /properties/501/edit /properties/501/building /properties/501/cross-office /properties/501/access-approvals /properties/buildings /properties/categories /granted-properties /customers /customers/new /customers/301 /customers/301/edit /customers/merge /shared-customers /coordinations /coordinations/new /coordinations/direct-record /coordinations/supervision /coordinations/trust /contracts /contracts/new /contracts/9101 /contracts/9101/edit /contracts/9101/documents /contracts/9101/fees /contracts/9101/followups /contracts/9101/payments /contracts/9101/renew /quick-records /import /import/scan /exports /archive /settlements /settlements/2026-11/details /members /members/requests /members/delegations /members/owner-transfer /memberships /office /office/close /office/membership /office/record-scope /office/verification /billing /billing/plans /billing/invoices /billing/refunds /billing/card-guide /billing/consent /billing/start-agreement /billing/tax-recipient /billing/promotion-periods /billing/price-changes /billing/auth-suspension /billing/return-guide /settings /settings/contact /settings/login-methods /account /account/consents /account/withdrawal /support /support/new /privacy-requests /help /return".split(
    " ",
  );
const PUBLIC =
  "/login /login/email /signup /signup/email /password/forgot /pricing /install /legal /legal/terms /legal/privacy /legal/refund-policy /legal/subscription-terms /legal/processing-outsourcing /privacy/subprocessing /unsubscribe /approver/account/login".split(
    " ",
  );
const OPS =
  "/ops/login /ops/announcements /ops/audit-log /ops/authority-requests /ops/billing /ops/billing/internal-test-offices /ops/billing/promotions /ops/billing/reconciliation /ops/billing/refunds /ops/billing/tax-documents /ops/company-info /ops/deletion-queue /ops/enterprise-leads /ops/file-retention /ops/guest-privacy-intakes /ops/import-support /ops/incidents /ops/inquiries /ops/integrations /ops/launch /ops/launch-paid-promotion-policies /ops/launch-promotion-policies /ops/launch-promotion-targets /ops/members /ops/offices /ops/operators /ops/operators/invitations /ops/owner-transfers /ops/policy-documents /ops/price-changes /ops/price-schedules /ops/privacy-requests /ops/privacy-requests/grants /ops/raw-access /ops/registrations /ops/retention-rules /ops/security /ops/special-promotion-issuance /ops/start-customer-agreements /ops/system-jobs /ops/terms-hash-checks /ops/trial-events /ops/visit-review-disputes".split(
    " ",
  );

const TARGETS = [
  ...OFFICE.map((path) => ({ kind: "office", path })),
  ...PUBLIC.map((path) => ({ kind: "public", path })),
  ...OPS.map((path) => ({ kind: "ops", path })),
];

const ROLE = "AGENT" as const;

test.use({ viewport: { width: 320, height: 640 } });

for (const { kind, path } of TARGETS) {
  test(`${kind} ${path}`, async ({ page }) => {
    await fixMockClock(page);
    if (kind !== "ops") await useMockOfficeRole(page, kind === "office" ? ROLE : null);
    await page.addInitScript(
      (key) => window.localStorage.setItem(key, "xlarge"),
      "sairo-text-size",
    );
    await page.goto(path);
    await settle(page);
    await page.waitForTimeout(300);
    const found = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const visible = (el: Element) => {
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return box.width > 1 && box.height > 1 && style.visibility !== "hidden";
      };
      const inScroller = (el: Element) => {
        for (let up = el.parentElement; up; up = up.parentElement) {
          if (/auto|scroll/.test(getComputedStyle(up).overflowX)) return true;
        }
        return false;
      };
      const squeezed: string[] = [];
      const outside: string[] = [];
      const clipped: string[] = [];
      for (const el of document.querySelectorAll("body *")) {
        if (!visible(el)) continue;
        for (const node of el.childNodes) {
          const text = node.nodeType === 3 ? (node.textContent ?? "").trim() : "";
          if (text.length < 3) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const rects = [...range.getClientRects()].filter((r) => r.width > 0);
          const lines = new Set(rects.map((r) => Math.round(r.top))).size;
          if (lines >= 3 && text.length / lines < 3)
            squeezed.push(`${text.slice(0, 40)} (${lines}줄)`);
          const right = Math.max(...rects.map((r) => r.right));
          if (right > width + 1 && !inScroller(el)) outside.push(text.slice(0, 40));
          const style = getComputedStyle(el);
          if (
            style.overflowX === "hidden" &&
            style.textOverflow !== "ellipsis" &&
            el.scrollWidth > el.clientWidth + 1 &&
            el.clientWidth > 1
          )
            clipped.push(text.slice(0, 40));
        }
      }
      return {
        overflow: document.documentElement.scrollWidth - width,
        heading: document.querySelector("h1")?.textContent ?? null,
        squeezed,
        outside,
        clipped,
      };
    });
    await mkdir("visual-captures", { recursive: true });
    const name = `${kind}${path.replaceAll("/", "_")}`;
    await page.screenshot({ path: `visual-captures/${name}.png`, fullPage: true });
    await writeFile(
      `visual-captures/${name}.json`,
      JSON.stringify({ path, url: new URL(page.url()).pathname, ...found }, null, 2),
    );
    expect(found.heading ?? "").not.toBe("__never__");
  });
}
