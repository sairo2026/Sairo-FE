// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { MOCK_ACTIVE_CONTEXT, resetMockAuthState, setMockAuthContext } from "@/mocks/handlers/auth";
import {
  getMockSubprocessing,
  resetMockSubprocessing,
  setMockSubprocessing,
} from "@/mocks/handlers/subprocessing-consent";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import type { QueryClient } from "@tanstack/react-query";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import { subprocessingKeys } from "../hooks/subprocessing-queries";
import { REQUIRED_WITHDRAWAL_NOTICE } from "../model/copy";
import {
  ALLOWED_TASKS_TITLE,
  DEFAULT_ALLOWED_TASKS,
  RESTRICTION_HEADLINE,
} from "../model/restriction";
import { SubprocessingBanner } from "./subprocessing-banner";
import { SubprocessingConsentScreen } from "./subprocessing-consent-screen";
import { SubprocessingLinkCard } from "./subprocessing-link-card";

const STATUS_URL = "/api/offices/current/subprocessing-consent";
const REQUIRED_LABEL = "시험용 필수 체크 문구";
const OPTIONAL_LABEL = "시험용 선택 체크 문구";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockSubprocessing();
  resetMockAuthState();
  vi.useRealTimers();
});

afterAll(() => stopServer());

function actAs(role: "OWNER" | "AGENT" | "DEPUTY") {
  setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role });
  setMockSubprocessing({ enabled: true });
  return role;
}

function isStatusSettled(client: QueryClient) {
  const state = client.getQueryState(subprocessingKeys.status);
  return state !== undefined && state.status !== "pending" && state.fetchStatus === "idle";
}

function getQueryData(client: QueryClient) {
  return client.getQueryData<SubprocessingStatus>(subprocessingKeys.status);
}

function renderScreen(role: "OWNER" | "AGENT" | "DEPUTY" = "OWNER") {
  actAs(role);
  return renderOffice(<SubprocessingConsentScreen />, { role });
}

describe("재위탁 동의 화면: 서버가 닫아 둔 경우", () => {
  it("enabled=false면 제목·설명·동의 안내 없이 없는 화면과 같은 안내만 보인다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    renderOffice(<SubprocessingConsentScreen />, { role: "OWNER" });
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
    expect(screen.queryByText("재위탁 동의")).toBeNull();
    expect(screen.queryByText(/지금은 동의를 받지 않습니다/)).toBeNull();
    expect(screen.queryByRole("button", { name: "선택한 항목에 동의" })).toBeNull();
    expect(screen.queryByText(REQUIRED_LABEL)).toBeNull();
  });

  it.each([404, 403])("서버가 %s를 돌려주면 같은 안내만 보인다", async (status) => {
    server.use(http.get(STATUS_URL, () => errorResponse(status, "RESOURCE_NOT_FOUND", "없음")));
    renderOffice(<SubprocessingConsentScreen />, { role: "OWNER" });
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
    expect(screen.queryByText("재위탁 동의")).toBeNull();
  });

  it("확인이 끝나기 전에는 제목을 그리지 않는다", async () => {
    actAs("OWNER");
    renderOffice(<SubprocessingConsentScreen />, { role: "OWNER" });
    expect(screen.queryByText("재위탁 동의")).toBeNull();
    expect(await screen.findByText("재위탁 동의")).not.toBeNull();
  });
});

