import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { createOffice, loginAs, type WorldOffice } from "./support/journey-world";
import { pageApi } from "./support/flows";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";
import {
  buildCsv,
  buildXlsx,
  dataRowCount,
  XLSX_MIME,
  type Cell,
  type Sheet,
} from "./support/sheets-export";

/**
 * 구글 스프레드시트에서 '파일 > 다운로드'로 만든 파일(XLSX 다중 시트, 시트별 CSV)을 흉내 낸 합성 파일로
 * 자료 이전 전 과정(업로드→시트 선택→열 연결→미리보기→실행→결과→목록 조회→재업로드)을 격리 실BE에서 실제 화면으로 시험한다.
 * 합성 자료만 쓴다(실제 구글 계정·삼성 자료 없음). 지원하지 않는 형태는 PASS로 꾸미지 않고 '미지원/관찰'로 기록한다.
 * 기록은 SAIRO-EVIDENCE 줄(CI 요약에 올라감)과 E2E_EVIDENCE_DIR 파일(합성 예시 파일·결과 JSON·화면)에 남긴다.
 */
test.skip(process.env.E2E_IMPORT_SCENARIOS !== "1", "E2E_IMPORT_SCENARIOS=1 이 필요하다");
test.describe.configure({ mode: "serial", timeout: 5_400_000 });
test.use({
  actionTimeout: 60_000,
  navigationTimeout: 90_000,
  viewport: { width: 1280, height: 900 },
});

const RUN = Date.now().toString(36).slice(-4);
const TAG = `시험${RUN}`;

type Target = "CUSTOMER" | "PROPERTY";
type Verdict = "OBSERVED" | "MISMATCH" | "ERROR";
type Json = Record<string, unknown>;
const results: Json[] = [];
const uiTables: Json[] = [];

function evidenceDir(): string {
  const dir = process.env.E2E_EVIDENCE_DIR;
  if (!dir) throw new Error("E2E_EVIDENCE_DIR is required");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function say(line: string) {
  console.log(`SAIRO-EVIDENCE import ${line}`);
}

function record(id: string, verdict: Verdict, data: Json) {
  const row = { id, verdict, ...data };
  results.push(row);
  say(`${id} ${verdict} ${JSON.stringify(data)}`);
}

function saveFile(name: string, data: Buffer) {
  const dir = join(evidenceDir(), "files");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), data);
}

async function shoot(page: Page, name: string) {
  const dir = join(evidenceDir(), "screens");
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true }).catch(() => undefined);
}

/** 다음 쪽 안내(route announcer)가 아닌 화면 본문의 안내만 잡는다. */
const mainAlert = (page: Page) => page.locator("main").getByRole("alert").first();

function responseFor(page: Page, method: string, path: string): Promise<Response> {
  const pending = page.waitForResponse(
    (r) => r.request().method() === method && new URL(r.url()).pathname === path,
    { timeout: 180_000 },
  );
  // 응답을 기다리기 전에 클릭이 먼저 실패하면 이 약속이 나중에 혼자 거절돼 시험 전체를 끝낸다(첫 실행에서 실제로 일어남).
  // 거절을 흡수하는 가지를 하나 달아 두고, 호출한 쪽이 기다릴 때는 원래 약속의 거절이 그대로 전달된다.
  pending.catch(() => undefined);
  return pending;
}

/** 시트를 바꾼 뒤 매핑 목록이 새로 그려질 때까지 기다리고, 충돌 안내가 뜨면 화면의 '최신 매핑 불러오기'를 눌러 복구한다. */
let sheetConflictSeen = 0;
async function readyMapping(page: Page): Promise<void> {
  const select = page.locator("select[aria-label$='열에 연결할 사이로 항목']").first();
  const refresh = page.getByRole("button", { name: "최신 매핑 불러오기" });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await Promise.race([
      select.waitFor({ timeout: 60_000 }),
      refresh.waitFor({ timeout: 60_000 }),
    ]).catch(() => undefined);
    await page.waitForTimeout(1_500);
    if (await refresh.isVisible().catch(() => false)) {
      sheetConflictSeen += 1;
      await refresh.click();
      await page.waitForLoadState("networkidle").catch(() => undefined);
      continue;
    }
    break;
  }
  await page
    .getByText(/행을 이전 대상으로 읽었습니다/)
    .waitFor({ timeout: 60_000 })
    .catch(() => undefined);
}

/** 화면의 버튼·탭·링크 이름과 위에서부터의 위치(px)를 표로 남긴다(매뉴얼 대조용). */
async function dumpControls(page: Page, stage: string) {
  const controls = await page.evaluate(() => {
    const out: { kind: string; name: string; top: number; left: number }[] = [];
    const nodes = document.querySelectorAll<HTMLElement>(
      "main button, main [role=tab], main a[href], main select, main input:not([type=hidden]), main [role=radio], header button, nav a, nav button",
    );
    for (const el of nodes) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const label =
        el.getAttribute("aria-label") ||
        (el as HTMLInputElement).labels?.[0]?.textContent ||
        el.textContent ||
        el.getAttribute("placeholder") ||
        "";
      const name = label.replace(/\s+/g, " ").trim().slice(0, 40);
      if (!name) continue;
      out.push({
        kind: el.getAttribute("role") || el.tagName.toLowerCase(),
        name,
        top: Math.round(rect.top + window.scrollY),
        left: Math.round(rect.left),
      });
    }
    return out;
  });
  uiTables.push({ stage, url: new URL(page.url()).pathname.replace(/\d+/g, "N"), controls });
}

async function readSummary(page: Page): Promise<Record<string, number>> {
  const labels = ["행 수", "오류 행", "경고", "새로 만들 행", "중복 제외", "연결 후보"];
  const out: Record<string, number> = {};
  for (const label of labels) {
    const dd = page
      .locator("dt")
      .filter({ hasText: new RegExp(`^${label}$`) })
      .first()
      .locator("xpath=following-sibling::dd[1]");
    const text = await dd.textContent({ timeout: 20_000 }).catch(() => null);
    if (text !== null) out[label] = Number(text.replace(/[^\d]/g, ""));
  }
  return out;
}

async function readMappings(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const out: Record<string, string> = {};
    for (const el of document.querySelectorAll<HTMLSelectElement>(
      "select[aria-label$='열에 연결할 사이로 항목']",
    )) {
      const label = (el.getAttribute("aria-label") ?? "").replace(" 열에 연결할 사이로 항목", "");
      out[label] = el.selectedOptions[0]?.textContent?.trim() ?? "";
    }
    return out;
  });
}

type UploadOutcome =
  | { ok: true; batchId: number; sheets: string[]; selected: string; rowCount: number | null }
  | { ok: false; reason: string };

