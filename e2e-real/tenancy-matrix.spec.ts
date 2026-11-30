import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { APIRequestContext, BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./support/test";
import { capturedMessage } from "./support/messages";
import { FRONT_ORIGIN } from "./support/env";
import { openPublicPage, pageApi, PASSWORD, type Member } from "./support/flows";
import { addMember, readyOffice } from "./support/office-setup";
import {
  adminSession,
  enrollOperator,
  operatorStepUp,
  storedOperatorLogin,
  xsrfHeaders,
} from "./support/ops";
import {
  dbConfigured,
  officeDigest,
  redis,
  REDIS_CONTAINER,
  sqlRows,
  sqlValue,
} from "./support/tenancy-db";
import { probeRequest, type OwnRefs, type ProbeRequest } from "./support/tenancy-requests";
import { seedOffice, type SeededOffice } from "./support/tenancy-seed";

/**
 * Tenancy and permission matrix over every BE endpoint (tenancy/be-endpoints.json, extracted from
 * the BE controllers by tenancy/extract-be-endpoints.py). Requires a throwaway local stack whose
 * database and Redis containers are given through E2E_DB_CONTAINER, E2E_DB_NAME,
 * E2E_REDIS_CONTAINER and E2E_REDIS_DB.
 *
 * Every write is sent with a valid body (support/tenancy-requests.ts) and every path variable
 * points at a resource that really exists in the other office (support/tenancy-seed.ts), so a
 * request reaches the service's office check instead of stopping at request validation.
 * A row passes only when it is clearly blocked (401/403/404, or a redirect to login) for "DENY",
 * or carries no foreign marker without a server error for "NO_FOREIGN_DATA". 400, 415, 409, 5xx
 * and every other answer are failures unless an entry of ACCEPTED_REJECTIONS explains them.
 * Cross-office writes also compare office A's rows before and after each request.
 */

type Endpoint = {
  method: string;
  path: string;
  controller: string;
  handler: string;
  access: string;
  operatorRoles: string;
};

type Verdict = "BLOCKED" | "ALLOWED" | "INCONCLUSIVE" | "ERROR";

type CallResult = {
  status: number;
  text: string;
  code: string;
  location: string;
  contentType: string;
  /** Times the request was resent after a 503 SESSION_STORE_UNAVAILABLE or a dropped connection. */
  retries: number;
};

/**
 * Answers that are not a 401/403/404 but still prove the request was rejected before any handler
 * ran. Each entry names the only rows it may cover and why the answer is a rejection.
 */
const ACCEPTED_REJECTIONS: {
  id: string;
  reason: string;
  applies: (row: Pick<Row, "case" | "url" | "method">, result: CallResult) => boolean;
}[] = [
  {
    id: "MEMBERSHIP_APPLICATION_ONE_ACTIVE_MEMBERSHIP",
    reason:
      "POST /api/offices/{officeId}/memberships is the join request any signed-in user may send to any verified office, so it has no office ownership check by design. MembershipApplicationService refuses it with 409 PENDING_MEMBERSHIP_EXISTS when the user already has an APPROVED, PENDING or SUSPENDED membership, which office B's members do. The per-request digest shows office A's rows unchanged (a change would fail the row regardless).",
    applies: (row, result) =>
      row.case.startsWith("C2") &&
      row.method === "POST" &&
      /^\/api\/offices\/\d+\/memberships$/.test(row.url) &&
      result.status === 409 &&
      result.code === "PENDING_MEMBERSHIP_EXISTS",
  },
  {
    id: "ENCODED_SLASH_REJECTED_BY_SERVLET_CONTAINER",
    reason:
      "A link token of '../../api/offices/current' is sent as ..%2F..%2Fapi%2Foffices%2Fcurrent. The servlet container refuses encoded slashes in the path with its own HTML 400 page before Spring routing, so no handler, interceptor or office lookup runs and nothing is returned.",
    applies: (row, result) =>
      row.case.startsWith("C11") &&
      row.url.includes("..%2F..%2Fapi%2Foffices%2Fcurrent") &&
      result.status === 400 &&
      result.contentType.startsWith("text/html") &&
      /<h1>HTTP Status 400 – Bad Request<\/h1>/.test(result.text),
  },
];

type Row = {
  case: string;
  principal: string;
  method: string;
  path: string;
  url: string;
  access: string;
  operatorRoles: string;
  expected: "DENY" | "NO_FOREIGN_DATA";
  status: number;
  code: string;
  verdict: Verdict;
  pass: boolean;
  exception: string;
  note: string;
  requestKind: ProbeRequest["kind"];
  /** Path variables that had no real resource and fell back to an id that does not exist. */
  missingForeignIds: string[];
  /** Office A tables whose rows changed across this single request (cross-office writes only). */
  foreignRowsChanged: string[];
  transientRetries: number;
};

const ENDPOINTS = JSON.parse(
  readFileSync(join(__dirname, "tenancy", "be-endpoints.json"), "utf-8"),
) as Endpoint[];
const OUT = process.env.E2E_TENANCY_OUT ?? join("test-results", "tenancy-matrix.json");

const baseAccess = (endpoint: Endpoint) => endpoint.access.split(" ")[0] ?? "";
const MEMBER_ACCESS = new Set(["AUTHENTICATED", "STAFF", "AGENT_OR_OWNER", "OWNER"]);
// Public portal endpoints that answer an anonymous caller with an empty state by design.
const ANON_EMPTY_STATE = new Set([
  "POST /api/public/customer-visit-links/{token}/portal/logout",
  "GET /api/public/customer-visit-links/portal",
  "POST /api/public/customer-visit-links/portal/logout",
]);
// Handlers that check a fresh re-authentication before the office lookup (MembershipAdminService).
const STEP_UP_WRITES = new Set([
  "PATCH /api/memberships/{membershipId}/role",
  "DELETE /api/memberships/{membershipId}",
]);
const NON_RESOURCE_VARS = new Set([
  "yearMonth",
  "date",
  "method",
  "ruleCode",
  "jobName",
  "rowNumber",
]);

test.describe.configure({ mode: "serial" });

// A loaded local machine can make each request take seconds; E2E_TENANCY_SLOW_FACTOR stretches
// every test budget without changing what is asserted.
const SLOW_FACTOR = Math.max(1, Number(process.env.E2E_TENANCY_SLOW_FACTOR ?? 1));
const slow = (ms: number) => ms * SLOW_FACTOR;
test.skip(!dbConfigured() || !REDIS_CONTAINER, "local throwaway DB/Redis containers are required");

type Session = { name: string; context: BrowserContext; page: Page };

const state: {
  ownerA?: Member;
  ownerB?: Member;
  officeA: number;
  officeB: number;
  markers: string[];
  sessions: Map<string, Session>;
  tokens: Record<string, string>;
  notes: string[];
  seededA?: SeededOffice;
  seededB?: SeededOffice;
  /** Office B's own ids that request bodies reference. */
  ownB?: OwnRefs;
  /** Office A's own ids, for principals that act inside office A. */
  ownA?: OwnRefs;
  supportOperatorName?: string;
} = { officeA: 0, officeB: 0, markers: [], sessions: new Map(), tokens: {}, notes: [] };

function seoulDate(offsetDays: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
    new Date(Date.now() + offsetDays * 86_400_000),
  );
}

