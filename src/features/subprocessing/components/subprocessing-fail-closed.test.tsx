// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { MOCK_ACTIVE_CONTEXT, resetMockAuthState, setMockAuthContext } from "@/mocks/handlers/auth";
import {
  getMockSubprocessing,
  resetMockSubprocessing,
  setMockSubprocessing,
} from "@/mocks/handlers/subprocessing-consent";
import { server, startMockServer } from "@/mocks/server";
import { PROCESSING_OUTSOURCING_BODY } from "@/shared/legal/documents/processing-outsourcing";
import { renderOffice } from "@/shared/testing/office-render";
import { subprocessingKeys } from "../hooks/subprocessing-queries";
import { SUBPROCESSING_COPY as COPY } from "../model/copy";
import { SubprocessingBanner } from "./subprocessing-banner";
import { SubprocessingConsentScreen } from "./subprocessing-consent-screen";
import { SubprocessingLinkCard } from "./subprocessing-link-card";

const STATUS_URL = "/api/offices/current/subprocessing-consent";
const COMPANY_URL = "/api/public/company-info";
const REQUIRED = "시험용 필수 문구";
const OPTIONAL = "시험용 선택 문구";

const COMPANY = {
  versionNo: 1,
  publishedAt: null,
  businessName: "시험 운영사",
  representativeName: null,
  businessNumber: null,
  address: null,
  contactPhone: null,
  ecommerceNotice: null,
  supportEmail: null,
  privacyContact: null,
  privacyRequestPath: null,
  links: [],
};

const DOCUMENTS = {
  noticeVersion: "1.1",
  noticeBody: "처리위탁 안내 원문",
  noticeEffectiveAt: "2026-12-22T00:00:00+09:00",
  providerListVersion: "1.1",
  providerListBody: "수탁사 목록 원문",
  providerListEffectiveAt: "2026-12-22T00:00:00+09:00",
};

function purpose(requirement: string, label: string, state = "NOT_CONSENTED") {
  return {
    purposeCode: requirement === "REQUIRED" ? "SERVICE_INFRA" : "CUSTOMER_EMAIL_VERIFICATION",
    requirement,
    label,
    state,
    effective: state === "CONSENTED",
  };
}

/** 화면에 꼭 필요한 값만 있는 응답. 해시·이행 기간·방침 설정값은 일부러 넣지 않는다. */
function status(patch: Record<string, unknown> = {}) {
  return {
    enabled: true,
    open: true,
    restricted: false,
    canManage: true,
    current: DOCUMENTS,
    copy: { version: "C3", status: "INTERNAL_CONFIRMED" },
    purposes: [purpose("REQUIRED", REQUIRED), purpose("OPTIONAL", OPTIONAL)],
    ...patch,
  };
}

let posts: unknown[] = [];

function serve(body: unknown) {
  server.use(
    http.get(STATUS_URL, () => HttpResponse.json(body as Record<string, unknown>)),
    http.post(STATUS_URL, async ({ request }) => {
      posts.push(await request.json());
      return HttpResponse.json({ changed: true, status: body });
    }),
  );
}

function renderScreen(role: "OWNER" | "AGENT" = "OWNER") {
  setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role });
  return renderOffice(<SubprocessingConsentScreen />, { role });
}

const submitButton = () =>
  screen.findByRole<HTMLButtonElement>("button", { name: COPY.consentSubmit });
const requiredBox = () => screen.findByRole<HTMLInputElement>("checkbox", { name: REQUIRED });

async function expectConsentBlocked() {
  expect((await submitButton()).disabled).toBe(true);
  for (const box of screen.queryAllByRole<HTMLInputElement>("checkbox")) {
    expect(box.disabled).toBe(true);
  }
  await userEvent.click(await submitButton());
  expect(posts).toEqual([]);
}

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  posts = [];
  server.resetHandlers();
  resetMockSubprocessing();
  resetMockAuthState();
});
afterAll(() => stopServer());

