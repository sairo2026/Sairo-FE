import { expect, test, type Page } from "@playwright/test";
import { useMockOfficeRole } from "./support/app";

type Fault = {
  /** 이 방식과 경로에 해당하는 요청에 차례로 적용한다. 목록이 끝나면 정상 처리한다. */
  method: string;
  path: string;
  steps: Array<
    | { kind: "status"; status: number; body?: unknown; headers?: Record<string, string> }
    | { kind: "network" }
    | { kind: "delay"; ms: number }
    /** 시험이 풀어 줄 때까지 응답을 붙들어 둔다(window.__releaseFault 호출). */
    | { kind: "hold" }
  >;
};

/**
 * 모의 API 앞에서 지정한 요청을 실패시키고 요청 횟수를 센다.
 * 저장 요청이 한 번의 클릭으로 몇 번 나가는지, 실패 뒤 입력이 남는지, 다시 눌러 저장되는지 확인하는 데 쓴다.
 */
async function injectFaults(page: Page, faults: Fault[]): Promise<void> {
  await page.addInitScript((config: Fault[]) => {
    const calls: Record<string, number> = {};
    (window as unknown as { __faultCalls: Record<string, number> }).__faultCalls = calls;
    const original = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const request = input instanceof Request ? input : null;
      const url = new URL(request ? request.url : String(input), location.origin);
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      const fault = config.find((item) => item.method === method && item.path === url.pathname);
      if (!fault) return original(input, init);
      const key = `${method} ${url.pathname}`;
      const index = calls[key] ?? 0;
      calls[key] = index + 1;
      const step = fault.steps[index];
      if (!step) return original(input, init);
      if (step.kind === "network") throw new TypeError("Failed to fetch");
      if (step.kind === "hold") {
        await new Promise<void>((resolve) => {
          (window as unknown as { __releaseFault: () => void }).__releaseFault = resolve;
        });
        return original(input, init);
      }
      if (step.kind === "delay") {
        await new Promise((resolve) => setTimeout(resolve, step.ms));
        return original(input, init);
      }
      return Response.json(
        step.body ?? { code: "INTERNAL_ERROR", message: "x", traceId: "1234567890" },
        { status: step.status, headers: step.headers },
      );
    };
  }, faults);
}

async function requestCount(page: Page, key: string): Promise<number> {
  return page.evaluate(
    (name) =>
      (window as unknown as { __faultCalls: Record<string, number> }).__faultCalls[name] ?? 0,
    key,
  );
}

/**
 * 지정한 시간 동안 요청 수를 계속 확인해, 기대한 횟수에서 한 번도 늘지 않았음을 확인한다.
 * 고정 대기 한 번으로 끝내지 않고 짧은 간격으로 반복해 읽어, 예약된 재전송이 중간에 나가도 놓치지 않는다.
 */
async function expectRequestCountStays(
  page: Page,
  key: string,
  expected: number,
  windowMs: number,
): Promise<void> {
  const until = new Date().getTime() + windowMs;
  while (new Date().getTime() < until) {
    expect(await requestCount(page, key)).toBe(expected);
    await page.waitForTimeout(150);
  }
  expect(await requestCount(page, key)).toBe(expected);
}

/** 서버가 알려 준 대기가 없는 연결 실패·5xx 때 자동으로 다시 보낸다면 나가는 가장 늦은 간격(0.3초·0.6초)보다 길게 본다. */
const NO_RETRY_WINDOW_MS = 2500;

/** 서버가 알려 준 대기(Retry-After)가 끝난 뒤에도 자동으로 다시 보내지 않는지 보려고 그 대기보다 1.5초 더 오래 본다. */
const retryAfterWindowMs = (seconds: number): number => seconds * 1000 + 1500;

