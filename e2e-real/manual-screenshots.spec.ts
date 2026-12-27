import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Page, Response } from "@playwright/test";
import { expect, test } from "./support/test";
import { loginAs, type JourneyWorld } from "./support/journey-world";
import {
  answerLicenseQuestion,
  approveMemberViaDialog,
  confirmLegalNotice,
  OFFICE_OWNER_NOTICE_CHECK,
  loginViaUi,
  newMember,
  openPublicPage,
  signupViaUi,
} from "./support/flows";
import { PNG_BYTES } from "./support/files";
import { ensureSubprocessingConsent } from "./support/subprocessing-consent";
import { approveRegistration, registerOffice } from "./support/office-setup";

/**
 * 현장 내부 매뉴얼 부록 A(스크린샷 촬영 목록 SS-01~SS-36)를 합성 격리 스택에서 촬영한다.
 * SS-01~SS-24는 기존 합성 사무소, 가입·승인은 신규 시험 사무소에서, 직원의 권한과 홈은 기존 0원 사무소에서 찍는다.
 * 합성 계정·합성 자료만 쓰고 실제 고객 값은 없다. 이메일·전화번호처럼 보이는 값은 촬영 직전에 합성 값으로 바꾼다.
 * 한 장이 실패해도 나머지를 계속 찍고, 찍은 것·못 찍은 것(사유)을 manifest.json과 SAIRO-EVIDENCE 줄에 남긴다.
 */
test.skip(process.env.E2E_MANUAL_SCREENSHOTS !== "1", "E2E_MANUAL_SCREENSHOTS=1 이 필요하다");
test.describe.configure({ mode: "serial", timeout: 1_200_000 });
test.use({
  actionTimeout: 60_000,
  navigationTimeout: 90_000,
  viewport: { width: 1280, height: 900 },
});

const RUN = Date.now().toString(36).slice(-4);
const SYNTHETIC_PHONE = (serial: number) => `010-0000-${String(serial).padStart(4, "0")}`;
const SYNTHETIC_EMAIL = "sample@example.com";

type Entry = { id: string; file: string; status: "captured" | "skipped"; reason?: string };
const manifest: Entry[] = [];
let world: JourneyWorld;
let activePage: Page | undefined;
/** 촬영 직전 가려야 하는 추가 합성 전화번호(신규 가입 대표·직원). */
const extraPhones: string[] = [];

function evidenceDir(): string {
  const dir = process.env.E2E_EVIDENCE_DIR;
  if (!dir) throw new Error("E2E_EVIDENCE_DIR is required");
  return dir;
}

/**
 * 화면에 보이는 시험 계정의 이메일(e2e+숫자@example.com)과 합성 사무소 구성원의 전화번호만 합성 값으로 바꾼다.
 * 제품 화면의 안내 예시 문구(010-1234-5678 등)는 그대로 둔다.
 */
async function maskIdentifiers(page: Page) {
  const phones = [
    world.a.owner.phone,
    world.deputy.phone,
    world.agent?.phone,
    ...extraPhones,
  ].filter((phone): phone is string => Boolean(phone));
  await page.evaluate(
    ({ email, listed }) => {
      const emailPattern = /e2e\+\d+@example\.com/g;
      const clean = (text: string) => {
        let next = text.replace(emailPattern, email);
        for (const phone of listed) next = next.split(phone).join("010-0000-0000");
        return next;
      };
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        const next = clean(text);
        if (next !== text) node.textContent = next;
      }
      for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        "input, textarea",
      )) {
        if (field.type === "password") continue;
        const next = clean(field.value);
        if (next !== field.value) field.value = next;
      }
    },
    { email: SYNTHETIC_EMAIL, listed: phones },
  );
}

async function snap(page: Page, id: string, slug: string, fullPage = true) {
  await maskIdentifiers(page);
  const file = `${id}_${slug}.png`;
  const path = join(evidenceDir(), file);
  mkdirSync(dirname(path), { recursive: true });
  if (fullPage) {
    // 화면 높이를 문서 높이에 맞춰 왼쪽 메뉴·"아래로 스크롤" 안내 같은 화면 고정 요소가 잘려 보이지 않게 한다.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: 1280, height: Math.min(Math.max(height, 800), 3200) });
    await page.waitForTimeout(400);
    await page.screenshot({ path });
    await page.setViewportSize({ width: 1280, height: 900 });
  } else {
    await page.screenshot({ path });
  }
  return file;
}