describe("동의할 내용이 온전하지 않으면 동의할 수 없다", () => {
  it.each([
    ["안내 본문이 빔", { noticeBody: " " }],
    ["수탁사 목록 본문이 빔", { providerListBody: "" }],
    ["안내 버전이 빔", { noticeVersion: "" }],
    ["수탁사 목록 버전이 빔", { providerListVersion: " " }],
    ["안내 시행 날짜가 없음", { noticeEffectiveAt: null }],
    ["수탁사 목록 시행 날짜를 읽을 수 없음", { providerListEffectiveAt: "날짜 아님" }],
    ["모르는 자리가 남음", { noticeBody: "보관 기간 {보관 기간}" }],
    ["이름 없는 자리가 남음", { noticeBody: "보관 기간 {}" }],
    ["###으로 비워 둔 자리가 남음", { providerListBody: "수탁자 ### 주식회사" }],
  ])("%s", async (_name, patch) => {
    serve(status({ current: { ...DOCUMENTS, ...patch } }));
    renderScreen();
    expect(await screen.findByText(COPY.documentsIncomplete)).not.toBeNull();
    await expectConsentBlocked();
  });

  it.each([
    ["문구 버전이 빔", { copy: { version: "", status: "INTERNAL_CONFIRMED" } }],
    ["필수 문구가 빔", { purposes: [purpose("REQUIRED", " "), purpose("OPTIONAL", OPTIONAL)] }],
    ["문구에 자리가 남음", { purposes: [purpose("REQUIRED", "{업무}에 동의합니다")] }],
    ["문구에 ### 자리가 남음", { purposes: [purpose("REQUIRED", "### 재위탁에 동의합니다")] }],
    ["항목 코드가 빔", { purposes: [{ ...purpose("REQUIRED", REQUIRED), purposeCode: " " }] }],
    [
      "필수와 선택의 항목 코드가 겹침",
      {
        purposes: [
          purpose("REQUIRED", REQUIRED),
          { ...purpose("OPTIONAL", OPTIONAL), purposeCode: "SERVICE_INFRA" },
        ],
      },
    ],
    ["필수 항목을 받지 못함", { purposes: [purpose("OPTIONAL", OPTIONAL)] }],
  ])("%s", async (_name, patch) => {
    serve(status(patch));
    renderScreen();
    expect(await screen.findByText(COPY.documentsIncomplete)).not.toBeNull();
    await expectConsentBlocked();
  });

  it("체크 문구에 운영사 상호 자리가 남으면 회사 정보를 다시 받게 하지 않고 불완전한 문구로 알린다", async () => {
    serve(status({ purposes: [purpose("REQUIRED", "{운영사 상호}의 재위탁에 동의합니다")] }));
    server.use(http.get(COMPANY_URL, () => HttpResponse.json(COMPANY)));
    renderScreen();
    expect(await screen.findByText(COPY.documentsIncomplete)).not.toBeNull();
    expect(screen.queryByText(COPY.companyFailed)).toBeNull();
    await expectConsentBlocked();
  });

  it("동의 항목을 하나도 받지 못한 응답을 모두 동의한 것으로 보이지 않는다", async () => {
    serve(status({ purposes: [] }));
    renderScreen();
    await expectConsentBlocked();
    expect(screen.queryByText("모든 항목에 동의했습니다.")).toBeNull();
  });

  it("빠진 자리는 중괄호 대신 무엇을 확인해야 하는지 적는다", async () => {
    serve(status({ current: { ...DOCUMENTS, noticeBody: "보관 기간 {보관 기간}" } }));
    renderScreen();
    expect(await screen.findByText("보관 기간 [보관 기간 확인 필요]")).not.toBeNull();
  });

  it("이미 동의한 항목의 철회는 문서가 온전하지 않아도 막지 않는다", async () => {
    serve(
      status({
        current: { ...DOCUMENTS, noticeBody: "" },
        purposes: [purpose("REQUIRED", REQUIRED, "CONSENTED"), purpose("OPTIONAL", OPTIONAL)],
      }),
    );
    renderScreen();
    const withdraw = await screen.findByRole<HTMLButtonElement>("button", {
      name: "필수 재위탁 동의 철회",
    });
    expect(withdraw.disabled).toBe(false);
  });
});

