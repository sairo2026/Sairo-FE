// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { migrationState, resetMigrationState } from "@/mocks/handlers/migration";
import { resetSupportState, supportState } from "@/mocks/handlers/migration-support";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { setStepUpHandler } from "@/shared/api/auth-events";
import { renderOffice } from "@/shared/testing/office-render";
import { ExportsScreen } from "./exports-screen";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  setStepUpHandler(null);
  server.resetHandlers();
  resetMigrationState();
  resetSupportState();
  resetMockWorkFeatures();
});

afterAll(() => stopServer());

const LAST_RUN = {
  exportId: 901,
  status: "COMPLETED",
  tables: ["CUSTOMER"],
  scheduledFor: "2026-11-01T03:17:00+09:00",
  completedAt: "2026-11-01T03:19:00+09:00",
  fileExpiresAt: "2026-11-02T03:17:00+09:00",
  failureReason: null,
  downloadable: true,
  retryable: false,
};

function saveSchedule(overrides: Partial<typeof supportState.schedule> = {}) {
  supportState.schedule = {
    saved: true,
    enabled: true,
    frequency: "MONTHLY",
    tables: ["CUSTOMER"],
    nextRunAt: "2026-12-01T03:17:00+09:00",
    scheduledByMembershipId: 1,
    stoppedReason: null,
    version: 3,
    lastRun: null,
    ...overrides,
  };
}

/** 저장 버튼이 두 번 누름을 막는 시간(300ms)이 지나야 같은 버튼을 다시 누를 수 있다. */
function waitDoubleClickGuard() {
  return new Promise((resolve) => setTimeout(resolve, 350));
}

async function openPanel() {
  renderOffice(<ExportsScreen />, { role: "OWNER" });
  const panel = await screen.findByRole("region", { name: "정기 내보내기" });
  await within(panel).findByText("예약 상태");
  return within(panel);
}

describe("정기 내보내기 노출", () => {
  it.each<Record<string, boolean>>([
    { exportSummary: true },
    { exportSummary: true, exportSchedule: false },
  ])("기능 값이 %o이면 정기 내보내기만 숨긴다", async (features) => {
    setMockWorkFeatures(features);
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    const overview = await screen.findByRole("region", { name: "내보내기 현황" });
    expect(within(overview).queryByText(/정기/)).toBeNull();
    expect(screen.queryByRole("heading", { name: "정기 내보내기" })).toBeNull();
  });

  it("요약 기능 이름이 없거나 꺼져 있으면 요약을 부르지 않고 지금 화면을 그대로 둔다", async () => {
    setMockWorkFeatures({ exportSchedule: true });
    let calls = 0;
    server.use(
      http.get("/api/exports/summary", () => {
        calls += 1;
        return HttpResponse.json({ lastCompletedAt: null, inProgress: 0 });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "내려받기 주소 받기" }));
    await screen.findByRole("link", { name: "파일 내려받기" });
    expect(calls).toBe(0);
    expect(screen.queryByRole("heading", { name: "내보내기 현황" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "정기 내보내기" })).toBeNull();
  });

  it("직원에게는 보이지 않고 예약을 묻지도 않는다", async () => {
    migrationState.callerRole = "AGENT";
    let calls = 0;
    server.use(
      http.get("/api/exports/schedule", () => {
        calls += 1;
        return mockErrors.forbidden();
      }),
    );
    renderOffice(<ExportsScreen />, { role: "AGENT" });
    await screen.findByRole("heading", { name: "내보내기 현황" });
    expect(screen.queryByRole("heading", { name: "정기 내보내기" })).toBeNull();
    expect(calls).toBe(0);
  });

  it("예약을 불러오지 못해도 직접 내보내기는 쓸 수 있다", async () => {
    server.use(http.get("/api/exports/schedule", () => mockErrors.server()));
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    const panel = await screen.findByRole("region", { name: "정기 내보내기" });
    expect(await within(panel).findByRole("button", { name: "다시 시도" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "내보내기 만들기" })).not.toBeNull();
  });
});

