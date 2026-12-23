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

async function openCustomerForm(page: Page): Promise<void> {
  await page.goto("/customers/new");
  await expect(page.getByRole("heading", { name: "고객 등록" })).toBeVisible();
  await page.getByLabel(/^이름/).fill("장애시험고객");
  await page.getByLabel("연락처", { exact: true }).fill("01099998877");
  await page.getByLabel(/^담당 공인중개사/).selectOption("2");
  await page.getByLabel(/^수집 경로/).fill("전화 문의");
  await page.getByLabel(/^처리 근거/).selectOption("CONSENT");
  await page.getByLabel(/^수집 목적/).fill("매물 상담");
  await page.getByLabel(/^보유 기한/).fill("2029-11-10");
}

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

    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page).toHaveURL(/\/customers\/new$/);
    await expect(page.getByLabel(/^이름/)).toHaveValue("장애시험고객");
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

    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page.getByText(/등록했습니다|저장했습니다/)).toHaveCount(0);
    await expect(page.getByLabel(/^이름/)).toHaveValue("장애시험고객");
    await page.waitForTimeout(1500);
    expect(await requestCount(page, "POST /api/customers")).toBe(1);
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
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page.getByLabel(/^이름/)).toHaveValue("장애시험고객");
    expect(await requestCount(page, "POST /api/customers")).toBe(1);
  });

  test("응답이 늦는 동안 저장 버튼을 연달아 눌러도 요청은 한 번만 나간다", async ({ page }) => {
    await injectFaults(page, [
      { method: "POST", path: "/api/customers", steps: [{ kind: "delay", ms: 1500 }] },
    ]);
    await useMockOfficeRole(page, "OWNER");
    await openCustomerForm(page);
    const save = SAVE(page);
    await save.click();
    await save.click({ force: true }).catch(() => undefined);
    await save.click({ force: true }).catch(() => undefined);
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
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page.getByLabel(/^이름/)).toHaveValue("장애시험고객");
    expect(await requestCount(page, "POST /api/customers")).toBe(1);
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
              headers: { "Retry-After": "5" },
            },
          ],
        },
      ]);
      await useMockOfficeRole(page, "OWNER");
      await openCustomerForm(page);
      await SAVE(page).click();
      await expect(page.getByRole("alert").first()).toBeVisible();
      await expect(page.getByLabel(/^이름/)).toHaveValue("장애시험고객");
      await page.waitForTimeout(1000);
      expect(await requestCount(page, "POST /api/customers")).toBe(1);
    });
  }
});