describe("운영사 상호가 필요한 본문", () => {
  const withName = status({ current: { ...DOCUMENTS, noticeBody: "{운영사 상호}에 위탁합니다." } });

  it("회사 정보를 불러오는 동안과 실패한 뒤에는 막고, 다시 불러오면 채운 본문으로 동의한다", async () => {
    const user = userEvent.setup();
    let isUp = false;
    serve(withName);
    server.use(
      http.get(COMPANY_URL, async () => {
        await delay(50);
        return isUp ? HttpResponse.json(COMPANY) : mockErrors.server();
      }),
    );
    renderScreen();
    expect(await screen.findByText(COPY.companyLoading)).not.toBeNull();
    await expectConsentBlocked();
    expect(await screen.findByText(COPY.companyFailed)).not.toBeNull();
    await expectConsentBlocked();
    isUp = true;
    await user.click(screen.getByRole("button", { name: COPY.reload }));
    expect(await screen.findByText("시험 운영사에 위탁합니다.")).not.toBeNull();
    await user.click(await requiredBox());
    await user.click(await submitButton());
    await waitFor(() => expect(posts).toHaveLength(1));
  });

  it("상호를 읽은 뒤 재조회가 실패하면 이전 원문과 선택을 동의에 쓰지 않는다", async () => {
    const user = userEvent.setup();
    serve(withName);
    let failing = false;
    server.use(
      http.get(COMPANY_URL, () => (failing ? mockErrors.server() : HttpResponse.json(COMPANY))),
    );
    const view = renderScreen();
    await screen.findByText("시험 운영사에 위탁합니다.");
    await user.click(await requiredBox());
    expect((await requiredBox()).checked).toBe(true);
    failing = true;
    await view.queryClient.refetchQueries({ queryKey: ["billing", "company-info"] });
    await screen.findByText(COPY.companyFailed);
    expect(screen.queryByText("시험 운영사에 위탁합니다.")).toBeNull();
    await expectConsentBlocked();
    failing = false;
    await user.click(screen.getByRole("button", { name: COPY.reload }));
    await screen.findByText("시험 운영사에 위탁합니다.");
    expect((await requiredBox()).checked).toBe(false);
    expect(posts).toHaveLength(0);
  });
  it("회사 정보에 상호가 없으면 막는다", async () => {
    serve(withName);
    server.use(http.get(COMPANY_URL, () => HttpResponse.json({ ...COMPANY, businessName: null })));
    renderScreen();
    expect(await screen.findByText(COPY.companyFailed)).not.toBeNull();
    await expectConsentBlocked();
  });

  it("실제 게시 원문은 회사 정보가 있으면 빈 자리 없이 동의할 수 있다", async () => {
    const split = PROCESSING_OUTSOURCING_BODY.lastIndexOf("### 수탁사 목록");
    serve(
      status({
        current: {
          ...DOCUMENTS,
          noticeBody: PROCESSING_OUTSOURCING_BODY.slice(0, split),
          providerListBody: PROCESSING_OUTSOURCING_BODY.slice(split),
        },
      }),
    );
    server.use(http.get(COMPANY_URL, () => HttpResponse.json(COMPANY)));
    renderScreen();
    await waitFor(async () => expect((await requiredBox()).disabled).toBe(false));
    const notice = screen.getByRole("region", { name: "처리위탁 안내 본문" });
    expect(notice.textContent).toContain("대한민국 밖에서 처리될 수 있습니다");
    expect(notice.textContent).not.toMatch(/[{}]|확인 필요\]/);
    // 번호가 있는 조항은 번호 목록으로, 수탁사 이름은 행 제목으로 읽힌다.
    expect(notice.querySelectorAll("ol").length).toBeGreaterThan(0);
    const list = screen.getByRole("region", { name: "수탁사 목록 본문" });
    expect(within(list).getAllByRole("rowheader", { name: "Cloudflare" }).length).toBe(2);
    expect(notice.className).not.toMatch(/overflow-y|max-h/);
  });
});