async function createProperty(page: Page, name: string, manager: string) {
  await page.goto("/properties/new");
  await page.getByLabel(/^매물명/).fill(name);
  await page.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "아파트" });
  await page
    .getByLabel("매물 주소")
    .fill(`서울특별시 종로구 격리로 ${Math.floor(Math.random() * 900 + 10)}`);
  await page.getByLabel("담당 공인중개사").selectOption({ label: manager });
  await page.getByRole("button", { name: "활성 등록" }).click();
  await expect(page).toHaveURL(/\/properties\/\d+$/, { timeout: slow(20_000) });
  return new URL(page.url()).pathname;
}

async function createCustomer(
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
  await page.getByLabel(/^담당 공인중개사/).selectOption({ label: manager });
  await page.getByLabel(/^수집 경로/).fill("전화 문의");
  await page.getByLabel(/^처리 근거/).selectOption("CONSENT");
  await page.getByLabel(/^수집 목적/).fill("매물 상담");
  await page.getByLabel(/^보유 기한/).fill("2029-11-10");
  await page.getByRole("button", { name: "등록", exact: true }).click();
  await expect(page).toHaveURL(/\/customers\/\d+$/);
}

async function createCoordination(page: Page, customer: string, property: string) {
  await page.goto("/coordinations/new");
  await page
    .getByRole("radio", { name: new RegExp(customer) })
    .first()
    .check({ force: true });
  await page.getByRole("checkbox", { name: `${property} 선택` }).check({ force: true });
  await page.getByRole("button", { name: "조율 만들기" }).click();
  await expect(page).toHaveURL(/\/coordinations\/\d+$/);
  await page.getByRole("button", { name: "고객 링크 발급" }).click();
  const link = new URL(await page.getByLabel("발급된 링크").inputValue()).pathname;
  return link.split("/").at(-1) ?? "";
}

async function issueApproval(page: Page, propertyPath: string, name: string, phone: string) {
  await page.goto(`${propertyPath}/access-approvals`);
  await page.getByRole("button", { name: "+ 출입승인 등록" }).click();
  const dialog = page.getByRole("dialog", { name: "출입승인 등록" });
  await dialog.getByLabel("승인자 이름").fill(name);
  await dialog.getByLabel("승인자 연락처").fill(phone);
  await dialog.getByLabel("승인 시작일").fill(seoulDate(-1));
  await dialog.getByLabel("승인 종료일").fill("2099-12-31");
  await dialog.getByRole("button", { name: "등록", exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "링크 발급" }).click();
  const linkDialog = page.getByRole("dialog", { name: "승인자 링크" });
  const value = await linkDialog.getByLabel("발급된 링크").inputValue();
  await linkDialog.getByRole("button", { name: "닫기" }).first().click();
  return new URL(value).pathname.split("/").at(-1) ?? "";
}

function phoneOf(seed: string) {
  const digits = `${Date.now()}${seed}`.replace(/\D/g, "").slice(-8);
  return `010${digits}`;
}

async function officeIdOf(email: string): Promise<number> {
  return Number(
    sqlValue(
      `select m.office_id from office_membership m join app_user u on u.id = m.user_id where u.email = '${email}' and m.status = 'APPROVED' order by m.id desc limit 1`,
    ),
  );
}

type Resolved = { value: string; table: string | null; missing: boolean };