/** 한 장 촬영. 실패하면 사유(한 줄)만 남기고 계속한다. */
async function shot(id: string, slug: string, run: () => Promise<void>) {
  const file = `${id}_${slug}.png`;
  try {
    await run();
    manifest.push({ id, file, status: "captured" });
    console.log(`SAIRO-EVIDENCE MANUAL-SCREENSHOT ${id} captured`);
  } catch (caught) {
    const reason = (caught instanceof Error ? caught.message : String(caught))
      .split("\n")[0]
      ?.replace(/https?:\/\/\S+/g, "[url]")
      .slice(0, 160);
    let where = "";
    if (activePage) {
      try {
        where = ` @${new URL(activePage.url()).pathname.replace(/\/\d+(?=\/|$)/g, "/:id")}`;
        const alerts = (await activePage.getByRole("alert").allInnerTexts())
          .slice(0, 2)
          .join(" | ");
        if (alerts) where += ` alert=${alerts.replace(/\s+/g, " ").slice(0, 100)}`;
        await maskIdentifiers(activePage);
        await activePage.screenshot({ path: join(evidenceDir(), `FAILED_${id}.png`) });
      } catch {
        /* 진단 수집 실패는 촬영 결과에 영향이 없다. */
      }
    }
    manifest.push({ id, file, status: "skipped", reason: `${reason}${where}` });
    console.log(`SAIRO-EVIDENCE MANUAL-SCREENSHOT ${id} skipped`);
  }
}

function responseFor(page: Page, method: string, path: RegExp | string) {
  return page.waitForResponse(
    (r: Response) => {
      const url = new URL(r.url());
      return (
        r.request().method() === method &&
        (typeof path === "string" ? url.pathname === path : path.test(url.pathname))
      );
    },
    { timeout: 120_000 },
  );
}

test.beforeAll(() => {
  test.setTimeout(900_000);
  // 촬영 중 유료 시험 사무소를 새로 만들지 않는다.
  const file = process.env.E2E_JOURNEY_WORLD;
  if (!file) throw new Error("촬영에는 사전에 준비한 0원 사무소가 필요합니다.");
  const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<JourneyWorld>;
  if (!saved.a || !saved.b || !saved.deputy)
    throw new Error("촬영용 합성 사무소가 준비되지 않았습니다.");
  world = { ...saved, a: saved.a, b: saved.b, deputy: saved.deputy };
});

test.afterAll(() => {
  const path = join(evidenceDir(), "manifest.json");
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(manifest, null, 2));
  const captured = manifest.filter((entry) => entry.status === "captured").length;
  console.log(
    `SAIRO-EVIDENCE MANUAL-SCREENSHOT total ${JSON.stringify({ captured, skipped: manifest.length - captured })}`,
  );
  expect(manifest.filter((entry) => entry.status === "skipped").map((entry) => entry.id)).toEqual(
    [],
  );
  for (let i = 1; i <= 36; i++) {
    const id = "SS-" + String(i).padStart(2, "0");
    expect(
      manifest.some((entry) => entry.id === id && entry.status === "captured"),
      id,
    ).toBe(true);
  }
});