describe("보고 고른 내용과 보낼 내용", () => {
  it.each([
    ["버전", { noticeVersion: "1.2" }],
    ["버전은 같고 본문만", { providerListBody: "바뀐 수탁사 목록 원문" }],
  ])("고른 뒤 %s 바뀌면 이전 선택을 버리고 다시 고르게 한다", async (_name, patch) => {
    const user = userEvent.setup();
    serve(status());
    const view = renderScreen();
    await user.click(await requiredBox());
    serve(status({ current: { ...DOCUMENTS, ...patch } }));
    await view.queryClient.refetchQueries({ queryKey: subprocessingKeys.status });
    expect(await screen.findByText(COPY.conflict)).not.toBeNull();
    expect((await requiredBox()).checked).toBe(false);
    await user.click(await submitButton());
    expect(await screen.findByText(COPY.consentNothing)).not.toBeNull();
    expect(posts).toEqual([]);
  });

  it("문서가 바뀌었다가 처음 내용으로 돌아와도 이전 선택이 되살아나지 않는다", async () => {
    const user = userEvent.setup();
    serve(status());
    const view = renderScreen();
    await user.click(await requiredBox());
    serve(status({ current: { ...DOCUMENTS, noticeBody: "잠시 바뀐 안내 원문" } }));
    await view.queryClient.refetchQueries({ queryKey: subprocessingKeys.status });
    expect(await screen.findByText("잠시 바뀐 안내 원문")).not.toBeNull();
    serve(status());
    await view.queryClient.refetchQueries({ queryKey: subprocessingKeys.status });
    expect(await screen.findByText(DOCUMENTS.noticeBody)).not.toBeNull();
    expect((await requiredBox()).checked).toBe(false);
    expect(screen.getByText(COPY.conflict)).not.toBeNull();
    await user.click(await submitButton());
    expect(await screen.findByText(COPY.consentNothing)).not.toBeNull();
    expect(posts).toEqual([]);
  });

  it("캐시에 있던 문서를 보이며 최신 상태를 확인하는 동안에는 보내지 않는다", async () => {
    const user = userEvent.setup();
    serve(status());
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    const home = renderOffice(<SubprocessingBanner />, { role: "OWNER" });
    await screen.findByText(COPY.bannerRequiredTitle);
    home.unmount();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(STATUS_URL, async () => {
        await gate;
        return HttpResponse.json(status());
      }),
    );
    renderOffice(<SubprocessingConsentScreen />, { role: "OWNER", queryClient: home.queryClient });
    await user.click(await requiredBox());
    expect((await submitButton()).disabled).toBe(true);
    expect(screen.getByText(COPY.checkingLatest)).not.toBeNull();
    release();
    await waitFor(async () => expect((await submitButton()).disabled).toBe(false));
    await user.click(await submitButton());
    await waitFor(() =>
      expect(posts).toEqual([
        {
          noticeVersion: "1.1",
          providerListVersion: "1.1",
          copyVersion: "C3",
          purposeCodes: ["SERVICE_INFRA"],
        },
      ]),
    );
  });

  it("철회 전에 보낸 상태 조회가 늦게 와도 철회한 상태를 덮지 않는다", async () => {
    const user = userEvent.setup();
    const consented = status({ purposes: [purpose("REQUIRED", REQUIRED, "CONSENTED")] });
    const withdrawn = status({ purposes: [purpose("REQUIRED", REQUIRED, "WITHDRAWN")] });
    serve(consented);
    const view = renderScreen();
    await user.click(await screen.findByRole("button", { name: "필수 재위탁 동의 철회" }));
    server.use(
      http.get(STATUS_URL, async () => {
        await delay(200);
        return HttpResponse.json(consented);
      }),
      http.post(`${STATUS_URL}/withdrawals`, () =>
        HttpResponse.json({ changed: true, status: withdrawn }),
      ),
    );
    void view.queryClient.refetchQueries({ queryKey: subprocessingKeys.status });
    await user.click(screen.getByRole("button", { name: COPY.withdrawRequiredConfirm }));
    expect(await screen.findByText("철회함")).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.getByText("철회함")).not.toBeNull();
    expect(screen.queryByText("동의함")).toBeNull();
  });
});

