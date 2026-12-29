import { expect, type Browser, type Page } from "@playwright/test";
import { operatorStepUp, operatorStepUpViaDialog, storedOperatorLogin, xsrfHeaders } from "./ops";

const routineOpsWithoutStepUp = process.env.E2E_ROUTINE_OPS_WITHOUT_STEP_UP === "1";

export function responseFor(page: Page, method: string, path: string, status?: number) {
  return page.waitForResponse(
    (response) =>
      response.request().method() === method &&
      new URL(response.url()).pathname === path &&
      (status === undefined || response.status() === status),
    { timeout: 60_000 },
  );
}

export function watchOperatorAction(page: Page, action: string, method: string, endpoint: RegExp) {
  const started = Date.now();
  console.log(`SAIRO-EVIDENCE ${action} 시작`);
  page.on("response", (response) => {
    const path = new URL(response.url()).pathname;
    if (
      path !== "/api/ops/me" &&
      !(response.request().method() === method && endpoint.test(path))
    ) {
      return;
    }
    const phase = path === "/api/ops/me" ? "운영자 확인" : "업무 요청";
    console.log(
      `SAIRO-EVIDENCE ${action} ${phase} HTTP ${response.status()} ${Date.now() - started}ms`,
    );
  });
}

const issuancePath = "/api/ops/special-promotion-issuance";

/**
 * 운영은 대표 지시로 특별 무료 혜택의 신규 대상 제안을 일시 중지해 두었고 DB 시드가 같은 상태로 시작한다.
 * 이 시험은 격리 DB라서 심사담당이 재개를 제안하고 결제담당이 독립 승인한 뒤에만 특별 대상 제안을 시험한다.
 * 이미 재개된 DB에서는 아무것도 하지 않는다.
 */
async function resumeSpecialIssuance(browser: Browser) {
  const reviewer = await storedOperatorLogin(browser, "reviewer");
  let revisionId: number;
  const body = {
    action: "RESUME",
    // 승인 시각은 고정 시계로 기록돼 DB 시각의 시드 중지보다 앞서 보일 수 있다. 효력 시각을 실제 지금으로 맞춰 재개가 가장 나중이 되게 한다.
    effectiveAt: new Date(Date.now() - 5_000).toISOString(),
    evidenceReference: "SYNTHETIC-LAUNCH-RESUME",
    internalDescription: "격리 시험 DB에서 특별 대상 제안을 시험하기 위한 재개",
  };
  try {
    const state = await reviewer.context.request.get(issuancePath);
    // 발급 중지 기능이 없는 옛 BE에서는 재개할 것이 없다.
    if (state.status() === 404) return;
    expect(state.status()).toBe(200);
    // 고정 시계에서는 paused 값이 실제 DB 판정과 다르다. 마지막 개정이 중지일 때만 재개한다.
    const { revisions } = (await state.json()) as { revisions: { id: number; action: string }[] };
    const newest = revisions.reduce<{ id: number; action: string } | undefined>(
      (a, b) => (a === undefined || b.id > a.id ? b : a),
      undefined,
    );
    if (newest?.action !== "PAUSE") return;
    const proposed = await reviewer.context.request.post(issuancePath, {
      data: body,
      headers: await xsrfHeaders(reviewer.context),
      maxRedirects: 0,
    });
    expect(proposed.status(), await proposed.text()).toBe(201);
    revisionId = ((await proposed.json()) as { id: number }).id;
  } finally {
    await reviewer.context.close();
  }
  const approver = await storedOperatorLogin(browser, "billing");
  try {
    await operatorStepUp(approver);
    const approved = await approver.context.request.post(`${issuancePath}/${revisionId}/approve`, {
      data: body,
      headers: await xsrfHeaders(approver.context),
      maxRedirects: 0,
    });
    expect(approved.status(), await approved.text()).toBe(200);
    const after = await approver.context.request.get(issuancePath);
    const { revisions: latest } = (await after.json()) as {
      revisions: { id: number; action: string }[];
    };
    const newestAfter = latest.reduce((a, b) => (b.id > a.id ? b : a));
    expect(newestAfter.action).toBe("RESUME");
  } finally {
    await approver.context.close();
  }
}

export async function approveSpecialTarget(
  browser: Browser,
  offer: "OUTREACH" | "INTERVIEW",
  licenseNumber: string,
) {
  const path = "/api/ops/launch-promotion-targets";
  await resumeSpecialIssuance(browser);
  const fillIdentity = async (page: Page) => {
    await page.getByLabel("등록 관청").fill("서울특별시 종로구");
    await page.getByLabel("개설등록번호").fill(licenseNumber);
    await page.getByLabel("혜택 유형").selectOption(offer);
    await page.getByLabel("내부 근거 코드").fill(`SYNTHETIC-LAUNCH-${offer}`);
  };

  const proposer = await storedOperatorLogin(browser, "reviewer");
  watchOperatorAction(
    proposer.page,
    "특별 대상 제안",
    "POST",
    /^\/api\/ops\/launch-promotion-targets$/,
  );
  let targetId: number;
  try {
    await proposer.page.goto("/ops/launch-promotion-targets");
    await fillIdentity(proposer.page);
    const proposed = responseFor(
      proposer.page,
      "POST",
      path,
      routineOpsWithoutStepUp ? undefined : 201,
    );
    await proposer.page.getByRole("button", { name: "특별 대상 제안" }).click();
    if (!routineOpsWithoutStepUp) {
      await operatorStepUpViaDialog(proposer, "출시 시험 심사담당 운영담당");
    }
    const result = await proposed;
    if (!result.ok()) {
      const body = await result.json().catch(() => ({}));
      const code =
        typeof body.code === "string" && /^[A-Z_]{3,50}$/.test(body.code) ? body.code : "UNKNOWN";
      throw new Error(`특별 대상 제안 응답 HTTP ${result.status()} ${code}`);
    }
    expect(result.status()).toBe(201);
    await expect(proposer.page.getByRole("dialog", { name: "운영자 재인증" })).toHaveCount(0);
    const target: { id: number; status: string } = await result.json();
    expect(target.status).toBe("PROPOSED");
    targetId = target.id;
    await expect(proposer.page.getByRole("button", { name: "별도 승인" })).toHaveCount(0);
  } finally {
    await proposer.context.close();
  }

  const approver = await storedOperatorLogin(browser, "billing");
  watchOperatorAction(
    approver.page,
    "특별 대상 승인",
    "POST",
    /^\/api\/ops\/launch-promotion-targets\/\d+\/approve$/,
  );
  try {
    await approver.page.goto("/ops/launch-promotion-targets");
    await approver.page.getByLabel("제안 번호").fill(String(targetId));
    await approver.page.getByRole("button", { name: "조회", exact: true }).click();
    await expect(approver.page.getByText("독립 승인 대기", { exact: true })).toBeVisible();
    await fillIdentity(approver.page);
    await approver.page.getByRole("button", { name: "별도 승인" }).click();
    const approved = responseFor(approver.page, "POST", `${path}/${targetId}/approve`, 200);
    await approver.page.getByRole("dialog").getByRole("button", { name: "특별 대상 승인" }).click();
    await operatorStepUpViaDialog(approver, "출시 시험 결제담당");
    expect((await approved).ok()).toBe(true);
    await expect(approver.page.getByText("승인 완료", { exact: true })).toBeVisible();
  } finally {
    await approver.context.close();
  }
}