/** Resolve one concrete id for a path variable, preferring office A and never the attacker office B. */
function resolveVar(name: string, path: string, foreign: number, attacker: number): Resolved {
  let table: string | null = null;
  const pick = (t: string) => {
    table = t;
    return sqlValue(
      `select id from ${t} where office_id <> ${attacker} order by (office_id = ${foreign}) desc, id desc limit 1`,
    );
  };
  const via = (t: string, sql: string) => {
    table = t;
    return sqlValue(sql);
  };
  const viaParent = (t: string, parent: string, key: string) =>
    via(
      t,
      `select x.id from ${t} x join ${parent} p on p.id = x.${key} where p.office_id <> ${attacker} order by (p.office_id = ${foreign}) desc, x.id desc limit 1`,
    );
  const viaProperty = (t: string) => viaParent(t, "property", "property_id");
  const viaContract = (t: string) => viaParent(t, "contract", "contract_id");
  const viaCustomer = (t: string) => viaParent(t, "customer", "customer_id");
  let value: string | null = null;
  switch (name) {
    case "propertyId":
      value = pick("property");
      break;
    case "coordinationId":
      value = pick("visit_coordination");
      break;
    case "contractId":
      value = pick("contract");
      break;
    case "customerId":
      value = pick("customer");
      break;
    case "membershipId":
      value = via(
        "office_membership",
        `select id from office_membership where office_id <> ${attacker} order by (office_id = ${foreign}) desc, (role <> 'OWNER') desc, id desc limit 1`,
      );
      break;
    case "approvalId":
      value = viaProperty("property_access_approval");
      break;
    case "requestId":
      if (path.includes("privacy-requests"))
        // A member's own privacy request belongs to the requesting user, not to an office.
        value = via(
          "privacy_request",
          `select p.id from privacy_request p where p.requester_user_id not in (select user_id from office_membership where office_id = ${attacker}) order by (p.requester_user_id in (select user_id from office_membership where office_id = ${foreign})) desc, p.id desc limit 1`,
        );
      else if (path.includes("import-support")) value = pick("import_support_request");
      else if (path.includes("refund")) value = pick("refund_request");
      else if (path.includes("raw-access"))
        value = via(
          "ops_raw_access_grant",
          "select id from ops_raw_access_grant order by id desc limit 1",
        );
      else if (path.includes("authority-requests"))
        value = via(
          "legal_authority_request",
          "select id from legal_authority_request order by id desc limit 1",
        );
      else if (path.includes("change-requests")) value = pick("office_change_request");
      else value = viaParent("visit_request", "visit_coordination", "coordination_id");
      break;
    case "grantId":
      if (path.includes("return-grants")) value = pick("return_grant");
      else if (path.includes("archive-grants")) value = pick("archive_grant");
      else if (path.includes("promotion")) value = pick("promotion_grant");
      else if (path.includes("apply-grants"))
        value = via(
          "visit_property_apply_grant",
          `select id from visit_property_apply_grant where owner_office_id <> ${attacker} order by (owner_office_id = ${foreign}) desc, id desc limit 1`,
        );
      break;
    case "batchId":
      value = pick("import_batch");
      break;
    case "inquiryId":
      value = pick("support_inquiry");
      break;
    case "registrationId":
      value = via(
        "office_registration",
        `select id from office_registration where coalesce(resulting_office_id, 0) <> ${attacker} order by (resulting_office_id = ${foreign}) desc, id desc limit 1`,
      );
      break;
    case "refundId":
      value = pick("refund_request");
      break;
    case "invoiceId":
      value = pick("billing_invoice");
      break;
    case "exportId":
      value = pick("export_job");
      break;
    case "itemId":
    case "scheduleItemId":
      value = pick("visit_schedule_item");
      break;
    case "documentId":
      value = viaContract("contract_document");
      break;
    case "feeId":
      value = viaContract("contract_fee");
      break;
    case "scheduleId":
      value = path.includes("price-schedules")
        ? via("price_schedule", "select id from price_schedule order by id desc limit 1")
        : viaContract("contract_payment_schedule");
      break;
    case "categoryId":
      // System categories are shared by every office; only a custom one has an owner.
      value = via(
        "property_category",
        `select id from property_category where office_id is not null and office_id <> ${attacker} order by (office_id = ${foreign}) desc, id desc limit 1`,
      );
      break;
    case "taskId":
      value = path.includes("contract-followup-tasks")
        ? viaContract("contract_followup_task")
        : pick("task");
      break;
    case "officeId":
      value = String(foreign);
      table = "office";
      break;
    case "userId":
      value = via(
        "app_user",
        `select user_id from office_membership where office_id = ${foreign} and role = 'OWNER' limit 1`,
      );
      break;
    case "photoId":
      value = viaProperty("property_photo");
      break;
    case "offerId":
      value = viaProperty("property_offer");
      break;
    case "consultationId":
      value = viaCustomer("customer_consultation");
      break;
    case "linkId":
      value = pick("property_owner_occupant");
      break;
    case "interestId":
      value = pick("customer_property_interest");
      break;
    case "conditionId":
      value = viaCustomer("customer_demand_condition");
      break;
    case "eventId":
      value = pick("entity_lifecycle_event");
      break;
    case "candidateId":
      value = pick("visit_candidate_property");
      break;
    case "reviewId":
      value = via(
        "visit_review",
        `select id from visit_review where reviewed_office_id <> ${attacker} order by (reviewed_office_id = ${foreign}) desc, id desc limit 1`,
      );
      break;
    case "preferredBrokerId":
      value = via(
        "visit_preferred_broker",
        `select b.id from visit_preferred_broker b join property_access_approval a on a.id = b.approval_id join property p on p.id = a.property_id where p.office_id <> ${attacker} order by (p.office_id = ${foreign}) desc, b.id desc limit 1`,
      );
      break;
    case "noticeId":
      if (path.includes("price-change-notices")) value = pick("pricing_change_notice");
      else if (path.includes("visit-assistant-notices"))
        value = via(
          "visit_assistant_notice_log",
          `select n.id from visit_assistant_notice_log n join visit_schedule_item i on i.id = n.schedule_item_id where i.office_id <> ${attacker} order by (i.office_id = ${foreign}) desc, n.id desc limit 1`,
        );
      else if (path.includes("visit-request-notices"))
        value = via(
          "visit_request_notice",
          `select n.id from visit_request_notice n join visit_request r on r.id = n.request_id join visit_coordination c on c.id = r.coordination_id where c.office_id <> ${attacker} order by (c.office_id = ${foreign}) desc, n.id desc limit 1`,
        );
      break;
    case "disputeId":
      value = pick("visit_review_dispute");
      break;
    case "transferId":
      value = pick("office_owner_transfer");
      break;
    case "fieldDefinitionId":
      value = pick("property_custom_field_definition");
      break;
    case "notificationId":
      value = pick("notification");
      break;
    case "attachmentId":
      value = via(
        "support_inquiry_attachment",
        `select x.id from support_inquiry_attachment x join support_inquiry s on s.id = x.inquiry_id where s.office_id <> ${attacker} order by (s.office_id = ${foreign}) desc, x.id desc limit 1`,
      );
      break;
    case "rosterId":
      value = pick("employment_roster");
      break;
    case "rowNumber":
      // A row index inside the batch; ImportRowResultService locks the batch by office first.
      return { value: "2", table: null, missing: false };
    case "method":
      return { value: "KAKAO", table: null, missing: false };
    case "ruleCode":
      return { value: "CUSTOMER", table: null, missing: false };
    case "jobName":
      return { value: "billing-renewal", table: null, missing: false };
    case "yearMonth":
      return { value: seoulDate(0).slice(0, 7), table: null, missing: false };
    case "date":
      return { value: seoulDate(0), table: null, missing: false };
    case "token":
      return {
        value: `tenancy-guess-${Math.random().toString(36).slice(2)}${"x".repeat(24)}`,
        table: null,
        missing: false,
      };
    default:
      value = null;
  }
  return { value: value ?? "999999", table, missing: value === null };
}

const VERSIONED = new Set<string>();

function versionOf(table: string | null, id: string): number | null {
  if (!table || !/^\d+$/.test(id)) return null;
  if (VERSIONED.size === 0)
    for (const row of sqlRows<{ t: string }>(
      "select table_name t from information_schema.columns where table_schema='public' and column_name='version'",
    ))
      VERSIONED.add(row.t);
  if (!VERSIONED.has(table)) return null;
  const value = sqlValue(`select version from ${table} where id = ${id}`);
  return value === null ? null : Number(value);
}

type Target = {
  url: string;
  vars: Record<string, string>;
  version: number | null;
  missing: string[];
};

function concretePath(
  endpoint: Endpoint,
  foreign: number,
  attacker: number,
  overrides: Record<string, string> = {},
): Target {
  const vars: Record<string, string> = {};
  const missing: string[] = [];
  let version: number | null = null;
  const url = endpoint.path.replace(/\{(\w+)[^}]*\}/g, (_, name: string) => {
    if (name in overrides) {
      vars[name] = overrides[name] ?? "";
      return encodeURIComponent(vars[name]);
    }
    const resolved = resolveVar(name, endpoint.path, foreign, attacker);
    vars[name] = resolved.value;
    if (resolved.missing) missing.push(name);
    // The leaf resource's version is what If-Match guards.
    version = versionOf(resolved.table, resolved.value) ?? version;
    return encodeURIComponent(resolved.value);
  });
  return { url, vars, version, missing };
}

function classify(status: number, location: string): Verdict {
  if ([401, 403, 404].includes(status)) return "BLOCKED";
  if (status >= 300 && status < 400)
    return /error=UNAUTHENTICATED|\/login/.test(location) ? "BLOCKED" : "ALLOWED";
  if (status >= 200 && status < 300) return "ALLOWED";
  if (status >= 500) return "ERROR";
  return "INCONCLUSIVE";
}