describe("재위탁 동의 화면: 대표", () => {
  it("서버 문서 본문과 문구만 보이고 아무 항목도 미리 선택되지 않는다", async () => {
    renderScreen();
    expect(await screen.findByText(/시험용 처리위탁 안내 본문/)).not.toBeNull();
    expect(screen.getByText("시험용 수탁사 목록 본문")).not.toBeNull();
    const required = screen.getByRole("checkbox", { name: REQUIRED_LABEL });
    const optional = screen.getByRole("checkbox", { name: OPTIONAL_LABEL });
    expect((required as HTMLInputElement).checked).toBe(false);
    expect((optional as HTMLInputElement).checked).toBe(false);
    expect((optional as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("후보 문구(미확정)")).not.toBeNull();
    expect(document.body.textContent).not.toContain("법률 검토 완료");
  });

  it("내부 확정이어도 법률 검토 완료로 표시하지 않는다", async () => {
    setMockSubprocessing({ copyStatus: "INTERNAL_CONFIRMED" });
    renderScreen();
    expect(await screen.findByText("내부 확정")).not.toBeNull();
    expect(screen.getByText(/법률 검토 완료를 뜻하지 않습니다/)).not.toBeNull();
  });

  it("필수만 체크하면 필수만 기록하고 서버가 준 세 버전을 그대로 보낸다", async () => {
    const user = userEvent.setup();
    setMockSubprocessing({ noticeVersion: "N7", providerListVersion: "P9", copyVersion: "C-X" });
    renderScreen();
    await user.click(await screen.findByRole("checkbox", { name: REQUIRED_LABEL }));
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    expect(await screen.findByText("동의를 기록했습니다.")).not.toBeNull();
    // 모의 서버는 세 버전이 현재와 다르면 409를 돌려주므로 기록됐다면 GET이 준 값을 그대로 보낸 것이다.
    const events = getMockSubprocessing().events;
    expect(events.map((event) => event.purposeCode)).toEqual(["SERVICE_INFRA"]);
    expect(events[0]).toMatchObject({
      noticeVersion: "N7",
      providerListVersion: "P9",
      copyVersion: "C-X",
    });
  });

  it("필수와 선택을 함께 체크하면 한 요청으로 둘 다 기록한다", async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole("checkbox", { name: REQUIRED_LABEL }));
    expect(
      (screen.getByRole("checkbox", { name: OPTIONAL_LABEL }) as HTMLInputElement).disabled,
    ).toBe(false);
    await user.click(screen.getByRole("checkbox", { name: OPTIONAL_LABEL }));
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    expect(await screen.findByText("동의를 기록했습니다.")).not.toBeNull();
    expect(
      getMockSubprocessing()
        .events.map((event) => event.purposeCode)
        .sort(),
    ).toEqual(["CUSTOMER_EMAIL_VERIFICATION", "SERVICE_INFRA"]);
  });

  it("아무것도 고르지 않고 동의하면 안내하고 요청하지 않는다", async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole("button", { name: "선택한 항목에 동의" }));
    expect(await screen.findByText("동의할 항목을 선택해 주세요.")).not.toBeNull();
    expect(getMockSubprocessing().events).toHaveLength(0);
  });

  it("필수를 체크했다가 풀면 이미 체크한 선택은 보내지 않는다", async () => {
    const user = userEvent.setup();
    renderScreen();
    await screen.findByRole("checkbox", { name: REQUIRED_LABEL });
    await user.click(screen.getByRole("checkbox", { name: REQUIRED_LABEL }));
    await user.click(screen.getByRole("checkbox", { name: OPTIONAL_LABEL }));
    await user.click(screen.getByRole("checkbox", { name: REQUIRED_LABEL }));
    expect(
      (screen.getByRole("checkbox", { name: OPTIONAL_LABEL }) as HTMLInputElement).checked,
    ).toBe(false);
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    expect(await screen.findByText("동의할 항목을 선택해 주세요.")).not.toBeNull();
  });

  it("필수를 풀면 선택 체크도 지워져 필수를 다시 체크해도 되살아나지 않는다", async () => {
    const user = userEvent.setup();
    renderScreen();
    await screen.findByRole("checkbox", { name: REQUIRED_LABEL });
    await user.click(screen.getByRole("checkbox", { name: REQUIRED_LABEL }));
    await user.click(screen.getByRole("checkbox", { name: OPTIONAL_LABEL }));
    await user.click(screen.getByRole("checkbox", { name: REQUIRED_LABEL }));
    await user.click(screen.getByRole("checkbox", { name: REQUIRED_LABEL }));
    expect(
      (screen.getByRole("checkbox", { name: OPTIONAL_LABEL }) as HTMLInputElement).checked,
    ).toBe(false);
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    expect(await screen.findByText("동의를 기록했습니다.")).not.toBeNull();
    expect(getMockSubprocessing().events.map((event) => event.purposeCode)).toEqual([
      "SERVICE_INFRA",
    ]);
  });

  it("open=false면 동의 버튼을 쓸 수 없다", async () => {
    setMockSubprocessing({ open: false });
    renderScreen();
    expect(await screen.findByText(/지금은 동의를 받을 수 없는 상태/)).not.toBeNull();
    const button = screen.getByRole("button", { name: "선택한 항목에 동의" });
    expect(button.hasAttribute("disabled")).toBe(true);
  });

  it("버전 충돌이면 다시 불러와 체크를 비우고 안내한다", async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole("checkbox", { name: REQUIRED_LABEL }));
    setMockSubprocessing({ noticeVersion: "N2" });
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    expect(await screen.findByText(/동의 문서나 문구가 바뀌었습니다/)).not.toBeNull();
    await waitFor(() =>
      expect(
        (screen.getByRole("checkbox", { name: REQUIRED_LABEL }) as HTMLInputElement).checked,
      ).toBe(false),
    );
    expect(screen.getByText("버전 N2", { exact: false })).not.toBeNull();
    expect(getMockSubprocessing().events).toHaveLength(0);
  });

  it("FEATURE_NOT_OPEN이면 지금은 동의를 받지 않는다고 안내한다", async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole("checkbox", { name: REQUIRED_LABEL }));
    server.use(http.post(STATUS_URL, () => errorResponse(403, "FEATURE_NOT_OPEN", "닫힘")));
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    expect(await screen.findByText("지금은 동의를 받지 않습니다.")).not.toBeNull();
  });

  it("필수 철회 확인에 정해진 문구와 자료 내보내기·해지 링크를 보여 준다", async () => {
    const user = userEvent.setup();
    setMockSubprocessing({ events: [], restrictionActive: true });
    renderScreen();
    await user.click(await screen.findByRole("checkbox", { name: REQUIRED_LABEL }));
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    await screen.findByText("동의를 기록했습니다.");
    // 동의하면 서버가 제한을 푼다.
    expect(screen.queryByText(RESTRICTION_HEADLINE)).toBeNull();
    await user.click(await screen.findByRole("button", { name: "필수 재위탁 동의 철회" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(REQUIRED_WITHDRAWAL_NOTICE)).not.toBeNull();
    expect(within(dialog).getByRole("link", { name: "자료 내보내기" }).getAttribute("href")).toBe(
      "/exports",
    );
    expect(within(dialog).getByRole("link", { name: "구독 해지" }).getAttribute("href")).toBe(
      "/billing",
    );
    await user.click(within(dialog).getByRole("button", { name: "필수 동의 철회" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("철회를 기록했습니다.")).not.toBeNull();
    // 철회 뒤에는 정해진 문구가 남고, 서버가 제한 중이라고 다시 알려 주면 제한 안내와 허용 업무 목록이 나온다.
    expect(screen.getByText(REQUIRED_WITHDRAWAL_NOTICE)).not.toBeNull();
    expect(await screen.findByText(RESTRICTION_HEADLINE)).not.toBeNull();
    expect(screen.getByText("기존 링크로 받은 고객·승인자 응답")).not.toBeNull();
    expect(document.body.textContent).not.toContain("추가 비용");
  });

  it("선택 철회는 가벼운 확인만 하고 필수 철회 문구를 보이지 않는다", async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole("checkbox", { name: REQUIRED_LABEL }));
    await user.click(screen.getByRole("checkbox", { name: OPTIONAL_LABEL }));
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    await screen.findByText("동의를 기록했습니다.");
    await user.click(await screen.findByRole("button", { name: "선택 재위탁 동의 철회" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(REQUIRED_WITHDRAWAL_NOTICE)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "선택 동의 철회" }));
    expect(await screen.findByText("철회를 기록했습니다.")).not.toBeNull();
    expect(getMockSubprocessing().events[0]?.eventType).toBe("WITHDRAWAL");
  });

  it("이력을 최신순으로 누가·언제·어떤 버전으로 보여 준다", async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole("checkbox", { name: REQUIRED_LABEL }));
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    const table = await screen.findByRole("table", { name: "동의·철회 이력" });
    expect(within(table).getByText("시험 대표")).not.toBeNull();
    expect(within(table).getByText(/안내 N1 · 수탁사 목록 P1 · 문구 TEST-COPY-1/)).not.toBeNull();
    expect(within(table).getByText("2026-12-12 10:00")).not.toBeNull();
  });
});

