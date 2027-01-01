import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type BrowserContext, type Page } from "@playwright/test";
import { API_ORIGIN, clockOffsetMs, FRONT_ORIGIN } from "./env";
import { pickVisitCandidate, pickVisitCustomer } from "./flows";
import { sqlValue } from "./tenancy-db";

/**
 * Second real-stack verification helpers. Results and screenshots go to REAL_FOLLOWUP_OUT (outside the repo).
 * Every request outside the loopback stack is aborted and recorded, so a run can prove it never
 * reached a production host.
 */
export const S3_ORIGIN = "http://127.0.0.1:18333";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
export const blockedHosts: string[] = [];

export function outDir(): string {
  const dir = process.env.REAL_FOLLOWUP_OUT;
  if (!dir) throw new Error("REAL_FOLLOWUP_OUT is required");
  return dir;
}

export function writeResult(name: string, value: unknown) {
  const path = join(outDir(), name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 1));
}

export async function shot(page: Page, name: string, fullPage = true) {
  const path = join(outDir(), "captures", name);
  mkdirSync(dirname(path), { recursive: true });
  await page.screenshot({ path, fullPage });
}

/** Loopback-only guard that also lets the isolated S3-compatible store through. */
export async function guardLoopback(context: BrowserContext, extra: string[] = [S3_ORIGIN]) {
  const allowed = new Set([API_ORIGIN, FRONT_ORIGIN, ...extra]);
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (!allowed.has(url.origin) || !LOOPBACK.has(url.hostname)) {
      blockedHosts.push(url.host);
      return route.abort("blockedbyclient");
    }
    return route.continue();
  });
}

export function seoulDate(offsetDays: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
    new Date(Date.now() + clockOffsetMs() + offsetDays * 86_400_000),
  );
}

export function phoneOf(seed: string) {
  const digits = `${Date.now()}${seed}`.replace(/\D/g, "").slice(-8);
  return `010${digits}`;
}

export function dashed(phone: string) {
  return `${phone.slice(0, 3)}-${phone.slice(3, 7)}-${phone.slice(7)}`;
}

let addressSerial = 0;

export async function createProperty(page: Page, name: string, manager: string) {
  // 같은 주소가 이미 있으면 중복 확인 창이 떠서 등록이 멈춘다. 시각과 차례로 번지를 정해 겹치지 않게 한다.
  const lot = `${Date.now() % 1_000_000}-${(addressSerial += 1)}`;
  await page.goto("/properties/new");
  await page.getByLabel(/^매물명/).fill(name);
  await page.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "아파트" });
  await page.getByLabel("매물 주소").fill(`서울특별시 종로구 검증로 ${lot}`);
  await page.getByLabel("담당자").selectOption({ label: manager });
  await page.getByRole("button", { name: "활성 등록" }).click();
  await expect(page).toHaveURL(/\/properties\/\d+$/, { timeout: 20_000 });
  return new URL(page.url()).pathname;
}

export async function createCustomer(
  page: Page,
  name: string,
  email: string,
  manager: string,
  phone: string,
) {
  await page.goto("/customers/new");
  await page.getByLabel(/^이름/).fill(name);
  await page.getByLabel("연락처", { exact: true }).fill(phone);
  await page.getByLabel("이메일 주소").fill(email);
  await page.getByLabel(/^담당자/).selectOption({ label: manager });
  await page.getByLabel(/^수집 경로/).fill("전화 문의");
  await page.getByLabel(/^처리 근거/).selectOption("CONSENT");
  await page.getByLabel(/^수집 목적/).fill("매물 상담");
  await page.getByLabel(/^보유 기한/).fill("2029-11-10");
  await page.getByRole("button", { name: "등록", exact: true }).click();
  await expect(page).toHaveURL(/\/customers\/\d+$/);
  return new URL(page.url()).pathname;
}

export async function createCoordination(page: Page, customer: string, property: string) {
  await page.goto("/coordinations/new");
  await pickVisitCustomer(page, customer);
  await pickVisitCandidate(page, property);
  await page.getByRole("button", { name: "조율 만들기" }).click();
  await expect(page).toHaveURL(/\/coordinations\/\d+$/);
  const path = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "고객 링크 발급" }).click();
  const link = new URL(await page.getByLabel("발급된 링크").inputValue());
  return { path, token: link.hash.slice(1) || link.pathname.split("/").at(-1) || "" };
}

export async function issueApproval(
  page: Page,
  propertyPath: string,
  name: string,
  phone: string,
  validFrom = seoulDate(-1),
) {
  await page.goto(`${propertyPath}/access-approvals`);
  await page.getByRole("button", { name: "+ 출입승인 등록" }).click();
  const dialog = page.getByRole("dialog", { name: "출입승인 등록" });
  await dialog.getByLabel("승인자 이름").fill(name);
  await dialog.getByLabel("승인자 연락처").fill(phone);
  await dialog.getByLabel("승인 시작일").fill(validFrom);
  await dialog.getByLabel("승인 종료일").fill("2099-12-31");
  await dialog.getByRole("button", { name: "등록", exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "링크 발급" }).click();
  const linkDialog = page.getByRole("dialog", { name: "승인자 링크" });
  const value = await linkDialog.getByLabel("발급된 링크").inputValue();
  await linkDialog.getByRole("button", { name: "닫기" }).first().click();
  const link = new URL(value);
  return link.hash.slice(1) || link.pathname.split("/").at(-1) || "";
}

export function officeIdOf(email: string): number {
  return Number(
    sqlValue(
      `select m.office_id from office_membership m join app_user u on u.id = m.user_id where u.email = '${email}' and m.status = 'APPROVED' order by m.id desc limit 1`,
    ),
  );
}