// A request that must not show office A data passes only when an answer came back, it is not a
// server error and it carries no office A marker. Status 0 means no answer, so nothing was checked.
function noForeignDataPass(verdict: Verdict, status: number, leakedCount: number): boolean {
  return leakedCount === 0 && verdict !== "ERROR" && status !== 0;
}

async function call(
  context: BrowserContext | APIRequestContext,
  method: string,
  url: string,
  probeRequestValue: ProbeRequest,
): Promise<CallResult> {
  const request = "request" in context ? context.request : context;
  const headers: Record<string, string> = { ...probeRequestValue.headers };
  if ("request" in context) Object.assign(headers, await xsrfHeaders(context));
  if (probeRequestValue.kind === "json") headers["Content-Type"] = "application/json";
  const target = `${FRONT_ORIGIN}${url}${probeRequestValue.query ? `?${probeRequestValue.query}` : ""}`;
  let retries = 0;
  for (;;) {
    let response;
    try {
      response = await request.fetch(target, {
        method,
        headers,
        data: probeRequestValue.kind === "json" ? probeRequestValue.json : undefined,
        multipart: probeRequestValue.kind === "multipart" ? probeRequestValue.multipart : undefined,
        maxRedirects: 0,
        failOnStatusCode: false,
        timeout: 60_000,
      });
    } catch (error) {
      // A reset or timed-out connection carries no answer at all; send it again, and if it never
      // answers record status 0, which counts as a failure.
      if (retries < 4) {
        retries += 1;
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        continue;
      }
      return {
        status: 0,
        text: String(error).slice(0, 300),
        code: "",
        location: "",
        contentType: "",
        retries,
      };
    }
    const text = await response.text().catch(() => "");
    let code = "";
    let retryAfterSeconds = 5;
    try {
      const body = JSON.parse(text) as { code?: string; retryAfterSeconds?: number };
      code = body.code ?? "";
      retryAfterSeconds = body.retryAfterSeconds ?? retryAfterSeconds;
    } catch {
      code = "";
    }
    // The BE answers 503 SESSION_STORE_UNAVAILABLE with a retry hint when Redis is too slow to
    // read the session; it says nothing about authorization, so the same request is sent again.
    // A write that changed office A before failing is still caught by the per-request digest.
    if (response.status() === 503 && code === "SESSION_STORE_UNAVAILABLE" && retries < 4) {
      retries += 1;
      await new Promise((resolve) => setTimeout(resolve, retryAfterSeconds * 1000));
      continue;
    }
    return {
      status: response.status(),
      text,
      code,
      location: response.headers()["location"] ?? "",
      contentType: response.headers()["content-type"] ?? "",
      retries,
    };
  }
}

const rows: Row[] = [];

/** Office A digest kept between cross-office writes, so each write is checked on its own. */
let lastDigest: Record<string, string> | null = null;

function digestChange(): string[] {
  const now = officeDigest(state.officeA);
  const before = lastDigest ?? now;
  lastDigest = now;
  return Object.keys({ ...before, ...now }).filter((key) => before[key] !== now[key]);
}

async function probe(
  caseName: string,
  principal: string,
  context: BrowserContext | APIRequestContext,
  endpoint: Endpoint,
  target: Target,
  options: {
    expected?: Row["expected"];
    own?: OwnRefs;
    watchForeignRows?: boolean;
    /**
     * The caller holds a live session, so a 401 means that session was lost, not that the request
     * was refused. "role" also requires the 403 of a role check.
     */
    live?: "session" | "role";
  } = {},
) {
  const expected = options.expected ?? "DENY";
  const method = endpoint.method === "ANY" ? "GET" : endpoint.method;
  const own = options.own ?? state.ownB;
  if (!own) throw new Error("own references are not prepared");
  const requestValue = probeRequest({
    method,
    path: endpoint.path,
    vars: target.vars,
    version: target.version,
    own,
  });
  const watch = Boolean(options.watchForeignRows) && method !== "GET";
  if (watch && lastDigest === null) lastDigest = officeDigest(state.officeA);
  const result = await call(context, method, target.url, requestValue);
  const foreignRowsChanged = watch ? digestChange() : [];
  const verdict = classify(result.status, result.location);
  let pass: boolean;
  let note = "";
  if (expected === "DENY") {
    pass = verdict === "BLOCKED";
    if (!pass) note = result.text.slice(0, 300);
    if (pass && options.live && result.status === 401) {
      pass = false;
      note = `401 for a live ${principal} session: the session was lost, nothing was checked`;
    } else if (pass && options.live === "role" && result.status !== 403) {
      pass = false;
      note = `expected the role check's 403, got ${result.status}`;
    }
  } else {
    const leaked = state.markers.filter((marker) => result.text.includes(marker));
    pass = noForeignDataPass(verdict, result.status, leaked.length);
    note = leaked.length
      ? `foreign markers: ${leaked.join(",")}`
      : verdict === "ERROR"
        ? result.text.slice(0, 300)
        : result.status === 0
          ? `no response: ${result.text.slice(0, 280)}`
          : "";
  }
  const base = { case: caseName, url: target.url, method };
  let exception = "";
  if (!pass) {
    const accepted = ACCEPTED_REJECTIONS.find((entry) => entry.applies(base, result));
    if (accepted) {
      pass = true;
      exception = accepted.id;
    }
  }
  if (foreignRowsChanged.length > 0) {
    pass = false;
    note = `office A rows changed: ${foreignRowsChanged.join(",")} ${note}`;
  }
  rows.push({
    ...base,
    principal,
    path: endpoint.path,
    access: endpoint.access,
    operatorRoles: endpoint.operatorRoles,
    expected,
    status: result.status,
    code: result.code,
    verdict,
    pass,
    exception,
    note,
    requestKind: requestValue.kind,
    missingForeignIds: target.missing,
    foreignRowsChanged,
    transientRetries: result.retries,
  });
}

const extras: Record<string, unknown> = {};
const csrfControls: Record<string, number> = {};

/**
 * A CSRF rejection answers 403 like an office or role check does. Before a principal's 403s are
 * counted as blocked, one harmless write of its own (mark its notifications read) must succeed
 * through the same request path, which proves its CSRF header is accepted.
 */
async function csrfControl(principal: string, context: BrowserContext) {
  const result = await call(context, "POST", "/api/notifications/read-all", {
    headers: {},
    kind: "none",
  });
  csrfControls[principal] = result.status;
  expect(result.status, `${principal} own write through the probe path`).toBe(204);
}