describe("정기 내보내기 예약", () => {
  it("대표가 주기와 표를 정해 예약하고 보관·알림·본인 확인 규칙을 본다", async () => {
    const user = userEvent.setup();
    const panel = await openPanel();
    expect(panel.getByText(/24시간만 보관합니다/).textContent).toContain("메일은 보내지 않습니다");
    expect(panel.getByText(/대표만 예약할 수 있습니다/).textContent).toContain("본인 확인");
    expect(panel.getByText("예약하지 않음")).not.toBeNull();
    await user.click(panel.getByRole("button", { name: "정기 내보내기 예약" }));
    await user.click(panel.getByRole("button", { name: "예약 저장" }));
    expect(panel.getByText("내보낼 표를 하나 이상 선택해 주세요.")).not.toBeNull();
    await user.click(panel.getByRole("radio", { name: /분기 첫날/ }));
    await user.click(panel.getByRole("checkbox", { name: "매물" }));
    await waitDoubleClickGuard();
    await user.click(panel.getByRole("button", { name: "예약 저장" }));
    expect(await panel.findByText("정기 내보내기를 예약했습니다.")).not.toBeNull();
    expect(panel.getByText("2027-01-01 03:17")).not.toBeNull();
    expect(supportState.schedule).toMatchObject({ frequency: "QUARTERLY", tables: ["PROPERTY"] });
  });

  it("처음 저장할 때는 If-Match를 보내지 않고 바꿀 때는 받은 버전을 보낸다", async () => {
    const sent: Array<string | null> = [];
    server.use(
      http.put("/api/exports/schedule", ({ request }) => {
        sent.push(request.headers.get("If-Match"));
        return undefined;
      }),
    );
    const user = userEvent.setup();
    const panel = await openPanel();
    await user.click(panel.getByRole("button", { name: "정기 내보내기 예약" }));
    await user.click(panel.getByRole("checkbox", { name: "고객" }));
    await user.click(panel.getByRole("button", { name: "예약 저장" }));
    await user.click(await panel.findByRole("button", { name: "예약 바꾸기" }));
    await user.click(panel.getByRole("button", { name: "예약 저장" }));
    await waitFor(() => expect(sent).toEqual([null, "1"]));
  });

  it("본인 확인을 마치지 않으면 저장하지 않았다고 알리고 고른 내용을 남긴다", async () => {
    supportState.stepUpValid = false;
    setStepUpHandler(() => Promise.resolve(false));
    const user = userEvent.setup();
    const panel = await openPanel();
    await user.click(panel.getByRole("button", { name: "정기 내보내기 예약" }));
    await user.click(panel.getByRole("checkbox", { name: "고객" }));
    await user.click(panel.getByRole("button", { name: "예약 저장" }));
    expect(await panel.findByText(/본인 확인을 마치지 않아 예약을 저장하지/)).not.toBeNull();
    expect((panel.getByRole("checkbox", { name: "고객" }) as HTMLInputElement).checked).toBe(true);
    expect(supportState.schedule.saved).toBe(false);
  });

  it("다른 곳에서 바뀌었으면 최신 예약을 보여주고 다시 저장할 수 있다", async () => {
    saveSchedule();
    const user = userEvent.setup();
    const panel = await openPanel();
    supportState.schedule = { ...supportState.schedule, frequency: "QUARTERLY", version: 4 };
    await user.click(panel.getByRole("button", { name: "예약 바꾸기" }));
    await user.click(panel.getByRole("button", { name: "예약 저장" }));
    expect(await panel.findByText(/다른 곳에서 예약이 바뀌어/)).not.toBeNull();
    expect(await panel.findByText(/켜짐 · 분기 첫날/)).not.toBeNull();
    await waitFor(() =>
      expect(panel.getByRole("button", { name: "예약 저장" }).getAttribute("aria-busy")).toBeNull(),
    );
    await waitDoubleClickGuard();
    await user.click(panel.getByRole("button", { name: "예약 저장" }));
    expect(await panel.findByText("정기 내보내기를 예약했습니다.")).not.toBeNull();
    expect(supportState.schedule.version).toBe(5);
  });

  it("저장 응답이 끊기면 실패로 단정하지 않는다", async () => {
    saveSchedule();
    server.use(http.put("/api/exports/schedule", () => HttpResponse.error()));
    const user = userEvent.setup();
    const panel = await openPanel();
    await user.click(panel.getByRole("button", { name: "예약 바꾸기" }));
    await user.click(panel.getByRole("button", { name: "예약 저장" }));
    expect(await panel.findByText(/저장됐는지 확인하지 못했습니다/)).not.toBeNull();
  });

  it("본인 확인 없이 예약을 멈출 수 있다", async () => {
    saveSchedule();
    supportState.stepUpValid = false;
    const user = userEvent.setup();
    const panel = await openPanel();
    await user.click(panel.getByRole("button", { name: "예약 멈추기" }));
    const dialog = await screen.findByRole("dialog", { name: "정기 내보내기를 멈출까요?" });
    await user.click(within(dialog).getByRole("button", { name: "예약 멈추기" }));
    expect(await panel.findByText("정기 내보내기를 멈췄습니다.")).not.toBeNull();
    expect(panel.getByText("대표가 멈췄습니다.")).not.toBeNull();
    expect(panel.getByRole("button", { name: "다시 예약" })).not.toBeNull();
  });

  it("이용이 제한된 사무소에서는 예약을 바꿀 수 없고 멈출 수는 있다", async () => {
    saveSchedule();
    renderOffice(<ExportsScreen />, {
      role: "OWNER",
      isReadOnly: true,
      context: { accessCondition: "PAYMENT_OVERDUE" },
    });
    const change = await screen.findByRole("button", { name: "예약 바꾸기" });
    expect(change.getAttribute("aria-disabled")).toBe("true");
    expect(
      screen.getByRole("button", { name: "예약 멈추기" }).getAttribute("aria-disabled"),
    ).toBeNull();
  });
});