describe("재위탁 동의 화면: 서버가 알려 준 제한(restricted)", () => {
  it("restricted=true면 제한 사실·허용 업무를 보이고 동의 버튼도 있으며 시행일·이행 기간 문장은 쓰지 않는다", async () => {
    setMockSubprocessing({
      restrictionActive: true,
      effectiveOn: "2026-12-10",
      graceEndsOn: "2027-03-31",
      graceActive: true,
      postGracePolicy: "RESTRICT_NEW_CUSTOMER_DATA_WRITES",
    });
    renderScreen();
    expect(await screen.findByText(RESTRICTION_HEADLINE)).not.toBeNull();
    expect(document.body.textContent).not.toMatch(/시행일|이행 기간/);
    expect(screen.getByText(ALLOWED_TASKS_TITLE)).not.toBeNull();
    for (const task of DEFAULT_ALLOWED_TASKS) expect(screen.getByText(task)).not.toBeNull();
    expect(screen.getByRole("button", { name: "선택한 항목에 동의" })).not.toBeNull();
    // 제한 안내와 겹치는 종료 뒤 방침 설정값 문장은 붙이지 않는다.
    expect(document.body.textContent).not.toContain("방침 설정값");
  });

  it("restricted=false면 필수 동의가 없어도 제한이라는 말도 허용 업무 목록도 쓰지 않는다", async () => {
    setMockSubprocessing({
      restrictionActive: false,
      effectiveOn: "2026-12-10",
      graceEndsOn: "2027-03-31",
      graceActive: true,
    });
    renderScreen();
    expect(await screen.findByText("동의 상태")).not.toBeNull();
    expect(screen.queryByText(RESTRICTION_HEADLINE)).toBeNull();
    expect(screen.queryByText(ALLOWED_TASKS_TITLE)).toBeNull();
    expect(screen.queryByText(/시행일/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/제한(됩니다|될 수|중)/);
  });

  it("서버가 restricted를 내려 주지 않는 옛 응답은 제한 아님으로 본다", async () => {
    server.use(
      http.get(STATUS_URL, () =>
        HttpResponse.json({
          enabled: true,
          open: true,
          canManage: true,
          current: null,
          copy: { version: "C", status: "INTERNAL_CONFIRMED" },
          purposes: [],
        }),
      ),
    );
    renderScreen();
    expect(await screen.findByText("동의 상태")).not.toBeNull();
    expect(screen.queryByText(RESTRICTION_HEADLINE)).toBeNull();
  });

  it("대표가 필수 동의를 기록하면 제한 안내가 사라진다", async () => {
    const user = userEvent.setup();
    setMockSubprocessing({ restrictionActive: true });
    renderScreen();
    expect(await screen.findByText(RESTRICTION_HEADLINE)).not.toBeNull();
    await user.click(screen.getByRole("checkbox", { name: REQUIRED_LABEL }));
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    expect(await screen.findByText("동의를 기록했습니다.")).not.toBeNull();
    expect(screen.queryByText(RESTRICTION_HEADLINE)).toBeNull();
  });

  it.each(["AGENT", "DEPUTY"] as const)(
    "restricted=true여도 %s는 대표가 동의해야 합니다만 보고 제한 사유·날짜·허용 업무와 동의 수단은 보지 못한다",
    async (role) => {
      setMockSubprocessing({ restrictionActive: true });
      renderScreen(role);
      expect(await screen.findByText("대표가 동의해야 합니다")).not.toBeNull();
      expect(screen.getAllByText("대표가 동의해야 합니다")).toHaveLength(1);
      expect(screen.queryByText(RESTRICTION_HEADLINE)).toBeNull();
      expect(screen.queryByText(ALLOWED_TASKS_TITLE)).toBeNull();
      expect(screen.queryByText(/시행일|제한되었습니다/)).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(screen.queryByRole("link")).toBeNull();
    },
  );
});

describe("재위탁 동의 화면: 이행 기간 문장은 쓰지 않는다", () => {
  it("서버가 종료일을 내려 줘도 이행 기간·방침 설정값 문장을 보이지 않는다", async () => {
    setMockSubprocessing({
      graceEndsOn: "2026-12-31",
      graceActive: true,
      postGracePolicy: "UNDECIDED",
    });
    renderScreen();
    expect(await screen.findByText("동의 상태")).not.toBeNull();
    expect(document.body.textContent).not.toMatch(/이행 기간|방침은 아직|방침 설정값/);
  });
});

describe("재위탁 동의 화면: 기능이 꺼졌거나 시행 대기 중인 제한", () => {
  it("기능 꺼짐(enabled=false)이고 제한 중이면 열리지 않았다는 안내만 보이고 동의 수단은 없다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    setMockSubprocessing({ enabled: false, open: false, restrictionActive: true });
    renderOffice(<SubprocessingConsentScreen />, { role: "OWNER" });
    expect(
      await screen.findByText("아직 열리지 않은 기능이라 고객정보 저장이 제한됩니다."),
    ).not.toBeNull();
    expect(screen.getByText(ALLOWED_TASKS_TITLE)).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText("동의하기")).toBeNull();
    expect(document.body.textContent).not.toMatch(/이행 기간|시행일/);
  });

  it("기능 꺼짐이어도 제한 중이 아니면 없는 화면과 같다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    setMockSubprocessing({ enabled: false, restrictionActive: false });
    renderOffice(<SubprocessingConsentScreen />, { role: "OWNER" });
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
  });

  it("시행 대기(enabled=true, open=false)이고 제한 중이면 대기 안내만 보이고 동의 버튼은 없다", async () => {
    setMockSubprocessing({ open: false, restrictionActive: true });
    renderScreen();
    expect(
      await screen.findByText("재위탁 동의는 시행 대기 중이라 고객정보 저장이 제한됩니다."),
    ).not.toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it.each(["AGENT", "DEPUTY"] as const)(
    "%s도 시행 대기·기능 꺼짐 안내를 같이 보고 동의 수단은 보지 못한다",
    async (role) => {
      setMockSubprocessing({ open: false, restrictionActive: true });
      renderScreen(role);
      expect(
        await screen.findByText("재위탁 동의는 시행 대기 중이라 고객정보 저장이 제한됩니다."),
      ).not.toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
    },
  );

  it("구성원(대표 아님)의 홈에는 기능 꺼짐·시행 대기 배너를 띄우지 않는다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "AGENT" });
    setMockSubprocessing({ enabled: false, open: false, restrictionActive: true });
    const view = renderOffice(<SubprocessingBanner />, { role: "AGENT" });
    await waitFor(() => expect(isStatusSettled(view.queryClient)).toBe(true));
    expect(view.container.textContent).toBe("");
  });

  it("대표 홈 배너도 동의 링크 없이 같은 안내만 보인다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    setMockSubprocessing({ enabled: false, open: false, restrictionActive: true });
    renderOffice(<SubprocessingBanner />, { role: "OWNER" });
    expect(
      await screen.findByText("아직 열리지 않은 기능이라 고객정보 저장이 제한됩니다."),
    ).not.toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("재위탁 동의 화면: 대표가 아닌 구성원", () => {
  it.each(["AGENT", "DEPUTY"] as const)("%s는 대표가 동의해야 한다는 안내만 본다", async (role) => {
    renderScreen(role);
    expect(await screen.findByText("대표가 동의해야 합니다")).not.toBeNull();
    expect(screen.queryByText(/시험용 처리위탁 안내 본문/)).toBeNull();
    expect(screen.queryByText("동의 상태")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("제한 상태에서도 쓸 수 있는 업무")).toBeNull();
    expect(screen.queryByRole("table", { name: "동의·철회 이력" })).toBeNull();
  });
});

describe("철회 확인 연타", () => {
  it("처리 중에는 확인을 여러 번 눌러도 철회 요청을 한 번만 보낸다", async () => {
    const user = userEvent.setup();
    renderScreen();
    await user.click(await screen.findByRole("checkbox", { name: REQUIRED_LABEL }));
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    await screen.findByText("동의를 기록했습니다.");
    let calls = 0;
    server.use(
      http.post(`${STATUS_URL}/withdrawals`, async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 300));
        return errorResponse(409, "VERSION_CONFLICT", "충돌");
      }),
    );
    await user.click(await screen.findByRole("button", { name: "필수 재위탁 동의 철회" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "필수 동의 철회" });
    await user.dblClick(confirm);
    await user.click(confirm);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toBe(1);
  });
});