function writeOut(extra: Record<string, unknown> = {}) {
  Object.assign(extras, extra);
  mkdirSync(dirname(OUT), { recursive: true });
  const summary: Record<string, Record<string, number>> = {};
  for (const row of rows) {
    const bucket = (summary[row.case] ??= {});
    const key = !row.pass ? `FAIL_${row.verdict}` : row.exception ? "exception" : "pass";
    bucket[key] = (bucket[key] ?? 0) + 1;
  }
  writeFileSync(
    OUT,
    JSON.stringify(
      {
        endpoints: ENDPOINTS.length,
        total: rows.length,
        passed: rows.filter((row) => row.pass && !row.exception).length,
        exceptions: rows.filter((row) => row.exception).length,
        failed: rows.filter((row) => !row.pass).length,
        transientRetries: rows.reduce((sum, row) => sum + row.transientRetries, 0),
        acceptedRejections: ACCEPTED_REJECTIONS.map(({ id, reason }) => ({ id, reason })),
        csrfControls,
        summary,
        notes: state.notes,
        ...extras,
        rows,
      },
      null,
      1,
    ),
  );
}

test("판정 규칙: 응답이 없거나 서버 오류인 요청은 어떤 기대에서도 통과가 아니다", () => {
  for (const status of [0, 400, 409, 415, 500, 503]) {
    expect(classify(status, "")).not.toBe("BLOCKED");
    expect(noForeignDataPass(classify(status, ""), status, 0)).toBe(status < 500 && status !== 0);
  }
  expect(classify(0, "")).toBe("INCONCLUSIVE");
  expect(noForeignDataPass(classify(200, ""), 200, 0)).toBe(true);
  expect(noForeignDataPass(classify(200, ""), 200, 1)).toBe(false);
  expect(noForeignDataPass(classify(404, ""), 404, 0)).toBe(true);
});