describe("조회 실패는 동의한 상태나 빈 목록으로 보이지 않는다", () => {
  const consented = status({
    purposes: [
      purpose("REQUIRED", REQUIRED, "CONSENTED"),
      purpose("OPTIONAL", OPTIONAL, "CONSENTED"),
    ],
  });

  it("동의함을 보인 뒤 다시 조회가 실패하면 예전 상태를 지우고 다시 시도하게 한다", async () => {
    serve(consented);
    const view = renderScreen();
    expect(await screen.findAllByText("동의함")).toHaveLength(2);
    server.use(http.get(STATUS_URL, () => mockErrors.server()));
    await view.queryClient.refetchQueries({ queryKey: subprocessingKeys.status });
    expect(await screen.findByText("문제가 발생했습니다")).not.toBeNull();
    expect(screen.queryByText("동의함")).toBeNull();
    expect(screen.getByRole("button", { name: "다시 시도" })).not.toBeNull();
  });

  it("홈에서 대표의 조회가 실패하면 알 수 없다고 알리고 다시 확인하면 사라진다", async () => {
    const user = userEvent.setup();
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    server.use(http.get(STATUS_URL, () => mockErrors.server()));
    const view = renderOffice(<SubprocessingBanner />, { role: "OWNER" });
    expect(await screen.findByText(COPY.statusUnknown)).not.toBeNull();
    serve(consented);
    await user.click(screen.getByRole("button", { name: COPY.statusRecheck }));
    await waitFor(() =>
      expect(view.queryClient.getQueryState(subprocessingKeys.status)?.status).toBe("success"),
    );
    await waitFor(() => expect(screen.queryByText(COPY.statusUnknown)).toBeNull());
    expect(view.container.textContent).toBe("");
  });

  it("홈에서 직원의 조회가 실패하면 할 수 있는 일이 없으므로 알리지 않는다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "AGENT" });
    server.use(http.get(STATUS_URL, () => mockErrors.server()));
    const view = renderOffice(<SubprocessingBanner />, { role: "AGENT" });
    await waitFor(() =>
      expect(view.queryClient.getQueryState(subprocessingKeys.status)?.status).toBe("error"),
    );
    expect(view.container.textContent).toBe("");
  });

  it("사무소 정보에서는 조회가 실패해도 철회하러 가는 링크를 남긴다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    server.use(http.get(STATUS_URL, () => mockErrors.server()));
    renderOffice(<SubprocessingLinkCard />, { role: "OWNER" });
    expect(await screen.findByText(COPY.statusUnknown)).not.toBeNull();
    expect(screen.getByRole("link", { name: "재위탁 동의" })).not.toBeNull();
  });

  it("서버가 열어 주지 않은 사무소에는 조회가 끝나도 링크를 보이지 않는다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    server.use(http.get(STATUS_URL, () => errorResponse(403, "FORBIDDEN", "권한 없음")));
    const view = renderOffice(<SubprocessingLinkCard />, { role: "OWNER" });
    await waitFor(() =>
      expect(view.queryClient.getQueryState(subprocessingKeys.status)?.status).toBe("error"),
    );
    expect(view.container.textContent).toBe("");
  });

  it("이력 조회가 실패하면 이력이 없다고 하지 않는다", async () => {
    serve(status());
    server.use(http.get(`${STATUS_URL}/events`, () => mockErrors.server()));
    renderScreen();
    expect(await screen.findByText(COPY.historyError)).not.toBeNull();
    expect(screen.queryByText(COPY.historyEmpty)).toBeNull();
  });
});