/** 화면에서 대상 종류를 고르고 파일을 올린다. 화면이 막으면(형식·크기·한도) 안내 문구를 돌려준다. */
async function upload(
  page: Page,
  target: Target,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<UploadOutcome> {
  await page.goto("/import");
  await page.getByLabel("이전할 자료").selectOption(target);
  await page.locator("#import-file").setInputFiles(file);
  const sent = page
    .waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/import-batches",
      { timeout: 120_000 },
    )
    .catch(() => null);
  await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
  const alert = mainAlert(page);
  const blocked = alert
    .waitFor({ timeout: 120_000 })
    .then(async () => ({ alert: ((await alert.textContent()) ?? "").trim() }))
    .catch(() => null);
  const first = await Promise.race([
    sent.then((response) => ({ response })),
    blocked.then((b) => ({ blocked: b })),
  ]);
  if ("blocked" in first && first.blocked) return { ok: false, reason: first.blocked.alert };
  const response = "response" in first ? first.response : await sent;
  if (!response) {
    const shown = (
      (await page
        .locator("main")
        .innerText()
        .catch(() => "")) ?? ""
    ).replace(/\s+/g, " ");
    return { ok: false, reason: `응답 없음; 화면: ${shown.slice(0, 260)}` };
  }
  if (response.status() >= 300) {
    const body = await response.text().catch(() => "");
    const shown = ((await alert.textContent().catch(() => "")) ?? "").trim();
    return { ok: false, reason: `HTTP ${response.status()} ${shown || body.slice(0, 160)}` };
  }
  type UploadBody = {
    batchId: number;
    sheets?: { name: string; rowCount: number }[];
    selectedSheetName?: string;
    rowCount?: number | null;
  };
  // 20MB 가까운 업로드는 브라우저 검사기 캐시에서 응답 본문이 밀려날 수 있다. 상태 코드는 이미 확인했으므로
  // 본문을 못 읽으면 화면이 이동한 주소의 배치 번호로 대신한다(시험 도구의 한계이며 서버 응답 판정은 그대로다).
  const body: UploadBody = await response.json().catch(async (): Promise<UploadBody> => {
    await page.waitForURL(/\/import\/\d+$/, { timeout: 60_000 });
    return { batchId: Number(page.url().split("/").at(-1)) };
  });
  await expect(page).toHaveURL(new RegExp(`/import/${body.batchId}$`), { timeout: 60_000 });
  return {
    ok: true,
    batchId: body.batchId,
    sheets: (body.sheets ?? []).map((sheet) => `${sheet.name}(${sheet.rowCount}행)`),
    selected: body.selectedSheetName ?? "",
    rowCount: body.rowCount ?? null,
  };
}

async function selectSheet(page: Page, sheetName: string) {
  const picker = page.getByLabel("이전할 시트");
  await expect(picker).toBeVisible({ timeout: 30_000 });
  const options = await picker.locator("option").allTextContents();
  const match = options.find((text) => text.startsWith(`${sheetName} (`));
  if (!match) throw new Error(`시트 선택지에 ${sheetName}이(가) 없습니다: ${options.join("|")}`);
  const done = responseFor(
    page,
    "PUT",
    `/api/import-batches/${page.url().split("/").at(-1)}/sheet`,
  );
  await picker.selectOption({ label: match });
  const response = await done;
  expect(response.status()).toBeLessThan(300);
  await page.waitForLoadState("networkidle").catch(() => undefined);
  await readyMapping(page);
}

async function confirmPreview(page: Page, source: string) {
  await readyMapping(page);
  await page.getByLabel("원본 시스템 이름").fill(source);
  const saved = responseFor(
    page,
    "PUT",
    `/api/import-batches/${page.url().split("/").at(-1)}/mapping`,
  );
  await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click({ timeout: 30_000 });
  const response = await saved;
  if (response.status() >= 300) {
    const alert = (
      (await mainAlert(page)
        .textContent()
        .catch(() => "")) ?? ""
    ).trim();
    throw new Error(`매핑 확정 HTTP ${response.status()} ${alert}`);
  }
  await expect(page.getByText("매핑을 저장했습니다. 미리보기를 확인해 주세요.")).toBeVisible();
  await expect(page.getByRole("table", { name: "미리보기 행" })).toBeVisible({ timeout: 60_000 });
  return readSummary(page);
}

type Counts = {
  total: number;
  succeeded: number;
  failed: number;
  skippedDuplicate: number;
  unprocessed: number;
};

async function runExecute(page: Page, batchId: number, expectedTotal?: number) {
  const execute = page.getByRole("button", { name: "이전 실행" });
  const enabled = await execute.isEnabled().catch(() => false);
  if (!enabled) return { executed: false as const, reason: "이전 실행 버튼이 비활성" };
  await execute.click();
  const executed = responseFor(page, "POST", `/api/import-batches/${batchId}/execute`);
  await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
  const response = await executed;
  if (response.status() >= 300) {
    const alert = (
      (await mainAlert(page)
        .textContent()
        .catch(() => "")) ?? ""
    ).trim();
    return { executed: false as const, reason: `HTTP ${response.status()} ${alert}` };
  }
  await expect(page.getByText(/전체 \d+건 중 성공 \d+건, 실패 \d+건, 제외 \d+건/)).toBeVisible({
    timeout: 600_000,
  });
  const detail = await pageApi<{ status: string; counts?: Counts }>(
    page,
    "GET",
    `/api/import-batches/${batchId}`,
  );
  const counts = detail.body.counts;
  const sum = counts
    ? counts.succeeded + counts.failed + counts.skippedDuplicate + counts.unprocessed
    : -1;
  return {
    executed: true as const,
    status: detail.body.status,
    counts,
    sumMatches: counts ? sum === counts.total : false,
    totalMatchesFile: expectedTotal === undefined || counts?.total === expectedTotal,
  };
}

async function findCustomers(page: Page, keyword: string) {
  const found = await pageApi<{ items: { name: string; customerId: number }[] }>(
    page,
    "POST",
    "/api/customers/slice",
    { criteria: { keyword }, page: 0, size: 100 },
  );
  return found.body.items ?? [];
}

async function findProperties(page: Page, keyword: string) {
  const found = await pageApi<{ items: Json[] }>(page, "POST", "/api/properties/slice", {
    criteria: { keyword },
    page: 0,
    size: 100,
  });
  return found.body.items ?? [];
}

function pick(object: Json, pattern: RegExp): Json {
  return Object.fromEntries(Object.entries(object).filter(([key]) => pattern.test(key)));
}

// ---------------------------------------------------------------- 합성 자료(구글 시트 내보내기 모양)

const longMemo = (n: number) =>
  Array.from({ length: n }, (_, i) => `메모${i % 10}`).join("") +
  ' "따옴표" ,쉼표 ㈜특수문자 ①②③ 😀';