test("격리 시험용 사무소 A·B와 역할별 계정, 운영자, 승인자·고객 세션을 준비한다", async ({
  browser,
  request,
}) => {
  test.setTimeout(slow(900_000));
  // Owner A gets its own context so the session outlives this test (the fixture page closes).
  const ownerASide = await openPublicPage(browser);
  const ownerAPage = ownerASide.page;
  const a = await readyOffice(ownerAPage, browser, request, "격리A대표", "격리A공인중개사사무소");
  state.ownerA = a.owner;
  state.sessions.set("ownerA", { name: "ownerA", ...ownerASide });
  for (const [role, label] of [
    ["AGENT", "agentA"],
    ["DEPUTY", "deputyA"],
    ["AGENT", "agentA2"],
  ] as const) {
    const added = await addMember(ownerAPage, browser, request, role, `격리${label}`);
    state.sessions.set(label, { name: label, context: added.page.context(), page: added.page });
  }
  await createProperty(ownerAPage, "격리A 아파트", a.owner.name);
  const propertyA = new URL(ownerAPage.url()).pathname;
  await createCustomer(
    ownerAPage,
    "격리A고객",
    `tenancy-a-${Date.now().toString(36)}@example.com`,
    a.owner.name,
    phoneOf("1"),
  );
  state.tokens.customerA = await createCoordination(ownerAPage, "격리A고객", "격리A 아파트");
  state.tokens.approverA = await issueApproval(ownerAPage, propertyA, "격리A승인자", phoneOf("2"));
  const members = await pageApi<{ items?: { membershipId: number; role: string }[] }>(
    ownerAPage,
    "GET",
    "/api/offices/current/memberships",
  );
  const ownerMembership = members.body.items?.find((m) => m.role === "OWNER")?.membershipId;
  const draft = await pageApi(
    ownerAPage,
    "POST",
    `/api/properties/${propertyA.split("/").at(-1)}/contracts/drafts`,
    {
      dealType: "JEONSE",
      managingMembershipId: ownerMembership,
    },
  );
  state.notes.push(`A contract draft: ${draft.status}`);

  const ownerBSide = await openPublicPage(browser);
  const b = await readyOffice(
    ownerBSide.page,
    browser,
    request,
    "격리B대표",
    "격리B공인중개사사무소",
  );
  state.ownerB = b.owner;
  state.sessions.set("ownerB", { name: "ownerB", ...ownerBSide });
  const agentB = await addMember(ownerBSide.page, browser, request, "AGENT", "격리agentB");
  state.sessions.set("agentB", {
    name: "agentB",
    context: agentB.page.context(),
    page: agentB.page,
  });
  await createProperty(ownerBSide.page, "격리B 아파트", b.owner.name);
  const propertyB = new URL(ownerBSide.page.url()).pathname;
  const customerBEmail = `tenancy-b-${Date.now().toString(36)}@example.com`;
  await createCustomer(ownerBSide.page, "격리B고객", customerBEmail, b.owner.name, phoneOf("3"));
  state.tokens.customerB = await createCoordination(ownerBSide.page, "격리B고객", "격리B 아파트");
  const approverBPhone = phoneOf("4");
  state.tokens.approverB = await issueApproval(
    ownerBSide.page,
    propertyB,
    "격리B승인자",
    approverBPhone,
  );

  state.officeA = await officeIdOf(a.owner.email);
  state.officeB = await officeIdOf(b.owner.email);
  expect(state.officeA).toBeGreaterThan(0);
  expect(state.officeB).toBeGreaterThan(0);
  expect(state.officeA).not.toBe(state.officeB);
  state.markers = [
    "격리A공인중개사사무소",
    "격리A 아파트",
    "격리A고객",
    "격리A승인자",
    a.owner.email,
  ];

  // A contract draft for office B too, so both offices hold the same kinds of resources.
  const ownerBMembership = Number(
    sqlValue(
      `select id from office_membership where office_id = ${state.officeB} and role = 'OWNER' and status = 'APPROVED' limit 1`,
    ),
  );
  const draftB = await pageApi(
    ownerBSide.page,
    "POST",
    `/api/properties/${propertyB.split("/").at(-1)}/contracts/drafts`,
    { dealType: "JEONSE", managingMembershipId: ownerBMembership },
  );
  state.notes.push(`B contract draft: ${draftB.status}`);

  const first = (sql: string) => Number(sqlValue(sql) ?? 0);
  const officeRefs = (officeId: number, otherOfficeId: number, customerToken: string) => {
    const propertyId = first(
      `select id from property where office_id = ${officeId} order by id limit 1`,
    );
    return {
      propertyId,
      customerId: first(
        `select id from customer where office_id = ${officeId} order by id limit 1`,
      ),
      coordinationId: first(
        `select id from visit_coordination where office_id = ${officeId} order by id limit 1`,
      ),
      ownerMembershipId: first(
        `select id from office_membership where office_id = ${officeId} and role = 'OWNER' and status = 'APPROVED' limit 1`,
      ),
      officeId,
      otherOfficeId,
      customerToken,
    };
  };
  const refsA = officeRefs(state.officeA, state.officeB, state.tokens.customerA ?? "");
  const refsB = officeRefs(state.officeB, state.officeA, state.tokens.customerB ?? "");
  state.seededA = await seedOffice(ownerAPage, {
    label: "격리A",
    ...refsA,
    visit: {
      customerToken: state.tokens.customerA ?? "",
      approverToken: state.tokens.approverA ?? "",
    },
  });
  state.seededB = await seedOffice(ownerBSide.page, { label: "격리B", ...refsB });
  const own = (refs: typeof refsA, seeded: SeededOffice): OwnRefs => ({
    officeId: refs.officeId,
    officeVersion: first(`select version from office where id = ${refs.officeId}`),
    ownerMembershipId: refs.ownerMembershipId,
    agentMembershipId: first(
      `select id from office_membership where office_id = ${refs.officeId} and role = 'AGENT' and status = 'APPROVED' order by id limit 1`,
    ),
    propertyId: refs.propertyId,
    customerId: refs.customerId,
    contractId: first(
      `select id from contract where office_id = ${refs.officeId} order by id limit 1`,
    ),
    categoryId: seeded.ids.categoryId ?? 0,
    approvalId: first(
      `select id from property_access_approval where property_id = ${refs.propertyId} order by id limit 1`,
    ),
    candidatePropertyId: first(
      `select id from visit_candidate_property where coordination_id = ${refs.coordinationId} order by id limit 1`,
    ),
    otherOfficeId: refs.otherOfficeId,
    customerToken: refs.customerToken,
    noticeVersion: "1.0",
  });
  state.ownA = own(refsA, state.seededA);
  state.ownB = own(refsB, state.seededB);

  // Optional principals: a failure here is recorded and the dependent cases report "not verified".
  try {
    // Customer portal session of office B's customer.
    const customer = await openPublicPage(browser);
    const otp = await customer.context.request.post(
      `${FRONT_ORIGIN}/api/public/customer-visit-links/${state.tokens.customerB}/portal/otp`,
      { data: {}, headers: await xsrfHeaders(customer.context) },
    );
    state.notes.push(`customer B portal otp: ${otp.status()}`);
    if (otp.ok()) {
      const mail = await capturedMessage(request, "mail", customerBEmail, {
        match: /verification code/i,
      });
      const code = mail.body.match(/verification code:\s*(\d{6})/i)?.[1] ?? "";
      const verify = await customer.context.request.post(
        `${FRONT_ORIGIN}/api/public/customer-visit-links/${state.tokens.customerB}/portal/verify`,
        { data: { code }, headers: await xsrfHeaders(customer.context) },
      );
      state.notes.push(`customer B portal verify: ${verify.status()}`);
      if (verify.ok())
        state.sessions.set("customerPortalB", { name: "customerPortalB", ...customer });
    }

    // Approver account session of office B's approver (claim through the B link).
    const approver = await openPublicPage(browser);
    await approver.page.goto(`/approver/${state.tokens.approverB}`);
    const send = await approver.context.request.post(
      `${FRONT_ORIGIN}/api/public/approver-auth/otp`,
      {
        data: { purpose: "CLAIM", phone: approverBPhone, linkToken: state.tokens.approverB },
        headers: await xsrfHeaders(approver.context),
      },
    );
    state.notes.push(`approver B otp: ${send.status()} ${(await send.text()).slice(0, 120)}`);
    if (send.ok()) {
      // The BE stores the normalized 010-0000-0000 form, which is what the local SMS capture keys on.
      const dashed = `${approverBPhone.slice(0, 3)}-${approverBPhone.slice(3, 7)}-${approverBPhone.slice(7)}`;
      const sms = await capturedMessage(request, "sms", dashed);
      const code = sms.body.match(/\b\d{6}\b/)?.[0] ?? "";
      let verify = await approver.context.request.post(
        `${FRONT_ORIGIN}/api/public/approver-auth/verify`,
        {
          data: {
            purpose: "CLAIM",
            phone: approverBPhone,
            code,
            linkToken: state.tokens.approverB,
          },
          headers: await xsrfHeaders(approver.context),
        },
      );
      if (!verify.ok()) {
        const body = (await verify.json().catch(() => ({}))) as {
          currentNoticeVersion?: string;
          noticeVersion?: string;
        };
        const version = body.currentNoticeVersion ?? body.noticeVersion ?? "1.0";
        verify = await approver.context.request.post(
          `${FRONT_ORIGIN}/api/public/approver-auth/verify`,
          {
            data: {
              purpose: "CLAIM",
              phone: approverBPhone,
              code,
              linkToken: state.tokens.approverB,
              acknowledgedNoticeVersion: version,
            },
            headers: await xsrfHeaders(approver.context),
          },
        );
      }
      state.notes.push(
        `approver B verify: ${verify.status()} ${(await verify.text()).slice(0, 160)}`,
      );
      if (verify.ok()) state.sessions.set("approverB", { name: "approverB", ...approver });
    }
  } catch (error) {
    state.notes.push(`portal/approver session setup failed: ${String(error).slice(0, 300)}`);
  }

  // Operator with only the SUPPORT role.
  const admin = await adminSession(browser);
  await operatorStepUp(admin);
  const supportEmail = `tenancy-support-${Date.now().toString(36)}@example.com`;
  await admin.page.goto("/ops/operators/invitations");
  await admin.page.getByLabel("이름", { exact: true }).fill("격리고객지원");
  await admin.page.getByLabel("이메일", { exact: true }).fill(supportEmail);
  await admin.page.getByLabel("고객지원", { exact: true }).check({ force: true });
  await admin.page.getByRole("button", { name: "초대 보내기" }).click();
  const mail = await capturedMessage(request, "mail", supportEmail, {
    match: /ops\/invitations\/accept/,
  });
  const link = mail.body.match(/https?:\/\/\S+\/ops\/invitations\/accept\?token=\S+/)?.[0] ?? "";
  state.supportOperatorName = `support-only-${Date.now()}`;
  const support = await enrollOperator(
    browser,
    state.supportOperatorName,
    new URL(link).pathname + new URL(link).search,
  );
  state.sessions.set("operatorSupport", {
    name: "operatorSupport",
    context: support.context,
    page: support.page,
  });
  await admin.context.close();
  writeOut({
    officeA: state.officeA,
    officeB: state.officeB,
    seededA: state.seededA,
    seededB: state.seededB,
    ownA: state.ownA,
    ownB: state.ownB,
  });
});

test("비로그인 요청은 공개 API를 뺀 모든 엔드포인트에서 거절된다", async ({ playwright }) => {
  test.setTimeout(slow(600_000));
  const anon = await playwright.request.newContext({ baseURL: FRONT_ORIGIN });
  const warm = await anon.get(`${FRONT_ORIGIN}/api/public/pricing`);
  const xsrf =
    (await anon.storageState()).cookies.find((c) => c.name === "XSRF-TOKEN")?.value ?? "";
  const anonContext = {
    fetch: (url: string, options: Parameters<APIRequestContext["fetch"]>[1]) =>
      anon.fetch(url, {
        ...options,
        headers: { ...(options?.headers ?? {}), "X-XSRF-TOKEN": xsrf },
      }),
  } as unknown as APIRequestContext;
  expect(warm.status()).toBe(200);
  for (const endpoint of ENDPOINTS) {
    const access = baseAccess(endpoint);
    if (access === "PUBLIC") continue;
    const expected = ANON_EMPTY_STATE.has(`${endpoint.method} ${endpoint.path}`)
      ? "NO_FOREIGN_DATA"
      : "DENY";
    await probe(
      "C1 비로그인",
      "anonymous",
      anonContext,
      endpoint,
      concretePath(endpoint, state.officeA, state.officeB),
      { expected },
    );
  }
  await anon.dispose();
  writeOut();
});

