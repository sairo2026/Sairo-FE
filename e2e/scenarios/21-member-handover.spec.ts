import { expect, test } from "@playwright/test";
import { useMockOfficeRole } from "../support/app";
import { fixMockClock } from "../support/scenario";

test("대표는 업무를 넘긴 뒤 구성원의 접근을 정지한다", async ({ page }) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
  await page.goto("/members/2");
  await page.getByLabel(/받을 사람/).selectOption({ label: "김대표" });
  await page.getByRole("button", { name: "업무 넘기기" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "넘기기" }).click();
  await expect(
    page.getByText(/김대표님에게 진행 고객 4건, 매물 7건, 업무 1건을 넘겼습니다/),
  ).toBeVisible();
  await expect(page.getByText(/바로 2단계로 진행할 수 있습니다/)).toBeVisible();

  await page.getByRole("button", { name: "접근 정지" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("사유").fill("휴직");
  await dialog.getByRole("button", { name: "정지", exact: true }).click();
  await expect(page.getByText("접근을 정지했습니다.")).toBeVisible();
  await expect(page.getByRole("button", { name: "정지 해제" })).toBeVisible();
  await expect(page.getByRole("button", { name: "접근 정지" })).toHaveCount(0);
  await expect(page.getByText("1단계. 업무 인계")).toHaveCount(0);
});

test("인계 응답을 잃고 새로고침해도 잠금을 지키고 같은 키로 다시 확인한다", async ({ page }) => {
  await fixMockClock(page);
  await useMockOfficeRole(page, "OWNER");
  // 보낸 멱등 키를 모으고, 첫 요청은 서버가 처리한 뒤 응답만 잃게 한다. 새로고침 뒤에도 이어서 센다.
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!url.endsWith("/work-handover")) return originalFetch(input, init);
      const keys = JSON.parse(window.localStorage.getItem("e2e-handover-keys") ?? "[]") as string[];
      keys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
      window.localStorage.setItem("e2e-handover-keys", JSON.stringify(keys));
      const response = await originalFetch(input, init);
      if (keys.length === 1) throw new TypeError("Failed to fetch");
      return response;
    };
  });
  const sentKeys = () =>
    page.evaluate(
      () => JSON.parse(window.localStorage.getItem("e2e-handover-keys") ?? "[]") as string[],
    );

  await page.goto("/members/2");
  await page.getByLabel(/받을 사람/).selectOption({ label: "김대표" });
  await page.getByRole("button", { name: "업무 넘기기" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "넘기기" }).click();
  await expect(page.getByText(/넘어갔는지 확인하지 못했습니다/)).toBeVisible();
  await expect(page.getByRole("button", { name: "접근 정지" })).toBeDisabled();

  await page.reload();
  await expect(page.getByRole("button", { name: "인계 결과 다시 확인" })).toBeVisible();
  await expect(page.getByRole("button", { name: "접근 정지" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "내보내기" })).toBeDisabled();
  expect(await sentKeys()).toHaveLength(1);

  // 새로고침하면 모의 서버가 처음 상태로 돌아가 담당이 남아 있으므로, 다시 보내기 전에 묻는다.
  await page.getByRole("button", { name: "인계 결과 다시 확인" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "다시 확인하기" }).click();
  await expect(page.getByText(/을 넘겼습니다/)).toBeVisible();
  await expect(page.getByRole("button", { name: "접근 정지" })).toBeEnabled();
  const keys = await sentKeys();
  expect(keys).toHaveLength(2);
  expect(keys[0]).not.toBe("");
  expect(keys[1]).toBe(keys[0]);
});