/** 시트 구성 ①: 한 문서에 고객·매물·계약 3개 시트(실제 삼성 파일 모양을 흉내 낸 합성). */
function samsungLikeWorkbook(): {
  sheets: Sheet[];
  customers: Sheet;
  properties: Sheet;
  contracts: Sheet;
} {
  const customers: Sheet = {
    name: "고객",
    rows: [
      ["성명", "연락처", "메모"],
      [`${TAG}고객01`, { text: "010-0000-1001" }, "전세 문의"],
      [`${TAG}고객02`, { text: "010-0000-1002" }, "월세 문의"],
      [`${TAG}고객03`, { text: "010-0000-1003" }, "매매 상담"],
      [`${TAG}고객04`, { text: "010-0000-1004" }, null],
      [`${TAG}고객05`, { text: "010-0000-1005" }, "급매 찾는 중"],
      [`${TAG}고객06`, { text: "010-0000-1006" }, null],
      [`${TAG}고객07`, { text: "010-0000-1007" }, "투자 문의"],
      [`${TAG}고객08`, { text: "010-0000-1008" }, "재방문 예정"],
    ],
  };
  const properties: Sheet = {
    name: "매물",
    rows: [
      ["매물명", "주소", "상세주소", "전용면적(㎡)", "입주 가능일", "관리비(원)"],
      [
        `${TAG}빌라01`,
        "서울특별시 종로구 세종대로 175",
        "101호",
        59.9,
        { date: "2026-03-05" },
        50000,
      ],
      [
        `${TAG}빌라02`,
        "서울특별시 종로구 세종대로 175",
        "102호",
        59.9,
        { date: "2026-04-01" },
        50000,
      ],
      [`${TAG}빌라03`, "서울특별시 중구 세종대로 110", "201호", 84.5, "2026.3.5", 70000],
      [`${TAG}빌라04`, "서울특별시 중구 세종대로 110", "202호", 84.5, "20260305", 70000],
      [`${TAG}빌라05`, "서울특별시 용산구 한강대로 405", "301호", 72.1, null, 80000],
      [`${TAG}빌라06`, "서울특별시 용산구 한강대로 405", "302호", 72.1, null, 80000],
    ],
  };
  const contracts: Sheet = {
    name: "계약",
    rows: [
      ["매물명", "임차인", "보증금", "월세", "계약일", "만기일"],
      [`${TAG}빌라01`, `${TAG}고객01`, 30000, 80, { date: "2026-01-10" }, { date: "2028-01-09" }],
      [`${TAG}빌라02`, `${TAG}고객02`, 20000, 60, { date: "2026-02-10" }, { date: "2028-02-09" }],
      [`${TAG}빌라03`, `${TAG}고객03`, 25000, 0, { date: "2026-03-10" }, { date: "2028-03-09" }],
    ],
  };
  return { sheets: [customers, properties, contracts], customers, properties, contracts };
}

/** 시나리오 ⑥~⑭: 한국어 열 이름, 앞자리 0, 여러 연락처, 동명이인, 파일 안 중복, 빈 줄, 긴 메모, 수식 값을 모은 고객 시트 */
function kitchenCustomers(): Sheet {
  const dupRow: Cell[] = [`${TAG}중복고객`, { text: "010-0000-3001" }, "", "중복 줄"];
  return {
    name: "고객",
    rows: [
      ["성 명", "휴대폰", "보조 연락처", "메모"],
      [`${TAG}정상01`, { text: "010-0000-2001" }, "02-000-0001", "일반 메모"],
      [`${TAG}숫자폰02`, 1000002002, null, "숫자 서식 전화(앞자리 0 없음)"],
      [`${TAG}공백폰03`, { text: "010 0000 2003" }, null, "공백으로 구분된 전화"],
      [`${TAG}여럿04`, { text: "010-0000-2004 / 010-0000-2005" }, null, "연락처 두 개가 한 칸"],
      [`${TAG}동명이인`, { text: "010-0000-2101" }, null, "동명이인 첫째"],
      [`${TAG}동명이인`, { text: "010-0000-2102" }, null, "동명이인 둘째"],
      dupRow,
      dupRow,
      [null, null, null, null],
      [`${TAG}긴메모`, { text: "010-0000-2201" }, null, longMemo(150)],
      [
        `${TAG}수식메모`,
        { text: "010-0000-2202" },
        null,
        { formula: '=A12&"-수식결과"', value: `${TAG}수식메모-수식결과` },
      ],
      [
        `${TAG}한글ㅤ특수`,
        { text: "010-0000-2203" },
        null,
        '줄1\n줄2 "인용" ,쉼표 <태그> &앰퍼샌드',
      ],
    ],
  };
}

function kitchenProperties(): Sheet {
  return {
    name: "매물",
    rows: [
      [
        "매물번호",
        "매물명",
        "주소",
        "상세주소",
        "전용면적(평)",
        "입주 가능일",
        "관리비(원)",
        "보증금(만원)",
        "월세(만원)",
        "계약일",
        "만기일",
        "소유자",
        "소유자 연락처",
        "임차인",
        "임차인 연락처",
        "점유상태",
      ],
      [
        "KP-1",
        `${TAG}가상빌라A`,
        "서울특별시 종로구 세종대로 175",
        "101동 202호",
        25,
        { date: "2026-03-05" },
        50000,
        12000,
        80,
        { date: "2026-01-10" },
        { date: "2028-01-09" },
        "가상소유주1",
        { text: "010-0000-4001" },
        "가상임차인1",
        { text: "010-0000-4002" },
        "임차인",
      ],
      [
        "KP-2",
        `${TAG}가상빌라B`,
        "서울특별시 중구 세종대로 110 301동 1203호",
        null,
        30.5,
        "2026.3.5",
        { formula: "=50000+30000", value: 80000 },
        20000,
        0,
        { date: "2026-02-10" },
        { date: "2028-02-09" },
        "가상소유주2",
        { text: "010-0000-4003" },
        null,
        null,
        "공실",
      ],
      [
        "KP-3",
        `${TAG}같은매물`,
        "서울특별시 용산구 한강대로 405",
        "301호",
        20,
        "20260305",
        60000,
        15000,
        50,
        null,
        null,
        "가상소유주3",
        { text: "010-0000-4004" },
        "가상임차인3",
        { text: "010-0000-4005" },
        "임차인",
      ],
      [
        "KP-3",
        `${TAG}같은매물`,
        "서울특별시 용산구 한강대로 405",
        "301호",
        20,
        "20260305",
        60000,
        15000,
        50,
        null,
        null,
        "가상소유주4",
        { text: "010-0000-4006" },
        null,
        null,
        "임차인",
      ],
      [
        null,
        `${TAG}번호없음`,
        "서울특별시 마포구 월드컵북로 396",
        "1001호",
        18,
        "2026/03/05",
        40000,
        null,
        null,
        null,
        null,
        "가상소유주5",
        { text: "010-0000-4007" },
        null,
        null,
        "자가",
      ],
      [
        null,
        `${TAG}번호없음`,
        "서울특별시 마포구 월드컵북로 396",
        "1001호",
        18,
        "2026/03/05",
        40000,
        null,
        null,
        null,
        null,
        "가상소유주6",
        { text: "010-0000-4008" },
        null,
        null,
        "자가",
      ],
      [
        "KP-6",
        null,
        "서울특별시 송파구 올림픽로 300",
        "502호",
        22,
        "2026-05-01",
        30000,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        "공실",
      ],
      [
        "KP-7",
        `${TAG}금액표기`,
        "서울특별시 송파구 올림픽로 300",
        "503호",
        "1,200만원",
        "2026-06-01",
        "5만원",
        "1억 2천만",
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        "미상",
      ],
    ],
  };
}

/** 시나리오 ③: 한 시트에 고객과 매물이 섞여 있다 */
function mixedSheet(): Sheet {
  return {
    name: "전체",
    rows: [
      ["구분", "이름", "연락처", "매물명", "주소"],
      ["고객", `${TAG}혼재고객1`, { text: "010-0000-5001" }, null, null],
      ["고객", `${TAG}혼재고객2`, { text: "010-0000-5002" }, null, null],
      ["매물", null, null, `${TAG}혼재매물1`, "서울특별시 종로구 세종대로 175"],
      ["매물", null, null, `${TAG}혼재매물2`, "서울특별시 중구 세종대로 110"],
    ],
  };
}

/** 구글 시트 사용자가 흔히 만드는 '제목 줄 + 병합 셀' 시트 */
function titledSheet(): Sheet {
  return {
    name: "제목있음",
    merges: ["A1:C1"],
    rows: [
      ["가상 중개사무소 고객 명단", null, null],
      ["성명", "연락처", "메모"],
      [`${TAG}제목고객1`, { text: "010-0000-6001" }, "제목 줄 아래 자료"],
      [`${TAG}제목고객2`, { text: "010-0000-6002" }, null],
    ],
  };
}