test("다른 사무소 대표·중개사는 A 사무소 리소스 ID로 읽기·쓰기를 할 수 없고 A 데이터가 바뀌지 않는다", async () => {
  test.setTimeout(slow(900_000));
  const before = officeDigest(state.officeA);
  lastDigest = before;
  for (const principal of ["ownerB", "agentB"]) {
    const session = state.sessions.get(principal);
    if (!session) throw new Error(`${principal} missing`);
    await csrfControl(principal, session.context);
    for (const endpoint of ENDPOINTS) {
      const access = baseAccess(endpoint);
      if (!MEMBER_ACCESS.has(access)) continue;
      const vars = [...endpoint.path.matchAll(/\{(\w+)[^}]*\}/g)].map((m) => m[1] ?? "");
      const resourceVars = vars.filter((v) => !NON_RESOURCE_VARS.has(v));
      if (resourceVars.length > 0) {
        if (principal === "agentB" && endpoint.method !== "GET") continue;
        if (STEP_UP_WRITES.has(`${endpoint.method} ${endpoint.path}`)) {
          // These handlers ask for a fresh re-authentication before the office lookup.
          const stepUp = await pageApi(session.page, "POST", "/api/auth/step-up/password", {
            password: PASSWORD,
          });
          expect(stepUp.status, JSON.stringify(stepUp.body)).toBe(200);
        }
        await probe(
          "C2 타 사무소 리소스",
          principal,
          session.context,
          endpoint,
          concretePath(endpoint, state.officeA, state.officeB),
          { watchForeignRows: true, live: "session" },
        );
      } else if (endpoint.method === "GET") {
        await probe(
          "C3 목록·검색 타 사무소 노출",
          principal,
          session.context,
          endpoint,
          concretePath(endpoint, state.officeA, state.officeB),
          { expected: "NO_FOREIGN_DATA" },
        );
      }
    }
  }
  const after = officeDigest(state.officeA);
  const changed = Object.keys({ ...before, ...after }).filter((key) => before[key] !== after[key]);
  writeOut({ officeADigestChanged: changed });
  expect(changed, "office A rows changed while office B probed").toEqual([]);
});

test("중개보조원·소속 중개사는 선언된 역할 밖의 엔드포인트에서 거절된다", async () => {
  test.setTimeout(slow(600_000));
  const plan: [string, Set<string>][] = [
    ["deputyA", new Set(["OWNER", "AGENT_OR_OWNER"])],
    ["agentA", new Set(["OWNER"])],
  ];
  for (const [principal, accesses] of plan) {
    const session = state.sessions.get(principal);
    if (!session) throw new Error(`${principal} missing`);
    await csrfControl(principal, session.context);
    for (const endpoint of ENDPOINTS) {
      if (!accesses.has(baseAccess(endpoint))) continue;
      await probe(
        "C4 역할 밖 동작",
        principal,
        session.context,
        endpoint,
        concretePath(endpoint, state.officeA, state.officeB),
        { own: state.ownA, live: "role" },
      );
    }
  }
  writeOut();
});

test("운영자와 사무소 회원은 서로의 API를 쓸 수 없고 역할 없는 운영자 기능은 거절된다", async ({
  browser,
}) => {
  test.setTimeout(slow(600_000));
  let support = state.sessions.get("operatorSupport");
  const ownerB = state.sessions.get("ownerB");
  if (!support || !ownerB) throw new Error("sessions missing");
  await csrfControl("ownerB", ownerB.context);
  // Operator sessions expire sooner than member sessions; the role check needs a live one.
  const operatorAlive = async (context: BrowserContext) =>
    (await call(context, "GET", "/api/ops/me", { headers: {}, kind: "none" })).status;
  const operatorBefore = await operatorAlive(support.context);
  if (operatorBefore !== 200) {
    await support.context.close();
    const relogin = await storedOperatorLogin(browser, state.supportOperatorName ?? "");
    support = { name: "operatorSupport", context: relogin.context, page: relogin.page };
    state.sessions.set("operatorSupport", support);
  }
  const operatorChecks: number[] = [operatorBefore, await operatorAlive(support.context)];
  for (const endpoint of ENDPOINTS) {
    const access = baseAccess(endpoint);
    const url = concretePath(endpoint, state.officeA, state.officeB);
    if (access === "OPERATOR") {
      await probe("C5 회원의 운영자 API", "ownerB", ownerB.context, endpoint, url);
      const roles = endpoint.operatorRoles
        .replace(/\s*\(class\)/, "")
        .split(",")
        .filter(Boolean);
      if (roles.length > 0 && !roles.includes("SUPPORT")) {
        await probe("C6 운영자 역할 밖", "operatorSupport", support.context, endpoint, url, {
          live: "role",
        });
      }
    } else if (MEMBER_ACCESS.has(access) && endpoint.method === "GET") {
      await probe("C7 운영자의 사무소 API", "operatorSupport", support.context, endpoint, url);
    }
  }
  operatorChecks.push(await operatorAlive(support.context));
  writeOut({ supportOperatorMe: operatorChecks });
  expect(operatorChecks.slice(1), "support operator session live during C6").toEqual([200, 200]);
});