test("합성 격리 스택에서 현장 매뉴얼 화면을 촬영한다", async ({ browser, request }) => {
  // 로그인 전 화면
  await shot("SS-01", "login", async () => {
    const opened = await openPublicPage(browser);
    try {
      await opened.page.goto("/login");
      await expect(opened.page.getByRole("link", { name: "이메일로 로그인하기" })).toBeVisible();
      await snap(opened.page, "SS-01", "login");
    } finally {
      await opened.context.close();
    }
  });

  const { context, page } = await loginAs(browser, world.a.owner.email);
  activePage = page;
  const ids = { customer: 0, property: 0, contract: 0 };
  try {
    // 데이터 이전: 시작 화면·열 구성표(고객·매물)·매핑·미리보기(오류 포함)·결과·실패 줄 수정
    // 격리 BE에서 재위탁 동의 기능이 켜져 있으면 동의 전 업로드는 화면에서 막힌다. 실제 사용자와 같이 먼저 동의한다.
    await ensureSubprocessingConsent(page, browser, request, `MANUAL-${RUN}`, (step, status) =>
      console.log(`SAIRO-EVIDENCE manual consent ${step} HTTP ${status}`),
    );
    await shot("SS-07", "import-start", async () => {
      await page.goto("/import");
      await expect(page.getByLabel("이전할 자료")).toBeVisible();
      await snap(page, "SS-07", "import-start");
    });
    await shot("SS-08", "import-columns-customer", async () => {
      await page.getByLabel("이전할 자료").selectOption("CUSTOMER");
      await expect(page.getByText("고객명").first()).toBeVisible();
      await snap(page, "SS-08", "import-columns-customer");
    });
    await shot("SS-09", "import-columns-property", async () => {
      await page.getByLabel("이전할 자료").selectOption("PROPERTY");
      await expect(page.getByText("매물명").first()).toBeVisible();
      await snap(page, "SS-09", "import-columns-property");
    });

    const source = `sample-${RUN}`;
    const lines = [
      "고객번호,고객명,연락처,이메일",
      `EX-001,예시고객001,${SYNTHETIC_PHONE(1)},`,
      `EX-002,예시고객002,${SYNTHETIC_PHONE(2)},`,
      `EX-003,예시고객003,${SYNTHETIC_PHONE(3)},`,
      `EX-004,예시고객004,${SYNTHETIC_PHONE(4)},형식오류`,
      `EX-005,예시고객005,${SYNTHETIC_PHONE(5)},형식오류`,
      // 전화번호 앞 0이 빠진 합성 값(엑셀·시트가 앞 0을 지운 경우). 사이로는 앞 0을 임의로 되살리지 않고 오류로 안내한다.
      `EX-006,예시고객006,${SYNTHETIC_PHONE(6).replace(/^0/, "")},`,
      // 주민등록번호 모양의 명백한 합성 숫자(실제 번호 아님). 사이로가 전화번호가 아니면 지우라고 안내하는지 보여 준다.
      `EX-007,예시고객007,000000-0000000,`,
    ];
    let batchId = 0;
    await shot("SS-10", "import-mapping", async () => {
      await page.goto("/import");
      await page.getByLabel("이전할 자료").selectOption("CUSTOMER");
      await page.locator("#import-file").setInputFiles({
        name: `${source}.csv`,
        mimeType: "text/csv",
        buffer: Buffer.from(lines.join("\r\n"), "utf-8"),
      });
      const uploaded = responseFor(page, "POST", "/api/import-batches");
      await page.getByRole("button", { name: "올리고 매핑하러 가기" }).click();
      const upload = await uploaded;
      expect(upload.status()).toBeLessThan(300);
      batchId = ((await upload.json()) as { batchId: number }).batchId;
      await expect(page).toHaveURL(new RegExp(`/import/${batchId}$`));
      await page.getByLabel("원본 시스템 이름").fill(source);
      await snap(page, "SS-10", "import-mapping");
    });
    await shot("SS-11", "import-preview-errors", async () => {
      expect(batchId).toBeGreaterThan(0);
      await page.getByRole("button", { name: "매핑 확정하고 미리보기" }).click();
      await expect(page.getByText("매핑을 저장했습니다. 미리보기를 확인해 주세요.")).toBeVisible();
      await expect(page.getByRole("table", { name: "미리보기 행" })).toBeVisible();
      await snap(page, "SS-11", "import-preview-errors");
    });
    await shot("SS-12", "import-result", async () => {
      await page.getByRole("button", { name: "이전 실행" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "실행", exact: true }).click();
      await expect(page.getByText(/전체 \d+건 중 성공/)).toBeVisible({ timeout: 60_000 });
      await snap(page, "SS-12", "import-result");
    });
    await shot("SS-13", "import-failed-rows", async () => {
      const failed = page.getByRole("list", { name: "실패한 줄" }).getByRole("listitem").first();
      await expect(failed).toBeVisible();
      await snap(page, "SS-13", "import-failed-rows");
    });

    // 고객 목록·상세(관계 패널)
    await shot("SS-14", "customers-list", async () => {
      await page.goto("/customers");
      const first = page.locator("main a[href^='/customers/']:has-text('예시고객')").first();
      await expect(first).toBeVisible();
      const href = (await first.getAttribute("href")) ?? "";
      ids.customer = Number(href.split("/").at(-1));
      await snap(page, "SS-14", "customers-list");
    });
    await shot("SS-15", "customer-detail-relations", async () => {
      expect(ids.customer).toBeGreaterThan(0);
      await page.goto(`/customers/${ids.customer}`);
      await expect(page.locator("main").first()).toBeVisible();
      await snap(page, "SS-15", "customer-detail-relations");
    });

    // 매물 등록 → 목록·상세(제안 패널)
    await shot("SS-16", "properties-list-detail", async () => {
      await page.goto("/properties/new");
      await page.getByLabel(/^매물명/).fill(`예시매물${RUN}`);
      await page.getByRole("combobox", { name: "건물 카테고리" }).selectOption({ label: "아파트" });
      await page.getByLabel("매물 주소").fill("서울특별시 종로구 예시로 1");
      await page.getByLabel("담당자").selectOption({ label: world.a.owner.name });
      const created = responseFor(page, "POST", "/api/properties");
      await page.getByRole("button", { name: "활성 등록" }).click();
      expect((await created).status()).toBe(201);
      await expect(page).toHaveURL(/\/properties\/\d+$/, { timeout: 20_000 });
      ids.property = Number(new URL(page.url()).pathname.split("/").at(-1));
      await snap(page, "SS-16", "property-detail");
      await page.goto("/properties");
      await expect(page.locator("main a[href^='/properties/']").first()).toBeVisible();
      await snap(page, "SS-16", "properties-list");
    });

    // 계약 등록 화면 → 초안·체결 → 문건 첨부 화면
    await shot("SS-17", "contract-new", async () => {
      expect(ids.property).toBeGreaterThan(0);
      await page.goto(`/contracts/new?propertyId=${ids.property}`);
      await expect(page.getByRole("heading", { name: "계약 등록" })).toBeVisible();
      await snap(page, "SS-17", "contract-new");
    });
    await shot("SS-18", "contract-documents", async () => {
      await page.getByLabel(/거래 유형/).selectOption("SALE");
      await page.getByLabel(/담당자/).selectOption({ label: world.a.owner.name });
      const draft = responseFor(page, "POST", `/api/properties/${ids.property}/contracts/drafts`);
      await page.getByRole("button", { name: "초안 저장" }).click();
      const draftResponse = await draft;
      expect(draftResponse.status()).toBe(201);
      ids.contract = ((await draftResponse.json()) as { contractId: number }).contractId;
      await page.getByRole("link", { name: "초안 수정" }).click();
      // 격리 스택의 기준일은 실제 날짜가 아니라 2026-12-07 부근으로 고정되어 있다. 그보다 앞선 날짜를 쓴다.
      const day = "2026-12-01";
      const due = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
      await page.getByLabel("체결일", { exact: true }).fill(day);
      await page.getByLabel("매도·임대인 1 이름").fill("예시매도인");
      await page.getByLabel("매수·임차인 1 이름").fill("예시매수인");
      await page.getByLabel("매매가 (원)", { exact: true }).fill("450000000");
      await page.getByLabel("잔금 예정일", { exact: true }).fill(due);
      const signed = responseFor(page, "POST", `/api/contracts/${ids.contract}/sign`);
      await page.getByRole("button", { name: "체결 등록" }).click();
      expect((await signed).status()).toBe(200);
      await page.goto(`/contracts/${ids.contract}/documents`);
      await expect(page.locator("main").first()).toBeVisible();
      await snap(page, "SS-18", "contract-documents");
    });

    // 홈·메뉴(데이터 관리 펼침)
    await shot("SS-02", "home", async () => {
      await page.goto("/home");
      await expect(page.locator("main").first()).toBeVisible();
      await snap(page, "SS-02", "home");
    });
    await shot("SS-03", "menu", async () => {
      await page.goto("/home");
      const group = page.getByRole("button", { name: /데이터 관리/ }).first();
      if (await group.isVisible().catch(() => false)) {
        if ((await group.getAttribute("aria-expanded")) === "false") await group.click();
      }
      const nav = page.getByRole("navigation").first();
      await expect(nav).toBeVisible();
      await maskIdentifiers(page);
      await nav.screenshot({ path: join(evidenceDir(), "SS-03_menu.png") });
    });

    // 요금·결제 안내
    for (const [id, slug, path] of [
      ["SS-04", "billing-plans", "/billing/plans"],
      ["SS-05", "billing-card-guide", "/billing/card-guide"],
      ["SS-06", "billing-subscription", "/billing"],
    ] as const) {
      await shot(id, slug, async () => {
        await page.goto(path);
        await expect(page.locator("main").first()).toBeVisible();
        await snap(page, id, slug);
      });
    }

    // 업무·방문 조율·내보내기·도움말·설치·문의
    for (const [id, slug, path] of [
      ["SS-19", "tasks", "/tasks"],
      ["SS-20", "coordination-new", "/coordinations/new"],
      ["SS-21", "exports", "/exports"],
      ["SS-22", "help", "/help"],
      ["SS-23", "install", "/install"],
      ["SS-24", "support-new", "/support/new"],
    ] as const) {
      await shot(id, slug, async () => {
        await page.goto(path);
        await expect(page.locator("main").first()).toBeVisible();
        await snap(page, id, slug);
      });
    }
  } finally {
    await context.close();
  }
});