describe("지난 정기 실행", () => {
  it("정기 파일은 받기를 눌렀을 때만 본인 확인을 거친다", async () => {
    saveSchedule({ lastRun: LAST_RUN });
    const first = supportState.exports[0];
    if (first) first.scheduled = true;
    supportState.stepUpValid = false;
    let prompts = 0;
    setStepUpHandler(() => {
      prompts += 1;
      supportState.stepUpValid = true;
      return Promise.resolve(true);
    });
    const user = userEvent.setup();
    const panel = await openPanel();
    await user.click(panel.getByRole("button", { name: "파일 받기" }));
    const receive = await screen.findByRole("button", { name: "본인 확인하고 받기" });
    expect(prompts).toBe(0);
    await user.click(receive);
    expect(await screen.findByRole("link", { name: "파일 내려받기" })).not.toBeNull();
    expect(prompts).toBe(1);
  });

  it("직접 만든 파일은 본인 확인 없이 받는다", async () => {
    supportState.stepUpValid = false;
    const user = userEvent.setup();
    await openPanel();
    await user.click(await screen.findByRole("button", { name: "내려받기 주소 받기" }));
    expect(await screen.findByRole("link", { name: "파일 내려받기" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "본인 확인하고 받기" })).toBeNull();
  });

  it("기한을 놓쳤으면 같은 표로 새 내보내기를 만든다", async () => {
    saveSchedule({ lastRun: { ...LAST_RUN, tables: ["CUSTOMER", "TASK"], downloadable: false } });
    const user = userEvent.setup();
    const panel = await openPanel();
    expect(panel.getByText(/보관 기간이 지나 파일이 삭제되었습니다/)).not.toBeNull();
    expect(panel.queryByRole("button", { name: "파일 받기" })).toBeNull();
    await user.click(panel.getByRole("button", { name: "같은 표로 다시 만들기" }));
    expect(await screen.findByText(/내보내기를 만들고 있습니다/)).not.toBeNull();
    expect(supportState.exports[0]).toMatchObject({
      scope: "TABLES",
      tables: ["CUSTOMER", "TASK"],
      status: "PENDING",
    });
  });

  it("실패했으면 이유를 보여주고 그 실행을 다시 만든다", async () => {
    const reason = "내보내기 파일을 만들지 못했습니다.";
    const first = supportState.exports[0];
    if (first) Object.assign(first, { status: "FAILED", failureReason: reason, scheduled: true });
    saveSchedule({
      lastRun: {
        ...LAST_RUN,
        status: "FAILED",
        completedAt: null,
        failureReason: reason,
        downloadable: false,
        retryable: true,
      },
    });
    const user = userEvent.setup();
    const panel = await openPanel();
    expect(panel.getByText(reason)).not.toBeNull();
    await user.click(panel.getByRole("button", { name: "같은 표로 다시 만들기" }));
    expect(await screen.findByText(/내보내기를 만들고 있습니다/)).not.toBeNull();
    expect(first?.retriedAs).toBe(supportState.exports[0]?.exportId);
  });
});