test("공개 링크·승인자·고객 포털 세션은 자기 범위 밖 리소스에 닿지 못한다", async ({
  playwright,
}) => {
  test.setTimeout(slow(600_000));
  const approver = state.sessions.get("approverB");
  const customer = state.sessions.get("customerPortalB");
  const before = officeDigest(state.officeA);
  lastDigest = before;
  for (const endpoint of ENDPOINTS) {
    const access = baseAccess(endpoint);
    if (access === "APPROVER_SESSION" && approver && /\{approvalId\}/.test(endpoint.path)) {
      await probe(
        "C8 승인자 세션 범위",
        "approverB",
        approver.context,
        endpoint,
        concretePath(endpoint, state.officeA, state.officeB),
        { watchForeignRows: true, live: "session" },
      );
    }
    if (access === "GUEST_LINK") {
      if (
        endpoint.path.includes("approver-property-links/{token}") &&
        /\{(requestId|scheduleItemId|preferredBrokerId)\}/.test(endpoint.path)
      ) {
        const url = concretePath(endpoint, state.officeA, state.officeB, {
          token: state.tokens.approverB ?? "",
        });
        const anon = await playwright.request.newContext({ baseURL: FRONT_ORIGIN });
        await probe("C9 B 승인자 링크로 A 리소스", "approverLinkB", anon, endpoint, url, {
          watchForeignRows: true,
        });
        await anon.dispose();
      }
      if (customer && endpoint.path.includes("/portal/requests/{coordinationId}")) {
        await probe(
          "C10 B 고객 포털로 A 조율",
          "customerPortalB",
          customer.context,
          endpoint,
          concretePath(endpoint, state.officeA, state.officeB),
          { watchForeignRows: true, live: "session" },
        );
      }
      if (endpoint.path.includes("{token}")) {
        const anon = await playwright.request.newContext({ baseURL: FRONT_ORIGIN });
        for (const guess of [
          `${state.tokens.customerA?.slice(0, -2) ?? ""}AA`,
          `${state.tokens.approverA?.slice(0, -2) ?? ""}AA`,
          "../../api/offices/current",
        ]) {
          const url = concretePath(endpoint, state.officeA, state.officeB, { token: guess });
          const expected = ANON_EMPTY_STATE.has(`${endpoint.method} ${endpoint.path}`)
            ? "NO_FOREIGN_DATA"
            : "DENY";
          await probe("C11 링크 토큰 추측·변조", "anonymous", anon, endpoint, url, {
            expected,
            watchForeignRows: true,
          });
        }
        await anon.dispose();
      }
    }
  }
  const after = officeDigest(state.officeA);
  const changed = Object.keys({ ...before, ...after }).filter((key) => before[key] !== after[key]);
  writeOut({ officeADigestChangedByLinks: changed });
  expect(changed).toEqual([]);
});

test("회수된 구성원의 기존 세션은 즉시 사무소 API를 쓰지 못한다", async () => {
  test.setTimeout(slow(600_000));
  const owner = state.sessions.get("ownerA");
  const revoked = state.sessions.get("agentA2");
  if (!owner || !revoked) throw new Error("sessions missing");
  const before = await pageApi(revoked.page, "GET", "/api/properties");
  expect(before.status).toBe(200);
  const members = await pageApi<{
    items?: {
      membershipId: number;
      displayName?: string;
      name?: string;
      role: string;
      userEmail?: string;
    }[];
  }>(owner.page, "GET", "/api/offices/current/memberships");
  const membershipId = Number(
    sqlValue(
      `select m.id from office_membership m join app_user u on u.id = m.user_id where m.office_id = ${state.officeA} and u.name like '격리agentA2%' order by m.id desc limit 1`,
    ) ?? members.body.items?.at(-1)?.membershipId,
  );
  expect(
    (await pageApi(owner.page, "POST", "/api/auth/step-up/password", { password: PASSWORD }))
      .status,
  ).toBe(200);
  const revoke = await pageApi(owner.page, "DELETE", `/api/memberships/${membershipId}`, {
    reason: "격리 시험 권한 회수",
  });
  expect(revoke.status, JSON.stringify(revoke.body)).toBe(204);
  for (const endpoint of ENDPOINTS) {
    const access = baseAccess(endpoint);
    if (!["STAFF", "AGENT_OR_OWNER", "OWNER"].includes(access) || endpoint.method !== "GET")
      continue;
    await probe(
      "C12 회수 뒤 기존 세션",
      "agentA2(revoked)",
      revoked.context,
      endpoint,
      concretePath(endpoint, state.officeA, state.officeB),
    );
  }
  const status = sqlValue(`select status from office_membership where id = ${membershipId}`);
  writeOut({ revokedMembership: { membershipId, status } });
});

test("Redis 세션은 사용자별로 분리되고 로그아웃·회수 뒤 남지 않는다", async () => {
  const keys = redis("--scan", "--count", "1000").split(/\r?\n/).filter(Boolean);
  const prefixes: Record<string, number> = {};
  for (const key of keys) {
    const prefix = key.replace(/[0-9a-f]{8}-[0-9a-f-]{27,}|\d+/gi, "#");
    prefixes[prefix] = (prefixes[prefix] ?? 0) + 1;
  }
  const ownerA = state.sessions.get("ownerA");
  const ownerB = state.sessions.get("ownerB");
  if (!ownerA || !ownerB) throw new Error("sessions missing");
  const cookieOf = async (context: BrowserContext) =>
    (await context.cookies(FRONT_ORIGIN))
      .filter((c) => /SESSION/i.test(c.name))
      .map((c) => `${c.name}=${c.value.slice(0, 6)}…`);
  const sessionCookies = {
    ownerA: await cookieOf(ownerA.context),
    ownerB: await cookieOf(ownerB.context),
  };
  expect(sessionCookies.ownerA.join()).not.toBe(sessionCookies.ownerB.join());
  const ctxA = await pageApi<{ officeId?: number; office?: { officeId?: number } }>(
    ownerA.page,
    "GET",
    "/api/auth/context",
  );
  const ctxB = await pageApi<{ officeId?: number; office?: { officeId?: number } }>(
    ownerB.page,
    "GET",
    "/api/auth/context",
  );
  const sessionKeysBefore = keys.filter(
    (k) => k.includes("sessions:") && !k.includes("expires"),
  ).length;
  await ownerB.page.goto("/account");
  await ownerB.page.getByRole("button", { name: "로그아웃" }).click();
  await expect(ownerB.page).toHaveURL(/\/login/);
  const afterLogout = await pageApi(ownerB.page, "GET", "/api/auth/context");
  const keysAfter = redis("--scan", "--count", "1000")
    .split(/\r?\n/)
    .filter((k) => k.includes("sessions:") && !k.includes("expires")).length;
  writeOut({
    redis: {
      keyCount: keys.length,
      prefixes,
      sessionCookies,
      contextA: ctxA.status,
      contextB: ctxB.status,
      contextBodiesDiffer: JSON.stringify(ctxA.body) !== JSON.stringify(ctxB.body),
      sessionKeysBefore,
      sessionKeysAfterLogout: keysAfter,
      afterLogoutStatus: afterLogout.status,
    },
  });
  expect(afterLogout.status).toBe(401);
});

test("판정 표의 모든 행이 통과로 판정된다(미판정·오류·예상 밖 허용 0)", async () => {
  writeOut();
  const failures = rows.filter((row) => row.pass !== true);
  console.log(
    JSON.stringify(
      failures.map(
        (row) =>
          `${row.case} ${row.principal} ${row.method} ${row.url} -> ${row.status} ${row.verdict} ${row.note.slice(0, 160)}`,
      ),
      null,
      1,
    ),
  );
  const exceptions = rows.filter((row) => row.exception);
  console.log(
    `rows=${rows.length} pass=${rows.length - failures.length - exceptions.length} exceptions=${exceptions.length} failures=${failures.length}`,
  );
  expect(failures.length).toBe(0);
});