/** 보유 기한은 오늘 이후여야 하므로 실행일 기준 3년 뒤(서울 날짜)로 채운다. */
function retentionDate(): string {
  const at = new Date(new Date().getTime() + 3 * 365 * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(at);
}

async function openCustomerForm(page: Page): Promise<void> {
  await page.goto("/customers/new");
  await expect(page.getByRole("heading", { name: "고객 등록" })).toBeVisible();
  await page.getByLabel(/^이름/).fill("장애시험고객");
  await page.getByLabel("연락처", { exact: true }).fill("01099998877");
  await page.getByLabel(/^담당자/).selectOption("2");
  await page.getByLabel(/^수집 경로/).fill("전화 문의");
  await page.getByLabel(/^처리 근거/).selectOption("CONSENT");
  await page.getByLabel(/^수집 목적/).fill("매물 상담");
  await page.getByLabel(/^보유 기한/).fill(retentionDate());
}

// 화면 문구(src/shared/lib/error-copy.ts)의 핵심 구절. 서버 message가 아니라 코드·상태로 정해지는 문구다.
const SERVER_ERROR = /서버에서 요청을 처리하지 못했습니다/;
const SERVICE_UNAVAILABLE = /서비스가 일시적으로 응답하지 못하고 있습니다/;
const NETWORK_ERROR = /서버에 연결하지 못했습니다|인터넷 연결을 확인해 주세요/;
const FORBIDDEN_ERROR = /이 작업을 할 권한이 없습니다/;

function SAVE(page: Page) {
  return page.getByRole("button", { name: "등록", exact: true });
}

test.describe("저장 중 장애와 복구", () => {
  test("서버 오류로 저장이 실패해도 입력은 남고, 안내가 보이며, 다시 눌러 저장된다", async ({
    page,
  }) => {
    await injectFaults(page, [
      { method: "POST", path: "/api/customers", steps: [{ kind: "status", status: 500 }] },
    ]);
    await useMockOfficeRole(page, "OWNER");
    await openCustomerForm(page);
    await SAVE(page).click();

    await expect(page.getByRole("alert").filter({ hasText: SERVER_ERROR })).toBeVisible();
    await expect(page).toHaveURL(/\/customers\/new$/);
    await expect(page.getByLabel(/^이름/)).toHaveValue("장애시험고객");
    await captureField(page, 15);
    await expect(page.getByLabel("연락처", { exact: true })).toHaveValue("01099998877");
    // 한 번 눌렀는데 저장 요청이 자동으로 다시 나가지 않는다.
    expect(await requestCount(page, "POST /api/customers")).toBe(1);

    await SAVE(page).click();
    await expect(page).toHaveURL(/\/customers\/9\d\d$/);
    expect(await requestCount(page, "POST /api/customers")).toBe(2);
  });

  test("연결 실패로 응답을 받지 못해도 저장됐다고 알리지 않고 입력을 지키며 자동 재전송하지 않는다", async ({
    page,
  }) => {
    await injectFaults(page, [
      { method: "POST", path: "/api/customers", steps: [{ kind: "network" }] },
    ]);
    await useMockOfficeRole(page, "OWNER");
    await openCustomerForm(page);
    await SAVE(page).click();

    await expect(page.getByRole("alert").filter({ hasText: NETWORK_ERROR })).toBeVisible();
    await expect(page.getByText(/등록했습니다|저장했습니다/)).toHaveCount(0);
    await expect(page.getByLabel(/^이름/)).toHaveValue("장애시험고객");
    await captureField(page, 16);
    await expectRequestCountStays(page, "POST /api/customers", 1, NO_RETRY_WINDOW_MS);
  });

  test("요청이 몰렸다는 429 응답에도 입력을 지키고 알린다", async ({ page }) => {
    await injectFaults(page, [
      {
        method: "POST",
        path: "/api/customers",
        steps: [
          {
            kind: "status",
            status: 429,
            body: { code: "RATE_LIMITED", message: "x", retryAfterSeconds: 3 },
            headers: { "Retry-After": "3" },
          },
        ],
      },
    ]);
    await useMockOfficeRole(page, "OWNER");
    await openCustomerForm(page);
    await SAVE(page).click();
    // 서버가 알려 준 대기 시간(3초)을 문구로 안내하고, 입력은 그대로 두며, 그 사이 자동으로 다시 보내지 않는다.
    await expect(
      page.getByRole("alert").filter({ hasText: /요청이 너무 많습니다.*3초 뒤에 다시 시도/ }),
    ).toBeVisible();
    await expect(page.getByLabel(/^이름/)).toHaveValue("장애시험고객");
    await captureField(page, 17);
    await expectRequestCountStays(page, "POST /api/customers", 1, retryAfterWindowMs(3));
  });

  test("응답이 늦는 동안 저장 버튼이 잠기고, 폼 제출을 다시 시도해도 요청은 한 번만 나간다", async ({
    page,
  }) => {
    await injectFaults(page, [
      { method: "POST", path: "/api/customers", steps: [{ kind: "hold" }] },
    ]);
    await useMockOfficeRole(page, "OWNER");
    await openCustomerForm(page);
    const save = SAVE(page);
    await save.click();
    // 첫 요청이 서버 응답을 기다리는 동안(붙들려 있는 상태)에만 추가 제출을 시도한다.
    await expect.poll(() => requestCount(page, "POST /api/customers")).toBe(1);
    await expect(save).toHaveAttribute("aria-busy", "true");
    // 저장 중에는 입력 묶음(fieldset)이 비활성이라 브라우저가 버튼 클릭을 전달하지 않는다. 사용자가 누를 수 있는 길이 막혀 있음을 확인한다.
    await expect(save).toBeDisabled();
    // 클릭이 막혀도 제출 이벤트 자체는 다른 경로(스크립트·보조 기술 등)로 전달될 수 있으므로, 화면의 중복 제출 방지가 요청을 막는지 직접 확인한다.
    await page.evaluate(() => {
      const form = document.querySelector("form");
      if (!form) throw new Error("form not found");
      form.requestSubmit();
      form.requestSubmit();
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    // 추가 제출이 모두 전달된 뒤에도 요청은 한 번이고, 응답을 풀어 주기 전에는 화면이 그대로다.
    await expectRequestCountStays(page, "POST /api/customers", 1, 1000);
    await expect(page).toHaveURL(/\/customers\/new$/);
    await page.evaluate(() =>
      (window as unknown as { __releaseFault: () => void }).__releaseFault(),
    );
    await expect(page).toHaveURL(/\/customers\/9\d\d$/, { timeout: 15_000 });
    expect(await requestCount(page, "POST /api/customers")).toBe(1);
  });

  test("로그인이 끝나 저장이 401이면 만료 안내를 보이고 이전 화면을 숨긴다", async ({ page }) => {
    await injectFaults(page, [
      {
        method: "POST",
        path: "/api/customers",
        steps: [{ kind: "status", status: 401, body: { code: "UNAUTHENTICATED", message: "x" } }],
      },
    ]);
    await useMockOfficeRole(page, "OWNER");
    await openCustomerForm(page);
    await SAVE(page).click();
    await expect(page.getByRole("dialog", { name: "로그인 시간이 끝났습니다" })).toBeVisible();
    await expect(page.getByLabel(/^이름/)).toHaveCount(0);
  });

  test("권한이 없다는 403 응답은 오류를 알리고 입력은 남긴다", async ({ page }) => {
    await injectFaults(page, [
      {
        method: "POST",
        path: "/api/customers",
        steps: [{ kind: "status", status: 403, body: { code: "FORBIDDEN", message: "x" } }],
      },
    ]);
    await useMockOfficeRole(page, "OWNER");
    await openCustomerForm(page);
    await SAVE(page).click();
    await expect(page.getByRole("alert").filter({ hasText: FORBIDDEN_ERROR })).toBeVisible();
    await expect(page.getByLabel(/^이름/)).toHaveValue("장애시험고객");
    await captureField(page, 18);
    await expectRequestCountStays(page, "POST /api/customers", 1, NO_RETRY_WINDOW_MS);
  });

  for (const status of [502, 503, 504]) {
    test(`게이트웨이 ${status} 응답에도 입력을 지키고 자동 재전송하지 않는다`, async ({ page }) => {
      await injectFaults(page, [
        {
          method: "POST",
          path: "/api/customers",
          steps: [
            {
              kind: "status",
              status,
              body: { code: "SERVICE_UNAVAILABLE", message: "x" },
              headers: { "Retry-After": "2" },
            },
          ],
        },
      ]);
      await useMockOfficeRole(page, "OWNER");
      await openCustomerForm(page);
      await SAVE(page).click();
      await expect(
        page
          .getByRole("alert")
          .filter({ hasText: status === 503 ? SERVICE_UNAVAILABLE : SERVER_ERROR }),
      ).toBeVisible();
      await expect(page.getByLabel(/^이름/)).toHaveValue("장애시험고객");
      // 서버가 대기 시간(Retry-After 2초)을 알렸으므로, 그 시간이 지난 뒤에도 저장 요청을 자동으로 다시 보내지 않는다.
      await expectRequestCountStays(page, "POST /api/customers", 1, retryAfterWindowMs(2));
    });
  }
});

async function captureField(page: import('@playwright/test').Page, index: number) {
  const link = new URL(page.url());
  if (!['localhost','127.0.0.1'].includes(link.hostname)) throw new Error('Synthetic local only');
  await page.evaluate(async()=>{await document.fonts.ready;});
  await page.screenshot({
    path: 'visit-evidence/'+String(index).padStart(2,'0')+'-'+test.info().project.name+'.png',
    animations:'disabled',
    fullPage:true,
    mask:[page.locator('input[type="password"]:visible,input[inputmode="tel"]:visible,input[inputmode="email"]:visible,input[type="tel"]:visible,input[type="email"]:visible')],
    maskColor:'#E5E7EB',
  });
}