describe("대표 홈 배너", () => {
  it("대표가 동의하지 않았으면 동의 화면으로 가는 배너를 보인다", async () => {
    actAs("OWNER");
    renderOffice(<SubprocessingBanner />, { role: "OWNER" });
    expect(await screen.findByText("재위탁 동의가 필요합니다")).not.toBeNull();
    expect(screen.getByRole("link", { name: "동의 화면으로" }).getAttribute("href")).toBe(
      "/privacy/subprocessing",
    );
  });

  it("필수와 선택이 모두 유효하면 배너를 그리지 않는다", async () => {
    const user = userEvent.setup();
    actAs("OWNER");
    const view = renderOffice(
      <>
        <SubprocessingBanner />
        <SubprocessingConsentScreen />
      </>,
      { role: "OWNER" },
    );
    await user.click(await screen.findByRole("checkbox", { name: REQUIRED_LABEL }));
    await user.click(screen.getByRole("checkbox", { name: OPTIONAL_LABEL }));
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    await screen.findByText("동의를 기록했습니다.");
    await waitFor(() => expect(screen.queryByText("재위탁 동의가 필요합니다")).toBeNull());
    view.unmount();
  });

  it("기능이 꺼져 있거나 404면 아무것도 그리지 않는다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    const closed = renderOffice(<SubprocessingBanner />, { role: "OWNER" });
    await waitFor(() => expect(closed.container.textContent).toBe(""));
    closed.unmount();
    setMockSubprocessing({ enabled: true });
    server.use(http.get(STATUS_URL, () => errorResponse(404, "RESOURCE_NOT_FOUND", "없음")));
    const missing = renderOffice(<SubprocessingBanner />, { role: "OWNER" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(missing.container.textContent).toBe("");
  });

  it("대표가 아니고 서버가 제한 중이라고 하지 않으면 조회가 끝난 뒤에도 배너가 없다", async () => {
    actAs("AGENT");
    const view = renderOffice(<SubprocessingBanner />, { role: "AGENT" });
    await waitFor(() => expect(isStatusSettled(view.queryClient)).toBe(true));
    expect(getQueryData(view.queryClient)?.restricted).toBe(false);
    expect(view.container.textContent).toBe("");
  });

  it("대표가 아니고 서버가 조회를 거절하면 조회가 끝난 뒤에도 아무것도 그리지 않는다", async () => {
    actAs("AGENT");
    server.use(http.get(STATUS_URL, () => errorResponse(403, "FORBIDDEN", "권한 없음")));
    const view = renderOffice(<SubprocessingBanner />, { role: "AGENT" });
    await waitFor(() => expect(isStatusSettled(view.queryClient)).toBe(true));
    expect(getQueryData(view.queryClient)).toBeUndefined();
    expect(view.container.textContent).toBe("");
  });

  it("restricted=true면 대표 배너에 제한 사실·허용 업무와 동의 링크가 있다", async () => {
    setMockSubprocessing({ restrictionActive: true, effectiveOn: "2026-12-10" });
    actAs("OWNER");
    renderOffice(<SubprocessingBanner />, { role: "OWNER" });
    expect(await screen.findByText(RESTRICTION_HEADLINE)).not.toBeNull();
    expect(document.body.textContent).not.toContain("시행일");
    expect(screen.getByText("자료 내보내기")).not.toBeNull();
    expect(screen.getByRole("link", { name: "동의 화면으로" }).getAttribute("href")).toBe(
      "/privacy/subprocessing",
    );
  });

  it("restricted=false인 대표 배너에는 제한이라는 말이 없다", async () => {
    setMockSubprocessing({
      restrictionActive: false,
      graceEndsOn: "2027-03-31",
      graceActive: true,
    });
    actAs("OWNER");
    renderOffice(<SubprocessingBanner />, { role: "OWNER" });
    expect(await screen.findByText("재위탁 동의가 필요합니다")).not.toBeNull();
    expect(screen.queryByText(RESTRICTION_HEADLINE)).toBeNull();
    expect(document.body.textContent).not.toMatch(/제한(됩니다|될 수|중)/);
  });

  it.each(["AGENT", "DEPUTY"] as const)(
    "restricted=true여도 %s 배너는 대표가 동의해야 합니다만 보이고 링크는 없다",
    async (role) => {
      setMockSubprocessing({ restrictionActive: true });
      actAs(role);
      const view = renderOffice(<SubprocessingBanner />, { role });
      expect(await screen.findByText("대표가 동의해야 합니다")).not.toBeNull();
      expect(view.container.textContent).toBe("대표가 동의해야 합니다");
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
    },
  );

  it("선택 동의만 없을 때는 이메일 발송 게이트가 켜져 있을 때만 안내한다", async () => {
    const user = userEvent.setup();
    actAs("OWNER");
    const first = renderOffice(<SubprocessingConsentScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("checkbox", { name: REQUIRED_LABEL }));
    await user.click(screen.getByRole("button", { name: "선택한 항목에 동의" }));
    await screen.findByText("동의를 기록했습니다.");
    first.unmount();
    const off = renderOffice(<SubprocessingBanner />, { role: "OWNER" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(off.container.textContent).toBe("");
    off.unmount();
    setMockSubprocessing({ customerEmailGateEnforced: true });
    renderOffice(<SubprocessingBanner />, { role: "OWNER" });
    expect(await screen.findByText("선택 재위탁 동의가 없습니다")).not.toBeNull();
  });
});

describe("사무소 정보의 진입 링크", () => {
  it("서버가 열어 둔 대표에게만 보인다", async () => {
    actAs("OWNER");
    renderOffice(<SubprocessingLinkCard />, { role: "OWNER" });
    expect(await screen.findByRole("link", { name: "재위탁 동의" })).not.toBeNull();
  });

  it("기능이 꺼져 있으면 보이지 않는다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
    const view = renderOffice(<SubprocessingLinkCard />, { role: "OWNER" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(view.container.textContent).toBe("");
  });
});