describe("요약은 지금 막혀 있는지를 서버 값대로 적는다", () => {
  const BLOCKED = /지금 새 고객 정보 저장과 새 방문 링크 발송을 할 수 없습니다/;
  const NOT_BLOCKED = /지금은 필수 동의가 없어도 .* 막혀 있지 않습니다/;

  it.each([
    ["막혀 있으면 막혔다고", { restricted: true }, BLOCKED, NOT_BLOCKED],
    ["막혀 있지 않으면 막히지 않았다고", { restricted: false }, NOT_BLOCKED, BLOCKED],
  ])("%s 적는다", async (_name, patch, shown, hidden) => {
    serve(status(patch));
    renderScreen();
    const summary = await screen.findByRole("region", { name: "쉽게 보는 요약" });
    expect(summary.textContent).toMatch(shown);
    expect(summary.textContent).not.toMatch(hidden);
    expect(summary.textContent).toContain("아래 문서는 대표가 동의하지 않거나 철회하면");
  });

  it.each([
    ["이미 동의한 사무소", { purposes: [purpose("REQUIRED", REQUIRED, "CONSENTED")] }],
    ["제한 여부를 받지 못한 응답", { restricted: undefined }],
  ])("%s에는 문서가 정한 내용만 적는다", async (_name, patch) => {
    serve(status(patch));
    renderScreen();
    const summary = await screen.findByRole("region", { name: "쉽게 보는 요약" });
    expect(summary.textContent).not.toMatch(BLOCKED);
    expect(summary.textContent).not.toMatch(NOT_BLOCKED);
  });
});

describe("역할과 응답 호환", () => {
  it("대표가 이미 동의했으면 직원에게 대표가 동의해야 한다고 하지 않는다", async () => {
    serve(status({ canManage: false, purposes: [purpose("REQUIRED", REQUIRED, "CONSENTED")] }));
    renderScreen("AGENT");
    expect(await screen.findByText(COPY.staffConsented)).not.toBeNull();
    expect(screen.queryByText(COPY.ownerOnly)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("다시 동의가 필요한 상태를 직원에게 동의한 것으로 보이지 않는다", async () => {
    serve(
      status({
        canManage: false,
        purposes: [purpose("REQUIRED", REQUIRED, "RECONSENT_REQUIRED")],
      }),
    );
    renderScreen("AGENT");
    expect(await screen.findByText(COPY.ownerOnly)).not.toBeNull();
  });

  it("해시·이행 기간·이력 번호·내부 번호가 없는 응답으로도 동의와 이력이 동작한다", async () => {
    const user = userEvent.setup();
    serve(status());
    server.use(
      http.get(`${STATUS_URL}/events`, () =>
        HttpResponse.json({
          items: [
            {
              requirementType: "REQUIRED",
              eventType: "CONSENT",
              noticeVersion: "1.1",
              providerListVersion: "1.1",
              copyVersion: "C3",
              recordedAt: "2026-12-22T10:00:00+09:00",
            },
          ],
        }),
      ),
    );
    renderScreen();
    const table = await screen.findByRole("table", { name: COPY.historyCard });
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    await user.click(await requiredBox());
    await user.click(await submitButton());
    await waitFor(() => expect(posts).toHaveLength(1));
  });

  it("쓰지 않는 서버 값은 화면 캐시에 남기지 않는다", async () => {
    setMockSubprocessing({ enabled: true, postGracePolicy: "UNDECIDED" });
    const view = renderScreen();
    await screen.findByText(COPY.statusCard);
    const cached = JSON.stringify(view.queryClient.getQueryData(subprocessingKeys.status));
    expect(cached).not.toMatch(/Sha256|postGracePolicy|graceEndsOn|effectiveOn/);
    expect(getMockSubprocessing().events).toHaveLength(0);
  });

  it("선택 철회 확인에 철회하면 달라지는 점을 적는다", async () => {
    const user = userEvent.setup();
    serve(
      status({
        purposes: [
          purpose("REQUIRED", REQUIRED, "CONSENTED"),
          purpose("OPTIONAL", OPTIONAL, "CONSENTED"),
        ],
      }),
    );
    renderScreen();
    await user.click(await screen.findByRole("button", { name: "선택 재위탁 동의 철회" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(COPY.withdrawOptionalEffect)).not.toBeNull();
  });
});