// ---------------------------------------------------------------- 시나리오 실행

type Run = {
  id: string;
  target: Target;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  sheet?: string;
  execute: boolean;
  /** 업로드·열 연결 화면까지만 보고 미리보기는 하지 않는다(대용량 한도 경계용). */
  stopAfterUpload?: boolean;
  /** 필수 항목이 연결되지 않은 자료(계약 시트 등): 매핑 확정을 눌러 보고 막히는 방식만 기록한다. */
  probeConfirm?: boolean;
  expectedSourceRows: number;
  note?: string;
};

/** 한 파일을 올려 미리보기(와 실행)까지 가고 모든 단계의 건수·화면 이름을 기록한다. */
async function runImport(
  page: Page,
  run: Run,
): Promise<{ batchId: number; counts?: Counts } | null> {
  saveFile(run.fileName, run.buffer);
  const up = await upload(page, run.target, {
    name: run.fileName,
    mimeType: run.mimeType,
    buffer: run.buffer,
  });
  if (!up.ok) {
    record(run.id, "OBSERVED", {
      step: "업로드",
      accepted: false,
      reason: up.reason,
      file: run.fileName,
      note: run.note,
    });
    await shoot(page, `${run.id}-upload-blocked`);
    return null;
  }
  sheetConflictSeen = 0;
  await readyMapping(page);
  await dumpControls(page, `${run.id} 매핑 화면`);
  if (run.sheet && up.selected !== run.sheet) await selectSheet(page, run.sheet);
  const mapping = await readMappings(page);
  await shoot(page, `${run.id}-mapping`);
  if (run.probeConfirm) {
    await page.getByLabel("원본 시스템 이름").fill(`${TAG}-${run.id}`);
    const confirm = page.getByRole("button", { name: "매핑 확정하고 미리보기" });
    const enabled = await confirm.isEnabled();
    const pending = responseFor(
      page,
      "PUT",
      `/api/import-batches/${page.url().split("/").at(-1)}/mapping`,
    );
    pending.catch(() => undefined);
    await confirm.click({ timeout: 10_000 }).catch(() => undefined);
    const sent = await Promise.race([
      pending.then((response) => response.status()),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 8_000)),
    ]).catch(() => null);
    const shown = (
      (await mainAlert(page)
        .textContent({ timeout: 3_000 })
        .catch(() => "")) ?? ""
    )
      .replace(/\s+/g, " ")
      .trim();
    const hints = (
      await page
        .locator("main [role=alert], main .text-status-danger, main [aria-invalid=true]")
        .allTextContents()
        .catch(() => [] as string[])
    )
      .map((t) => t.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 6);
    await shoot(page, `${run.id}-confirm-probe`);
    record(run.id, "OBSERVED", {
      file: run.fileName,
      mapping,
      confirmButtonEnabled: enabled,
      mappingRequestStatus: sent,
      alert: shown,
      hints,
      note: run.note,
    });
    return { batchId: up.batchId };
  }
  if (run.stopAfterUpload) {
    record(run.id, "OBSERVED", {
      file: run.fileName,
      accepted: true,
      bytes: run.buffer.length,
      sheets: up.sheets,
      rowCountShown: up.rowCount,
      mappedColumns: Object.keys(mapping).length,
      note: run.note,
    });
    return { batchId: up.batchId };
  }
  const preview = await confirmPreview(page, `${TAG}-${run.id}`);
  await dumpControls(page, `${run.id} 미리보기 화면`);
  await shoot(page, `${run.id}-preview`);
  const base: Json = {
    file: run.fileName,
    sheets: up.sheets,
    openedSheet: run.sheet ?? up.selected,
    mapping,
    preview,
    expectedSourceRows: run.expectedSourceRows,
    previewRowsMatchSource: preview["행 수"] === run.expectedSourceRows,
    mappingConflictBannerSeen: sheetConflictSeen,
    note: run.note,
  };
  if (!run.execute) {
    record(run.id, "OBSERVED", { ...base, executed: false });
    return { batchId: up.batchId };
  }
  const outcome = await runExecute(page, up.batchId, preview["행 수"]);
  await dumpControls(page, `${run.id} 결과 화면`);
  await shoot(page, `${run.id}-result`);
  if (!outcome.executed) {
    record(run.id, "OBSERVED", { ...base, executed: false, reason: outcome.reason });
    return { batchId: up.batchId };
  }
  record(run.id, outcome.sumMatches ? "OBSERVED" : "MISMATCH", {
    ...base,
    executed: true,
    status: outcome.status,
    counts: outcome.counts,
    sumMatches: outcome.sumMatches,
  });
  return { batchId: up.batchId, counts: outcome.counts };
}