const SHOT_OFFICE_NAME = "시험 사무소";

test("신규 대표 가입부터 직원 합류까지 화면(SS-25~SS-36)을 촬영한다", async ({
  browser,
  request,
}) => {
  const { context, page } = await openPublicPage(browser);
  activePage = page;
  let staffContext: Awaited<ReturnType<typeof openPublicPage>> | undefined;
  const ids = [
    ["SS-25", "signup"],
    ["SS-26", "signup-email-requested"],
    ["SS-27", "office-start"],
    ["SS-28", "office-register-form"],
    ["SS-28", "office-register-info"],
    ["SS-29", "office-register-evidence"],
    ["SS-30", "office-review"],
    ["SS-31", "access-before-payment"],
    ["SS-32", "membership-request-no-license"],
    ["SS-33", "members-pending-list"],
    ["SS-34", "staff-customers-forbidden"],
    ["SS-35", "billing-before-payment"],
    ["SS-36", "staff-home"],
  ] as const;
  const attempted = new Set<string>();
  const once = async (id: string, slug: string, run: () => Promise<void>) => {
    attempted.add(id);
    await shot(id, slug, run);
  };
  try {
    // SS-26: 운영 BE는 휴대폰 문자 인증이 꺼져 있다(가입 설정 응답 phoneVerificationRequired=false).
    // 시험 스택은 문자 인증이 켜져 있어 운영과 다르게 보이므로, 이 장만 가입 설정 응답 값을 운영과 같게 바꿔 찍는다.
    // 화면은 실제 FE 그대로이고 서버 응답의 이 값 하나만 바꾼다. 가입은 이 화면에서 끝내지 않는다.
    await once("SS-26", "signup-email-requested", async () => {
      const shotContext = await openPublicPage(browser);
      try {
        const shotPage = shotContext.page;
        activePage = shotPage;
        await shotPage.route(/\/api\/terms\?/, async (route) => {
          const response = await route.fetch();
          const body = (await response.json()) as Record<string, unknown>;
          await route.fulfill({
            response,
            json: { ...body, phoneVerificationRequired: false },
          });
        });
        const preview = newMember("시험대표");
        await shotPage.goto("/signup");
        await shotPage.getByRole("link", { name: "이메일로 회원가입하기" }).click();
        await shotPage.getByLabel(/^이름/).fill(preview.name);
        await shotPage.getByLabel(/^이메일 인증/).fill(preview.email);
        await expect(shotPage.getByLabel(/^휴대폰 번호/)).toBeVisible();
        await expect(shotPage.getByRole("button", { name: "인증번호 받기" })).toHaveCount(0);
        await shotPage.getByRole("button", { name: "인증 링크 받기" }).click();
        await expect(shotPage.getByText(/인증 링크 요청을 접수했습니다/)).toBeVisible();
        await expect(
          shotPage.getByText("이메일로 본인을 확인하며 휴대폰 번호는 인증 없이 저장됩니다."),
        ).toBeVisible();
        await snap(shotPage, "SS-26", "signup-email-requested");
      } finally {
        await shotContext.context.close();
        activePage = page;
      }
    });
    const office = await registerOffice(page, request, "시험대표", SHOT_OFFICE_NAME, undefined, {
      signup: {
        onSignupPage: async (current) => {
          await once("SS-25", "signup", async () => {
            await expect(current.getByRole("link", { name: "요금 안내" })).toHaveCount(1);
            await snap(current, "SS-25", "signup");
          });
        },
      },
      onStart: async (current) => {
        await once("SS-27", "office-start", async () => {
          await expect(current.getByRole("radio", { name: /새 사무소 생성/ })).toBeVisible();
          await snap(current, "SS-27", "office-start");
        });
      },
      onRegisterForm: async (current) => {
        await once("SS-28", "office-register-form", async () => {
          // 두 번호는 시간과 난수로 만든 합성값이지만 우연히 실제 번호와 같을 수 있다. 촬영하는 동안만 고정 가짜값으로 바꾸고 원래 값으로 되돌린다.
          const business = current.getByLabel("중개사무소 사업자등록번호");
          const license = current.getByLabel("개설등록번호");
          const originalBusiness = await business.inputValue();
          const originalLicense = await license.inputValue();
          await business.fill("0000000000");
          await license.fill("00000-0000-00000");
          try {
            await snap(current, "SS-28", "office-register-form");
          } finally {
            await business.fill(originalBusiness);
            await license.fill(originalLicense);
          }
        });
      },
      onOfficeInfo: async (current) => {
        await shot("SS-28", "office-register-info", async () => {
          await expect(current.getByLabel("사무소명")).toHaveValue(SHOT_OFFICE_NAME);
          // 하이픈 없는 번호는 화면 마스킹이 잡지 못한다. 촬영하는 동안만 합성 번호로 바꾸고 원래 값으로 되돌린다.
          const contact = current.getByLabel("사무소 대표 연락처");
          const original = await contact.inputValue();
          await contact.fill("01000000000");
          try {
            await snap(current, "SS-28", "office-register-info");
          } finally {
            await contact.fill(original);
          }
        });
      },
      onEvidence: async (current) => {
        await once("SS-29", "office-register-evidence", async () => {
          await snap(current, "SS-29", "office-register-evidence");
        });
        // 법인 신청 유형을 고르면 나타나는 법인 증빙 5종(이름 확인용). 찍은 뒤 개인으로 되돌려 등록 흐름은 그대로 둔다.
        await shot("SS-29", "office-register-evidence-corporate", async () => {
          await current.getByRole("radio", { name: "법인" }).check();
          // 파일 입력 칸은 화면에서 숨겨져 있으므로 보이는 라벨 글자로 확인한다.
          await expect(current.getByText("법인 대표권한 확인자료").first()).toBeVisible();
          await expect(current.getByText("신청자 등록관계 확인자료").first()).toBeVisible();
          await snap(current, "SS-29", "office-register-evidence-corporate");
        });
        await current.getByRole("radio", { name: "개인" }).check();
        for (const type of [
          "BROKERAGE_LICENSE",
          "BUSINESS_CERTIFICATE",
          "REPRESENTATIVE_QUALIFICATION",
        ]) {
          await current.locator(`input[data-evidence-type="${type}"]`).setInputFiles({
            name: `${type.toLowerCase()}.png`,
            mimeType: "image/png",
            buffer: PNG_BYTES,
          });
        }
        // 증빙 제출도 사무소 대표 안내를 확인해야 열린다.
        await confirmLegalNotice(current, OFFICE_OWNER_NOTICE_CHECK);
      },
      onReview: async (current) => {
        await once("SS-30", "office-review", async () => {
          await expect(current).toHaveURL(/\/office\/review/);
          await snap(current, "SS-30", "office-review");
        });
      },
    });
    extraPhones.push(office.owner.phone);

    await approveRegistration(browser, office.registrationId);
    await page.context().clearCookies();
    await loginViaUi(page, office.owner.email, /\/(home|billing|access)$/);

    await once("SS-31", "access-before-payment", async () => {
      await page.goto("/access");
      await expect(page.getByRole("heading", { name: "사무소 인증을 완료했습니다" })).toBeVisible();
      await snap(page, "SS-31", "access-before-payment");
    });
    await once("SS-35", "billing-before-payment", async () => {
      await page.goto("/billing");
      await expect(page.locator("main").first()).toBeVisible();
      await snap(page, "SS-35", "billing-before-payment");
    });

    // 신규 가입한 직원: 자격증 '없음'으로 참여를 요청한다.
    const staff = newMember("시험직원");
    extraPhones.push(staff.phone);
    staffContext = await openPublicPage(browser);
    const staffPage = staffContext.page;
    await signupViaUi(staffPage, request, staff);
    await staffPage.goto("/office/join");
    await staffPage.getByLabel("사업자등록번호", { exact: true }).fill(office.businessNumber);
    await staffPage.getByRole("button", { name: "검색" }).click();
    await staffPage.getByRole("button", { name: `${SHOT_OFFICE_NAME} 참여 신청` }).click();
    await expect(staffPage).toHaveURL(/\/office\/join\/\d+$/);
    await once("SS-32", "membership-request-no-license", async () => {
      activePage = staffPage;
      await answerLicenseQuestion(staffPage);
      await snap(staffPage, "SS-32", "membership-request-no-license");
    });
    await confirmLegalNotice(staffPage);
    await staffPage.getByRole("button", { name: "참여 요청", exact: true }).click();
    await expect(staffPage.getByRole("dialog")).toBeVisible();
    await staffPage.getByRole("button", { name: "확인", exact: true }).click();

    // 대표: 승인 대기 목록(역할 '직원' + 자격 구분 열)을 찍고 승인한다.
    activePage = page;
    await once("SS-33", "members-pending-list", async () => {
      await page.goto("/members/requests");
      await expect(page.getByRole("button", { name: `${staff.name} 승인` })).toBeVisible();
      await snap(page, "SS-33", "members-pending-list");
    });
    await approveMemberViaDialog(page, staff.name);
    await expect(page.getByText("참여를 승인했습니다.")).toBeVisible();
    // 새 사무소는 결제 전 상태로 둔다. 승인 후 실제 업무는 기존 0원 사무소의 중개보조원으로 촬영한다.
    const deputy = await loginAs(browser, world.deputy.email);
    try {
      activePage = deputy.page;
      await once("SS-34", "staff-customers-forbidden", async () => {
        await deputy.page.goto("/customers");
        await expect(
          deputy.page.getByRole("heading", { name: "접근 권한이 없습니다" }),
        ).toBeVisible();
        await snap(deputy.page, "SS-34", "staff-customers-forbidden");
      });
      await once("SS-36", "staff-home", async () => {
        await deputy.page.goto("/home");
        await expect(deputy.page).toHaveURL(/\/home$/);
        await expect(deputy.page.getByRole("link", { name: "업무 전체 보기" })).toBeVisible();
        await snap(deputy.page, "SS-36", "staff-home");
      });
    } finally {
      await deputy.context.close();
    }
  } catch (caught) {
    // 앞 단계가 실패하면 아직 시도하지 않은 장은 사유와 함께 건너뛴 것으로 남긴다.
    const reason = (caught instanceof Error ? caught.message : String(caught))
      .split("\n")[0]
      ?.replace(/https?:\/\/\S+/g, "[url]")
      .slice(0, 160);
    for (const [id, slug] of ids) {
      if (attempted.has(id)) continue;
      manifest.push({
        id,
        file: `${id}_${slug}.png`,
        status: "skipped",
        reason: `선행 단계 실패: ${reason}`,
      });
    }
    console.log("SAIRO-EVIDENCE MANUAL-SCREENSHOT SS-25..36 aborted");
  } finally {
    await staffContext?.context.close();
    await context.close();
  }
});
