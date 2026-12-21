import argparse
import re
import shlex
import subprocess
from pathlib import Path


CASES = (
    "매물을 등록하고 목록과 상세에서 확인한다",
    "고객을 등록하고 희망조건을 저장한 뒤 목록에서 확인한다",
    "매물에 출입승인을 등록하고 승인자 링크를 발급한다",
    "조율을 만든다",
    "고객 링크를 발급하고 고객이 공개 링크에서 가능한 시간을 제출한다",
    "승인자가 링크에서 방문 조건을 등록한다",
    "중개사가 일정을 구성하고 방문을 신청한다",
    "서로 다른 중개사와 고객의 신청이 같은 매물 승인 대기에 함께 남는다",
    "승인자가 신청을 비교해 선택하면 조율이 확정된다",
)


def replace_once(source, old, new, label):
    if source.count(old) != 1:
        raise ValueError(f"승인 FE의 {label} 위치가 다릅니다.")
    return source.replace(old, new, 1)


def make_spec(source):
    for case in CASES:
        if source.count(f'test("{case}"') != 1:
            raise ValueError(f"승인 FE에 원래 방문 여정이 없습니다: {case}")
    source = '''import { readFileSync } from "node:fs";
import type { Member } from "./support/flows";
import type { JourneyWorld } from "./support/journey-world";
import { loginAs } from "./support/journey-world";
import { clockOffsetMs } from "./support/env";
''' + source
    source = replace_once(
        source,
        'const owner = newMember("실API대표");\nconst competingBroker = newMember("실API경쟁중개사");',
        'let owner: Member;\nlet competingBroker: Member;\nlet l04OfficeName: string;',
        "합성 시험 사무소",
    )
    source = replace_once(
        source,
        'const CUSTOMER_EMAIL = `e2e-customer-${Date.now().toString(36)}@example.com`;',
        'const CUSTOMER_EMAIL = `e2e-customer-${Date.now().toString(36)}@example.invalid`;',
        "로컬 수신함에서만 사용하는 합성 주소",
    )
    source = replace_once(
        source,
        'test.describe.configure({ mode: "serial" });',
        '''test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ browser }) => {
  const world = JSON.parse(readFileSync(requireEnv("E2E_JOURNEY_WORLD"), "utf8")) as JourneyWorld;
  if (!world.a?.owner || !world.agent || !world.a.officeId) {
    throw new Error("무과금 실제 BE 시험이 만든 합성 사무소가 필요합니다.");
  }
  owner = world.a.owner;
  competingBroker = world.agent;
  l04OfficeName = world.a.officeName;
  for (const [member, role] of [[owner, "OWNER"], [competingBroker, "AGENT"]] as const) {
    const opened = await loginAs(browser, member.email);
    try {
      const auth = await pageApi<{ officeId: number; role: string }>(opened.page, "GET", "/api/auth/context");
      expect(auth.status).toBe(200);
      expect(auth.body.officeId).toBe(world.a.officeId);
      expect(auth.body.role).toBe(role);
    } finally {
      await opened.context.close();
    }
  }
  console.log("SAIRO-EVIDENCE L04 synthetic OWNER and AGENT in same office");
});''',
        "직렬 방문 시험 준비",
    )
    source = replace_once(
        source,
        "const moment = new Date(Date.now() + offsetDays * 86_400_000);",
        "const moment = new Date(Date.now() + clockOffsetMs() + offsetDays * 86_400_000);",
        "격리 브라우저와 서버의 서울 날짜",
    )
    source = replace_once(
        source,
        '  await customerPage.goto(customerLink);\n  await customerPage.getByRole("button", { name: seoulDateChipName(2) }).click();',
        '''  const noticeRead = customerPage.waitForResponse((response) =>
    response.request().method() === "POST" &&
    new URL(response.url()).pathname === "/api/public/customer-visit-links/access/read"
  );
  await customerPage.goto(customerLink);
  const observedNotice = await noticeRead;
  expect(observedNotice.status()).toBe(200);
  const notice = await observedNotice.json();
  const noticeVersion = (notice.data ?? notice).privacyNotice?.noticeVersion;
  expect(typeof noticeVersion).toBe("string");
  expect(noticeVersion).not.toBe("");
  await customerPage.getByRole("button", { name: seoulDateChipName(2) }).click();''',
        "비회원 공개 링크 고지",
    )
    source = replace_once(
        source,
        '''  await customerPage.getByRole("button", { name: "가능한 시간 제출" }).click();
  await expect(customerPage.getByText("가능한 시간을 제출했습니다.")).toBeVisible({
    timeout: 20_000,
  });
  await customerContext.close();''',
        '''  const submission = customerPage.waitForResponse((response) =>
    response.request().method() === "POST" &&
    new URL(response.url()).pathname === "/api/public/customer-visit-links/access/available-times"
  );
  await customerPage.getByRole("button", { name: "가능한 시간 제출" }).click();
  const submitted = await submission;
  expect(submitted.ok()).toBeTruthy();
  const payload = submitted.request().postDataJSON()?.payload;
  expect(payload?.acknowledgedNoticeVersion).toBe(noticeVersion);
  await expect(customerPage.getByText("가능한 시간을 제출했습니다.")).toBeVisible({
    timeout: 20_000,
  });
  console.log(`SAIRO-EVIDENCE L04 customer submission ${JSON.stringify({ status: submitted.status(), noticeVersion })}`);
  await customerContext.close();''',
        "비회원 가능 시간 제출 및 고지 버전",
    )
    source = replace_once(
        source,
        '  await expect(approver.getByText(/실API공인중개사사무소/).first()).toBeVisible();',
        '  await expect(approver.getByText(l04OfficeName).first()).toBeVisible();',
        "시험 사무소의 승인자 화면",
    )
    source = replace_once(
        source,
        '''  await approver
    .getByRole("dialog", { name: "이 신청을 선택하시겠습니까" })''',
        r'''  const selection = approver.waitForResponse((response) => {
    const path = new URL(response.url()).pathname;
    return response.request().method() === "POST" &&
      /^\/api\/public\/approver-property-links\/access\/visit-requests\/\d+\/select$/.test(path);
  });
  await approver
    .getByRole("dialog", { name: "이 신청을 선택하시겠습니까" })''',
        "승인자 링크의 선택 요청",
    )
    source = replace_once(
        source,
        '''  await expect(approver.getByText(/선택한 신청이 확정되었습니다/)).toBeVisible();
  await expect(approver.getByText(/다른 신청 1건은 시간 마감되었습니다/)).toBeVisible();''',
        '''  expect((await selection).ok()).toBeTruthy();
  await expect(approver.getByText(/선택한 신청이 확정되었습니다/)).toBeVisible();
  await expect(approver.getByText(/다른 신청 1건은 시간 마감되었습니다/)).toBeVisible();''',
        "승인자 선택 HTTP 결과",
    )
    source = replace_once(
        source,
        'test("승인자가 신청을 비교해 선택하면 조율이 확정된다", async ({ browser, page }) => {',
        'test("승인자가 신청을 비교해 선택하면 조율이 확정된다", async ({ browser, page, request }) => {\n'
        '  // 이 시나리오는 끝에서 고객 포털 인증번호를 다시 받는다(10번째 시험과 같은 절차이므로 같은 제한 시간을 쓴다).\n'
        '  test.setTimeout(240_000);',
        "확정 고객의 격리 수신 코드",
    )
    # 현행 제품 문구(#698의 '마감된 신청')에 맞춘다. 건수 1과 마감 안내 존재 단언 강도는 같다.
    source = replace_once(
        source,
        "/다른 신청 1건은 시간 마감되었습니다/",
        "/다른 신청 1건은 ‘마감된 신청’으로 표시됩니다/",
        "승인자 확정 안내의 현행 문구",
    )
    return replace_once(
        source,
        '''  await page.goto(competingCoordinationUrl);
  await expect(page.getByText("시간 마감").first()).toBeVisible();
});''',
        r'''  await page.goto(competingCoordinationUrl);
  await expect(page.getByText("마감된 신청").first()).toBeVisible();
  console.log("SAIRO-EVIDENCE L04 approver selected one request; selected confirmed, competing closed");
  const coordinationId = new URL(coordinationUrl, page.url()).pathname.split("/").at(-1);
  expect(coordinationId).toMatch(/^\d+$/);
  const portalPath = `/api/public/customer-visit-links/portal/requests/${coordinationId}/confirmed`;
  const customer = await openPublicPage(browser);
  // 진단 계측: 멈춘 동작이 시험 제한 시간까지 무한 대기하지 않고 어느 단계인지 보이도록 동작 대기를 30초로 제한한다.
  customer.page.setDefaultTimeout(30_000);
  let portalStep = "denied-without-session";
  const portalApi: string[] = [];
  customer.page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith("/api/public/") || url.pathname === "/api/auth/context") {
      portalApi.push(`${response.request().method()} ${url.pathname.replace(/\/[A-Za-z0-9_-]{20,}/g, "/:token")} ${response.status()}`);
    }
  });
  try {
    const denied = await customer.context.request.get(new URL(portalPath, page.url()).toString());
    expect(denied.status()).toBe(404);
    expect((await denied.json()).code).toBe("PUBLIC_LINK_NOT_FOUND");

    portalStep = "open-customer-link";
    await customer.page.goto(customerLink);
    // 인증번호는 이전 발급 뒤 61초가 지나야 다시 받을 수 있고, 수신함의 '최근 메일'은 이전(사용한) 번호일 수 있으므로
    // 10번째 시험과 같이 간격을 지키고 이전 메일 본문을 제외한 새 메일만 읽는다.
    const retryAfterMs = customerPortalCodeSentAt + 61_000 - Date.now();
    if (retryAfterMs > 0) await customer.page.waitForTimeout(retryAfterMs);
    portalStep = "send-code-click";
    await customer.page.getByRole("button", { name: "인증번호 받기" }).click();
    customerPortalCodeSentAt = Date.now();
    portalStep = "read-code-mail";
    const mail = await capturedMessage(request, "mail", CUSTOMER_EMAIL, {
      // 현행 BE 메일 본문은 한국어('…이메일 인증번호입니다.\n인증번호 123456')다. 동의 시험(privacy-consent.spec)과 같이 6자리 숫자 메일을 찾고 한국어·영어 본문을 모두 읽는다.
      match: /\d{6}/,
      excludeBody: customerPortalPreviousMailBody,
    });
    customerPortalPreviousMailBody = mail.body;
    const code =
      mail.body.match(/인증번호\s*(\d{6})/)?.[1] ?? mail.body.match(/verification code:\s*(\d{6})/i)?.[1];
    if (!code) throw new Error("격리 수신함에 합성 고객 인증번호가 없습니다.");
    portalStep = "enter-code";
    await customer.page.getByLabel("인증번호").fill(code);
    portalStep = "verify-click";
    await customer.page.getByRole("button", { name: "내 방문 요청 확인하기" }).click();
    portalStep = "portal-link-click";
    await customer.page.getByRole("link", { name: "내 방문 요청 모아보기" }).click();
    portalStep = "find-request-card";
    const requestCard = customer.page.getByRole("listitem").filter({ hasText: `방문 요청 #${coordinationId}` });
    const confirmed = customer.page.waitForResponse((response) =>
      response.request().method() === "GET" && new URL(response.url()).pathname === portalPath
    );
    portalStep = "confirmed-link-click";
    await requestCard.getByRole("link", { name: "확정 일정 확인" }).click();
    portalStep = "confirmed-response";
    const viewed = await confirmed;
    expect(viewed.status()).toBe(200);
    expect(viewed.headers()["cache-control"]).toContain("no-store");
    await expect(customer.page.getByRole("heading", { name: "확정 방문 일정" })).toBeVisible();
    await expect(customer.page.getByRole("list", { name: "확정된 방문 목록" })).toContainText(
      "서울특별시 종로구 시험로 1",
    );
    console.log("SAIRO-EVIDENCE L04 confirmed customer portal rejects missing session and serves verified schedule");
  } catch (error) {
    // 진단 계측: 합성 데이터만 남기고 원래 오류를 그대로 다시 던진다.
    try {
      const alerts = (await customer.page.getByRole("alert").allInnerTexts()).slice(0, 3)
        .map((text) => text.replace(/\s+/g, " ").slice(0, 120));
      const text = (await customer.page.locator("main").first().innerText({ timeout: 5_000 }))
        .replace(/[\w.+-]+@[\w.-]+\.\w+/g, "[email]").replace(/\s+/g, " ").slice(0, 300);
      const panel = (await customer.page.locator("div.rounded-control").filter({ hasText: "내 방문 요청 확인" })
        .first().innerText({ timeout: 5_000 }).catch(() => "(panel not found)"))
        .replace(/[\w.+-]+@[\w.-]+\.\w+/g, "[email]").replace(/\s+/g, " ").slice(0, 400);
      console.log("SAIRO-EVIDENCE L04 portal-failure " + JSON.stringify({
        step: portalStep, path: "/" + new URL(customer.page.url()).pathname.split("/")[1],
        alerts, text, panel, api: portalApi.slice(-20), hasCodeMail: customerPortalPreviousMailBody !== "",
      }));
    } catch { /* 진단 수집 실패는 원래 오류를 가리지 않는다. */ }
    throw error;
  } finally {
    await customer.context.close();
  }
});''',
        "선택·경쟁 신청의 최종 운영 상태",
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("frontend", type=Path)
    parser.add_argument("fe_sha")
    options = parser.parse_args()
    root = options.frontend.resolve()
    actual_sha = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
    if not re.fullmatch(r"[0-9a-f]{40}", options.fe_sha) or options.fe_sha != actual_sha:
        parser.error("지정한 FE 전체 SHA와 실제 체크아웃을 대조해야 합니다.")

    spec = root / "e2e-real" / "core-flow.spec.ts"
    test_file = root / "e2e-real" / "l04-visit-positive.spec.ts"
    test_file.write_text(make_spec(spec.read_text(encoding="utf-8")), encoding="utf-8")
    source = (root / "scripts" / "launch-trial-real-ci.sh").read_text(encoding="utf-8")
    grep = "|".join(CASES)
    source = replace_once(
        source,
        'export E2E_RUNTIME_DIR="$private_dir/fixtures"',
        'export E2E_JOURNEY_WORLD="$private_dir/journey-world.json"\nexport E2E_RUNTIME_DIR="$private_dir/fixtures"\n'
        '# L04는 운영 기본값(비회원 선택 동의 기능 꺼짐)으로 검증한다. 격리 BE의 local 기본값(켜짐)은 정보주체 키 없이 403을 돌려 이메일 인증 버튼을 숨긴다.\n'
        'export SAIRO_PRIVACY_GUEST_CONSENT_ENABLED=false',
        "무과금 사무소 준비 파일",
    )
    verify = '''def has_marker($prefix):
  any(.. | objects | .stdout[]?.text? | strings; startswith($prefix));
.stats.expected == 9 and .stats.unexpected == 0 and .stats.flaky == 0 and .stats.skipped == 0
  and has_marker("SAIRO-EVIDENCE L04 synthetic OWNER and AGENT in same office")
  and has_marker("SAIRO-EVIDENCE L04 customer submission ")
  and has_marker("SAIRO-EVIDENCE L04 approver selected one request; selected confirmed, competing closed")
  and has_marker("SAIRO-EVIDENCE L04 confirmed customer portal rejects missing session and serves verified schedule")'''
    source = replace_once(
        source,
        '# DB 규칙이 상태를 이유로 거절한 409의 이유 문장만 낸다',
        'if ((status == 0)); then\n'
        '  [[ -s "$E2E_JOURNEY_WORLD" ]] || { echo "무과금 사무소 준비 결과가 없습니다." >&2; exit 1; }\n'
        '  run_browser_specs e2e-real/l04-visit-positive.spec.ts --grep '
        + shlex.quote(grep) + ' || status=$?\n'
        '  if ((status == 0)) && ! jq -e ' + shlex.quote(verify) + ' "$private_dir/playwright.json" >/dev/null; then\n'
        '    echo "L04 9건과 회원 역할·고지 버전·방문 확정·고객 포털의 실행 증거가 필요합니다." >&2\n'
        '    status=1\n'
        '  fi\n'
        'fi\n\n# DB 규칙이 상태를 이유로 거절한 409의 이유 문장만 낸다',
        "정상 방문 시험 이후 기존 무과금 원장 검사",
    )
    (root / "scripts" / "l04-visit-positive-ci.sh").write_text(source, encoding="utf-8")
    print(f"FE {actual_sha}: 기존 core-flow에서 무과금 L04 양성 {len(CASES)}개 시나리오 준비")


if __name__ == "__main__":
    main()