async function guarded(id: string, body: () => Promise<void>) {
  // 일부 시나리오만 다시 돌릴 때 쓰는 선택 변수(쉼표로 구분한 시나리오 ID 앞부분). 비어 있으면 모두 실행한다.
  const only = (process.env.E2E_IMPORT_ONLY ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (only.length > 0 && !only.some((part) => id.startsWith(part))) return;
  const startedAt = new Date().getTime();
  try {
    await body();
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
    record(id, "ERROR", { message: message.slice(0, 220) });
  } finally {
    // 시나리오별 소요 시간(초). 시험 제한 시간에 근접하는 구간을 찾기 위한 기록이다.
    console.log(
      `SAIRO-EVIDENCE import 소요 ${id} ${Math.round((new Date().getTime() - startedAt) / 1000)}초`,
    );
  }
}

async function newOffice(
  browser: Browser,
  request: Parameters<typeof createOffice>[1],
  label: string,
): Promise<WorldOffice> {
  const suffix = Date.now().toString(36).slice(-5);
  return (await createOffice(browser, request, label, `${label}공인중개사${suffix}`)).office;
}

test("구글 시트 내보내기 모양의 합성 파일로 자료 이전 전 과정을 확인한다", async ({
  browser,
  request,
}) => {
  const xl = samsungLikeWorkbook();
  const workbook = buildXlsx(xl.sheets);
  const finish = () => {
    writeFileSync(
      join(evidenceDir(), "import-scenarios-result.json"),
      JSON.stringify({ run: RUN, results, uiTables }, null, 2),
    );
    const bad = results.filter((r) => r.verdict !== "OBSERVED");
    say(`summary scenarios=${results.length} nonObserved=${bad.length}`);
    expect(bad, "ERROR 또는 합계 불일치").toEqual([]);
  };

  // ───────── 사무소 1: 구글 문서 한 개(시트 3개)와 시트별 CSV
  const o1 = await newOffice(browser, request, "이전A");
  const ctx1 = await loginAs(browser, o1.owner.email);
  try {
    await ensureSubprocessingConsent(ctx1.page, browser, request, `IMPSC-${RUN}`, (step, status) =>
      say(`consent ${step} HTTP ${status}`),
    );
    const page = ctx1.page;
    await page.goto("/import");
    await expect(page.getByLabel("이전할 자료").locator("option").first()).toBeAttached({
      timeout: 30_000,
    });
    const targets = await page.getByLabel("이전할 자료").locator("option").allTextContents();
    record("S00-targets", "OBSERVED", { options: targets });
    await dumpControls(page, "S00 데이터 이전 시작 화면");
    await shoot(page, "S00-start");

    // S01 ①④ 한 문서·다중 시트(XLSX): 고객 시트 → 실행, 같은 문서의 매물 시트 → 실행, 계약 시트는 지원 여부만 확인
    await guarded("S01a-xlsx-customers", async () => {
      await runImport(page, {
        id: "S01a-xlsx-customers",
        target: "CUSTOMER",
        fileName: "구글시트_다운로드_통합문서.xlsx",
        mimeType: XLSX_MIME,
        buffer: workbook,
        sheet: "고객",
        execute: true,
        expectedSourceRows: dataRowCount(xl.customers),
        note: "한 문서 3시트 중 고객 시트",
      });
      const names = await findCustomers(page, `${TAG}고객`);
      record("S01a-lookup", names.length === dataRowCount(xl.customers) ? "OBSERVED" : "MISMATCH", {
        searchedByKeyword: TAG,
        foundCustomers: names.length,
        expected: dataRowCount(xl.customers),
      });
    });
    await guarded("S01b-xlsx-properties", async () => {
      await runImport(page, {
        id: "S01b-xlsx-properties",
        target: "PROPERTY",
        fileName: "구글시트_다운로드_통합문서.xlsx",
        mimeType: XLSX_MIME,
        buffer: workbook,
        sheet: "매물",
        execute: true,
        expectedSourceRows: dataRowCount(xl.properties),
        note: "같은 문서의 매물 시트",
      });
      const found = await findProperties(page, `${TAG}빌라`);
      record(
        "S01b-lookup",
        found.length === dataRowCount(xl.properties) ? "OBSERVED" : "MISMATCH",
        {
          foundProperties: found.length,
          expected: dataRowCount(xl.properties),
          firstItemKeys: found[0] ? Object.keys(found[0]) : [],
        },
      );
    });
    await guarded("S01c-xlsx-contract-sheet", async () => {
      // 계약 시트: 대상 종류에 '계약'이 없으므로 고객으로 올려 무엇이 일어나는지만 본다(실행하지 않는다).
      await runImport(page, {
        id: "S01c-xlsx-contract-sheet",
        target: "CUSTOMER",
        fileName: "구글시트_다운로드_통합문서.xlsx",
        mimeType: XLSX_MIME,
        buffer: workbook,
        sheet: "계약",
        execute: false,
        probeConfirm: true,
        expectedSourceRows: dataRowCount(xl.contracts),
        note: "계약 시트는 이전 대상이 아니다(미지원). 고객으로 잘못 올렸을 때의 화면 반응",
      });
    });

    // S02 ② 고객·매물 별도 파일(CSV)
    await guarded("S02a-csv-customers", async () => {
      const sheet: Sheet = {
        name: "고객",
        rows: [
          ["고객명", "연락처", "이메일", "메모"],
          [`${TAG}별도고객01`, { text: "010-0000-7001" }, "sep01@example.com", "별도 파일 고객"],
          [`${TAG}별도고객02`, { text: "010-0000-7002" }, "sep02@example.com", null],
          [`${TAG}별도고객03`, { text: "010-0000-7003" }, null, null],
          [`${TAG}별도고객04`, { text: "010-0000-7004" }, null, "메모 있음"],
        ],
      };
      await runImport(page, {
        id: "S02a-csv-customers",
        target: "CUSTOMER",
        fileName: "고객.csv",
        mimeType: "text/csv",
        buffer: buildCsv(sheet),
        execute: true,
        expectedSourceRows: dataRowCount(sheet),
      });
    });
    await guarded("S02b-csv-properties", async () => {
      const sheet: Sheet = {
        name: "매물",
        rows: [
          ["매물명", "주소", "상세주소", "전용면적(㎡)", "관리비(원)", "점유상태"],
          [`${TAG}별도매물01`, "서울특별시 종로구 세종대로 175", "301호", 59.9, 50000, "공실"],
          [`${TAG}별도매물02`, "서울특별시 중구 세종대로 110", "302호", 84.5, 60000, "임차인"],
          [`${TAG}별도매물03`, "서울특별시 용산구 한강대로 405", "303호", 72.1, 70000, "자가"],
        ],
      };
      await runImport(page, {
        id: "S02b-csv-properties",
        target: "PROPERTY",
        fileName: "매물.csv",
        mimeType: "text/csv",
        buffer: buildCsv(sheet),
        execute: true,
        expectedSourceRows: dataRowCount(sheet),
      });
    });

    // S05 ⑤ 같은 문서를 시트별 CSV로 내려받아 올린다(고객.csv는 S01a와 같은 자료 → 중복 처리가 보여야 한다)
    await guarded("S05a-sheet-csv-customers", async () => {
      await runImport(page, {
        id: "S05a-sheet-csv-customers",
        target: "CUSTOMER",
        fileName: "통합문서 - 고객.csv",
        mimeType: "text/csv",
        buffer: buildCsv(xl.customers),
        execute: true,
        expectedSourceRows: dataRowCount(xl.customers),
        note: "S01a의 고객 시트와 같은 자료의 시트별 CSV(번호 열 없음, 이름·연락처 같음)",
      });
    });
    await guarded("S05b-sheet-csv-contracts", async () => {
      await runImport(page, {
        id: "S05b-sheet-csv-contracts",
        target: "CUSTOMER",
        fileName: "통합문서 - 계약.csv",
        mimeType: "text/csv",
        buffer: buildCsv(xl.contracts),
        execute: false,
        probeConfirm: true,
        expectedSourceRows: dataRowCount(xl.contracts),
        note: "계약 시트의 CSV는 이전 대상이 아니다(미지원)",
      });
    });
    // 전체 이전 이력과 구성원 목록 화면 이름 기록
    await page.goto("/import");
    await dumpControls(page, "S00 이전 이력 화면(이전 후)");
    await shoot(page, "S00-history");
    await page.goto("/customers");
    await dumpControls(page, "S00 고객 목록 화면");
    await shoot(page, "S00-customers-list");
  } finally {
    await ctx1.context.close();
  }

  // ───────── 사무소 2: 한국어·전화·날짜·수식·중복·오류·재업로드
  const o2 = await newOffice(browser, request, "이전B");
  const ctx2 = await loginAs(browser, o2.owner.email);
  try {
    await ensureSubprocessingConsent(ctx2.page, browser, request, `IMPSD-${RUN}`, (step, status) =>
      say(`consent ${step} HTTP ${status}`),
    );
    const page = ctx2.page;
    const kc = kitchenCustomers();
    const kcXlsx = buildXlsx([kc]);
    let kcBatch: number | undefined;

    await guarded("S04a-kitchen-customers", async () => {
      const done = await runImport(page, {
        id: "S04a-kitchen-customers",
        target: "CUSTOMER",
        fileName: "고객_혼합표기.xlsx",
        mimeType: XLSX_MIME,
        buffer: kcXlsx,
        execute: true,
        expectedSourceRows: dataRowCount(kc),
        note: "한국어 열 이름·숫자 서식 전화·공백 전화·연락처 두 개·동명이인·파일 안 중복·빈 줄·긴 메모·수식·특수문자",
      });
      kcBatch = done?.batchId;
      const rows = await findCustomers(page, TAG);
      const byName = new Map<string, number[]>();
      for (const item of rows)
        byName.set(item.name, [...(byName.get(item.name) ?? []), item.customerId]);
      const detail: Json = {};
      for (const name of [
        `${TAG}숫자폰02`,
        `${TAG}공백폰03`,
        `${TAG}여럿04`,
        `${TAG}긴메모`,
        `${TAG}수식메모`,
        `${TAG}한글ㅤ특수`,
      ]) {
        const id = byName.get(name)?.[0];
        if (!id) {
          detail[name] = "목록에 없음";
          continue;
        }
        const customer = await pageApi<Json>(page, "GET", `/api/customers/${id}`);
        const memo = typeof customer.body.memo === "string" ? customer.body.memo : "";
        detail[name] = {
          contacts: pick(customer.body, /phone|contact|tel|mobile/i),
          memoLength: memo.length,
          memoHead: memo.slice(0, 24),
        };
      }
      record("S04a-lookup", "OBSERVED", {
        foundTotal: rows.length,
        sameNamePersonCount: byName.get(`${TAG}동명이인`)?.length ?? 0,
        fileDuplicateCount: byName.get(`${TAG}중복고객`)?.length ?? 0,
        detail,
      });
      // 목록 화면에서 검색해 보이는지
      await page.goto("/customers");
      await page
        .getByPlaceholder(/이름|검색/)
        .first()
        .fill(`${TAG}정상01`)
        .catch(() => undefined);
      await dumpControls(page, "S04 고객 목록 검색 화면");
      await shoot(page, "S04a-customers-list");
      const firstId = byName.get(`${TAG}정상01`)?.[0];
      if (firstId) {
        await page.goto(`/customers/${firstId}`);
        await dumpControls(page, "S04 고객 상세 화면(이전된 고객)");
        await shoot(page, "S04a-customer-detail");
        await page.goto(`/customers/${firstId}/edit`);
        await dumpControls(page, "S04 고객 수정 화면");
        await shoot(page, "S04a-customer-edit");
      }
    });

    await guarded("S04b-kitchen-properties", async () => {
      const sheet = kitchenProperties();
      await runImport(page, {
        id: "S04b-kitchen-properties",
        target: "PROPERTY",
        fileName: "매물_혼합표기.xlsx",
        mimeType: XLSX_MIME,
        buffer: buildXlsx([sheet]),
        execute: true,
        expectedSourceRows: dataRowCount(sheet),
        note: "소유자·임차인·보증금·월세·계약일·만기일 열은 매물 이전 항목에 있는지(미지원이면 연결 안 함) 확인. 번호 중복·번호 없는 같은 주소·날짜 표기 5종·금액 표기",
      });
      const found = await findProperties(page, TAG);
      record("S04b-lookup", "OBSERVED", {
        foundProperties: found.length,
        sampleKeys: found[0] ? Object.keys(found[0]).slice(0, 24) : [],
        sameNumberProperties: found.filter((item) =>
          String(item.name ?? item.title ?? "").includes("같은매물"),
        ).length,
        sameAddressNoNumber: found.filter((item) =>
          String(item.name ?? item.title ?? "").includes("번호없음"),
        ).length,
      });
      await page.goto("/properties");
      await dumpControls(page, "S04 매물 목록 화면");
      await shoot(page, "S04b-properties-list");
    });

    // S16 ⑯ 같은 파일 다시 올리기: 고객 혼합 파일 그대로
    await guarded("S16-reupload-same-file", async () => {
      const second = await runImport(page, {
        id: "S16-reupload-same-file",
        target: "CUSTOMER",
        fileName: "고객_혼합표기.xlsx",
        mimeType: XLSX_MIME,
        buffer: kcXlsx,
        execute: true,
        expectedSourceRows: dataRowCount(kc),
        note: `S04a와 같은 바이트(batch ${kcBatch ?? "?"}) 재업로드`,
      });
      const rows = await findCustomers(page, TAG);
      record("S16-after", "OBSERVED", {
        customersAfterReupload: rows.length,
        batchCounts: second?.counts ?? null,
      });
    });

    // S03 ③ 한 시트에 고객+매물 혼재
    await guarded("S03a-mixed-as-customer", async () => {
      const sheet = mixedSheet();
      await runImport(page, {
        id: "S03a-mixed-as-customer",
        target: "CUSTOMER",
        fileName: "고객매물_한시트.xlsx",
        mimeType: XLSX_MIME,
        buffer: buildXlsx([sheet]),
        execute: true,
        expectedSourceRows: dataRowCount(sheet),
        note: "매물 줄은 고객명이 비어 있어 오류가 될 수 있다",
      });
    });
    await guarded("S03b-mixed-as-property", async () => {
      const sheet = mixedSheet();
      await runImport(page, {
        id: "S03b-mixed-as-property",
        target: "PROPERTY",
        fileName: "고객매물_한시트.xlsx",
        mimeType: XLSX_MIME,
        buffer: buildXlsx([sheet]),
        execute: false,
        expectedSourceRows: dataRowCount(sheet),
        note: "같은 시트를 매물로 올려 미리보기만 본다",
      });
    });

    // 제목 줄 + 병합 셀
    await guarded("S12-titled-merged", async () => {
      const sheet = titledSheet();
      await runImport(page, {
        id: "S12-titled-merged",
        target: "CUSTOMER",
        fileName: "제목줄_병합.xlsx",
        mimeType: XLSX_MIME,
        buffer: buildXlsx([sheet]),
        execute: false,
        expectedSourceRows: dataRowCount(sheet),
        note: "첫 줄이 병합된 제목인 시트(머리글은 둘째 줄). 첫 줄을 머리글로 읽는지",
      });
    });

    // S07 ⑮ 필수 누락·형식 오류·민감 번호 → 실행 → 실패 줄 보기(수정·재처리는 여정 29b로 이미 증명)
    await guarded("S07-errors", async () => {
      const sheet: Sheet = {
        name: "오류",
        rows: [
          ["고객번호", "고객명", "연락처", "이메일", "메모"],
          [`E-${RUN}-1`, `${TAG}오류정상1`, { text: "010-0000-8001" }, "ok1@example.com", null],
          [`E-${RUN}-2`, `${TAG}오류정상2`, { text: "010-0000-8002" }, null, null],
          [`E-${RUN}-3`, null, { text: "010-0000-8003" }, null, "이름 없음"],
          [`E-${RUN}-4`, `${TAG}이메일오류`, { text: "010-0000-8004" }, "이메일아님", null],
          [`E-${RUN}-5`, `${TAG}전화오류`, { text: "전화번호가 아님" }, null, null],
          [
            `E-${RUN}-6`,
            `${TAG}민감번호`,
            { text: "010-0000-8006" },
            null,
            "가짜번호 900101-1234567 포함",
          ],
          [`E-${RUN}-7`, `${TAG}오류정상3`, { text: "010-0000-8007" }, null, null],
        ],
      };
      const done = await runImport(page, {
        id: "S07-errors",
        target: "CUSTOMER",
        fileName: "오류_섞인_고객.xlsx",
        mimeType: XLSX_MIME,
        buffer: buildXlsx([sheet]),
        execute: true,
        expectedSourceRows: dataRowCount(sheet),
        note: "이름 없음·이메일 형식·전화 형식·민감 번호(가짜) 줄이 오류/제외로 나뉘는지",
      });
      if (done) {
        await expect(page.getByRole("list", { name: "실패한 줄" }))
          .toBeVisible({ timeout: 30_000 })
          .catch(() => undefined);
        await dumpControls(page, "S07 결과 화면(실패한 줄)");
        const failedRows = await pageApi<{ totalElements: number; rows: Json[] }>(
          page,
          "GET",
          `/api/import-batches/${done.batchId}/rows?outcome=FAILED&page=0&size=25`,
        );
        record("S07-failed-rows", "OBSERVED", {
          failedTotal: failedRows.body.totalElements,
          reasons: (failedRows.body.rows ?? []).map((row) => ({
            row: row.rowNumber,
            issues: Array.isArray(row.issues)
              ? (row.issues as Json[]).map((issue) => String(issue.code ?? ""))
              : [],
          })),
        });
      }
    });
  } finally {
    await ctx2.context.close();
  }

  // ───────── 사무소 3: 한도 경계(행·열·용량)와 월 5회, 이전 중 병행 업무
  const o3 = await newOffice(browser, request, "이전C");
  const ctx3 = await loginAs(browser, o3.owner.email);
  try {
    await ensureSubprocessingConsent(ctx3.page, browser, request, `IMPSE-${RUN}`, (step, status) =>
      say(`consent ${step} HTTP ${status}`),
    );
    const page = ctx3.page;
    const rowsCsv = (rows: number, columns = 3, memoLen = 0) => {
      const header = [
        "고객번호",
        "고객명",
        "연락처",
        ...Array.from({ length: columns - 3 }, (_, i) => `열${i + 4}`),
      ];
      const memo = memoLen > 0 ? "a".repeat(memoLen) : "";
      const lines = Array.from({ length: rows }, (_, i) =>
        [
          `B${RUN}-${i}`,
          `${TAG}경계${String(i).padStart(5, "0")}`,
          `010-${String(7000 + Math.floor(i / 10000)).padStart(4, "0")}-${String(i % 10000).padStart(4, "0")}`,
          ...Array.from({ length: columns - 3 }, (_, k) => (k === 0 && memo ? memo : "")),
        ].join(","),
      );
      return Buffer.from([header.join(","), ...lines].join("\r\n"), "utf-8");
    };
    // 한도 경계: 9,999 / 10,000 / 10,001행, 100 / 101열, 용량 20MB 직전·초과
    await guarded("S17-rows-10001", async () => {
      await runImport(page, {
        id: "S17-rows-10001",
        target: "CUSTOMER",
        fileName: "경계_10001행.csv",
        mimeType: "text/csv",
        buffer: rowsCsv(10_001),
        execute: false,
        expectedSourceRows: 10_001,
        note: "시트당 1만 행 한도 초과",
      });
    });
    await guarded("S17-columns-101", async () => {
      await runImport(page, {
        id: "S17-columns-101",
        target: "CUSTOMER",
        fileName: "경계_101열.csv",
        mimeType: "text/csv",
        buffer: rowsCsv(5, 101),
        execute: false,
        expectedSourceRows: 5,
        note: "100열 한도 초과",
      });
    });
    await guarded("S17-columns-100", async () => {
      await runImport(page, {
        id: "S17-columns-100",
        target: "CUSTOMER",
        fileName: "경계_100열.csv",
        mimeType: "text/csv",
        buffer: rowsCsv(5, 100),
        execute: false,
        expectedSourceRows: 5,
        note: "100열 한도 이내",
      });
    });
    await guarded("S17-size-under-20mb", async () => {
      const big = rowsCsv(8_400, 4, 2_400);
      await runImport(page, {
        id: "S17-size-under-20mb",
        target: "CUSTOMER",
        fileName: "경계_용량이내.csv",
        mimeType: "text/csv",
        buffer: big,
        execute: false,
        stopAfterUpload: true,
        expectedSourceRows: 8_400,
        note: "20MB(20,971,520바이트) 직전 크기. bytes 필드 참조",
      });
    });
    // Next 프록시의 본문 복제 기본 한도(10MB) 가설 확인: 한도 아래·위·20MB 직전을 같은 방식으로 올려 본다.
    for (const [label, rows] of [
      ["9mb", 3_850],
      ["11mb", 4_600],
      ["15mb", 6_200],
    ] as const) {
      await guarded(`S17-size-boundary-${label}`, async () => {
        const big = rowsCsv(rows, 4, 2_400);
        await runImport(page, {
          id: `S17-size-boundary-${label}`,
          target: "CUSTOMER",
          fileName: `경계_${label}.csv`,
          mimeType: "text/csv",
          buffer: big,
          execute: false,
          stopAfterUpload: true,
          expectedSourceRows: rows,
          note: `업로드 가능 여부만 본다(${big.length}바이트). 프록시 본문 한도 가설 확인`,
        });
      });
    }
    await guarded("S17-size-over-20mb", async () => {
      const big = rowsCsv(9_000, 4, 2_400);
      await runImport(page, {
        id: "S17-size-over-20mb",
        target: "CUSTOMER",
        fileName: "경계_용량초과.csv",
        mimeType: "text/csv",
        buffer: big,
        execute: false,
        stopAfterUpload: true,
        expectedSourceRows: 9_000,
        note: `20MB(20,971,520바이트) 초과 크기(${big.length}바이트): 화면이 전송 전에 막는지`,
      });
    });

    // S17 + ⑱ 1만 행 정확히 한도 위치: 실행하는 동안 같은 사무소에서 일반 업무를 병행한다
    await guarded("S18-ten-thousand-with-parallel-work", async () => {
      const file = { name: "경계_10000행.csv", mimeType: "text/csv", buffer: rowsCsv(10_000) };
      saveFile(file.name, file.buffer);
      const up = await upload(page, "CUSTOMER", file);
      if (!up.ok) {
        record("S18-ten-thousand-with-parallel-work", "ERROR", {
          message: `업로드 거절 ${up.reason}`,
        });
        return;
      }
      const preview = await confirmPreview(page, `${TAG}-S18`);
      await shoot(page, "S18-preview");
      const other = await loginAs(browser, o3.owner.email);
      try {
        const latencies: number[] = [];
        const propLatencies: number[] = [];
        const execute = page.getByRole("button", { name: "이전 실행" });
        await execute.click();
        const executed = responseFor(page, "POST", `/api/import-batches/${up.batchId}/execute`);
        await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
        const started = Date.now();
        await executed;
        // 이전이 도는 동안 다른 화면에서 고객 검색·등록 화면·목록 이동을 반복한다.
        let parallelStatus = "ok";
        let created = 0; // 마지막 매물 검색의 HTTP 상태
        const done = page.getByText(/전체 \d+건 중 성공 \d+건, 실패 \d+건, 제외 \d+건/);
        for (let i = 0; i < 40 && !(await done.isVisible().catch(() => false)); i++) {
          const t0 = Date.now();
          const found = await pageApi<{ items: unknown[] }>(
            other.page,
            "POST",
            "/api/customers/slice",
            {
              criteria: { keyword: `${TAG}경계00` },
              page: 0,
              size: 25,
            },
          );
          latencies.push(Date.now() - t0);
          if (found.status !== 200) parallelStatus = `slice HTTP ${found.status}`;
          if (i % 3 === 0) {
            const t1 = Date.now();
            const props = await pageApi(other.page, "POST", "/api/properties/slice", {
              criteria: { keyword: TAG },
              page: 0,
              size: 25,
            });
            propLatencies.push(Date.now() - t1);
            created = props.status;
          }
          await page.waitForTimeout(3_000);
        }
        await expect(done).toBeVisible({ timeout: 900_000 });
        const finished = Date.now() - started;
        const detail = await pageApi<{ status: string; counts?: Counts }>(
          page,
          "GET",
          `/api/import-batches/${up.batchId}`,
        );
        const counts = detail.body.counts;
        const sum = counts
          ? counts.succeeded + counts.failed + counts.skippedDuplicate + counts.unprocessed
          : -1;
        latencies.sort((a, b) => a - b);
        record(
          "S18-ten-thousand-with-parallel-work",
          counts && sum === counts.total ? "OBSERVED" : "MISMATCH",
          {
            preview,
            status: detail.body.status,
            counts,
            executeToDoneSeconds: Math.round(finished / 1000),
            parallelSearchCalls: latencies.length,
            parallelSearchMedianMs: latencies[Math.floor(latencies.length / 2)] ?? null,
            parallelSearchMaxMs: latencies.at(-1) ?? null,
            parallelStatus,
            parallelPropertySliceHttp: created,
            parallelPropertySliceMaxMs: Math.max(0, ...propLatencies),
          },
        );
        await shoot(page, "S18-result");
        const sample = await findCustomers(page, `${TAG}경계0000`);
        record("S18-lookup", "OBSERVED", { firstTenFound: sample.length });
      } finally {
        await other.context.close();
      }
    });

    // 월 5회: 위 1만 행 이전이 1회를 썼으므로 작은 파일 4회를 더 실행하고 6번째가 어떻게 막히는지 본다.
    await guarded("S17-monthly-limit", async () => {
      const after: Json[] = [];
      for (let n = 1; n <= 5; n++) {
        const sheet: Sheet = {
          name: "고객",
          rows: [
            ["고객명", "연락처"],
            [`${TAG}횟수${n}a`, { text: `010-0000-95${n}1` }],
            [`${TAG}횟수${n}b`, { text: `010-0000-95${n}2` }],
          ],
        };
        const quota = await pageApi<{ remainingThisMonth?: number }>(
          page,
          "GET",
          "/api/import-batches",
        );
        const done = await runImport(page, {
          id: `S17-limit-run-${n}`,
          target: "CUSTOMER",
          fileName: `횟수${n}.csv`,
          mimeType: "text/csv",
          buffer: buildCsv(sheet),
          execute: true,
          expectedSourceRows: dataRowCount(sheet),
        });
        after.push({
          n,
          remainingBefore: quota.body.remainingThisMonth ?? null,
          executed: Boolean(done?.counts),
        });
        if (!done?.counts) break;
      }
      const quota = await pageApi<{ remainingThisMonth?: number }>(
        page,
        "GET",
        "/api/import-batches",
      );
      await page.goto("/import");
      await dumpControls(page, "S17 월 횟수 소진 후 시작 화면");
      await shoot(page, "S17-quota-exhausted-start");
      record("S17-monthly-limit", "OBSERVED", {
        runs: after,
        remainingAfter: quota.body.remainingThisMonth ?? null,
      });
    });
  } finally {
    await ctx3.context.close();
  }

  // ───────── 사무소 4: 1만 행씩 5묶음(총 5만 행)을 이어서 이전하는 동안 같은 사무소 다른 화면의 업무가 막히지 않는지
  const o4 = await newOffice(browser, request, "이전D");
  const ctx4 = await loginAs(browser, o4.owner.email);
  try {
    await ensureSubprocessingConsent(ctx4.page, browser, request, `IMPSF-${RUN}`, (step, status) =>
      say(`consent ${step} HTTP ${status}`),
    );
    const page = ctx4.page;
    await guarded("S19-fifty-thousand-in-five-batches", async () => {
      const batchRows = 10_000;
      const batches = 5;
      const other = await loginAs(browser, o4.owner.email);
      try {
        const latencies: number[] = [];
        const propLatencies: number[] = [];
        let nonOk = 0;
        const perBatch: Json[] = [];
        for (let b = 0; b < batches; b++) {
          const header = "고객번호,고객명,연락처";
          const lines = Array.from({ length: batchRows }, (_, i) =>
            [
              `D${RUN}-${b}-${i}`,
              `${TAG}묶음${b}-${String(i).padStart(5, "0")}`,
              `010-${String(8000 + b)}-${String(i).padStart(4, "0")}`,
            ].join(","),
          );
          const file = {
            name: `묶음_${b + 1}.csv`,
            mimeType: "text/csv",
            buffer: Buffer.from([header, ...lines].join("\r\n"), "utf-8"),
          };
          const up = await upload(page, "CUSTOMER", file);
          if (!up.ok) {
            perBatch.push({ batch: b + 1, error: `업로드 거절 ${up.reason}` });
            break;
          }
          await confirmPreview(page, `${TAG}-S19-${b}`);
          await page.getByRole("button", { name: "이전 실행" }).click();
          const executed = responseFor(page, "POST", `/api/import-batches/${up.batchId}/execute`);
          await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
          const started = Date.now();
          await executed;
          const done = page.getByText(/전체 \d+건 중 성공 \d+건, 실패 \d+건, 제외 \d+건/);
          // 앞 묶음이 이미 들어간 뒤에는 그 자료를 검색해 본다(이전이 도는 동안에도 검색·목록이 응답해야 한다).
          const keyword = b === 0 ? `${TAG}묶음` : `${TAG}묶음0-0000`;
          for (let i = 0; i < 60 && !(await done.isVisible().catch(() => false)); i++) {
            const t0 = Date.now();
            const found = await pageApi(other.page, "POST", "/api/customers/slice", {
              criteria: { keyword },
              page: 0,
              size: 25,
            });
            latencies.push(Date.now() - t0);
            if (found.status !== 200) nonOk += 1;
            const t1 = Date.now();
            const props = await pageApi(other.page, "POST", "/api/properties/slice", {
              criteria: {},
              page: 0,
              size: 25,
            });
            propLatencies.push(Date.now() - t1);
            if (props.status !== 200) nonOk += 1;
            await page.waitForTimeout(2_000);
          }
          await expect(done).toBeVisible({ timeout: 900_000 });
          const detail = await pageApi<{ status: string; counts?: Counts }>(
            page,
            "GET",
            `/api/import-batches/${up.batchId}`,
          );
          const counts = detail.body.counts;
          const sum = counts
            ? counts.succeeded + counts.failed + counts.skippedDuplicate + counts.unprocessed
            : -1;
          perBatch.push({
            batch: b + 1,
            status: detail.body.status,
            counts,
            sumMatches: Boolean(counts && sum === counts.total),
            executeToDoneSeconds: Math.round((Date.now() - started) / 1000),
          });
        }
        const sorted = [...latencies].sort((a, c) => a - c);
        const sortedProps = [...propLatencies].sort((a, c) => a - c);
        const pct = (arr: number[], q: number) =>
          arr.length === 0
            ? null
            : (arr[Math.min(arr.length - 1, Math.floor(arr.length * q))] ?? null);
        const allSucceeded = perBatch.every(
          (item) => (item as { sumMatches?: boolean }).sumMatches === true,
        );
        record(
          "S19-fifty-thousand-in-five-batches",
          allSucceeded && nonOk === 0 ? "OBSERVED" : "MISMATCH",
          {
            batches: perBatch,
            parallelCustomerSearchCalls: sorted.length,
            parallelCustomerSearchP50Ms: pct(sorted, 0.5),
            parallelCustomerSearchP95Ms: pct(sorted, 0.95),
            parallelCustomerSearchMaxMs: sorted.at(-1) ?? null,
            parallelPropertySliceP95Ms: pct(sortedProps, 0.95),
            parallelPropertySliceMaxMs: sortedProps.at(-1) ?? null,
            parallelNonOkResponses: nonOk,
          },
        );
        await shoot(page, "S19-result");
      } finally {
        await other.context.close();
      }
    });
  } finally {
    await ctx4.context.close();
  }

  finish();
});
