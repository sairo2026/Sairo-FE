// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { launchAvailabilityFixture } from "@/mocks/handlers";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import { server, startMockServer } from "@/mocks/server";
import { LAUNCH_AVAILABILITY_QUERY_KEY } from "@/shared/components/feedback/launch-availability";
import { renderOffice } from "@/shared/testing/office-render";
import { PropertyCreateScreen } from "@/features/property/components/property-form-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/properties/new",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockPropertyState();
});

afterAll(() => stopServer());

const MANAGER_LABEL = "담당자";
const DIRECT_ENTRY = "direct-entry";

function directEntryOption() {
  return Array.from((screen.getByLabelText(MANAGER_LABEL) as HTMLSelectElement).options).find(
    (option) => option.value === DIRECT_ENTRY,
  );
}
const EMAIL_LABEL = "초대할 직원 이메일";

describe("직원 초대로 추가", () => {
  it("대표가 이메일만 입력하면 역할 없이 초대를 보내고 승인 전까지 지정할 수 없다고 안내한다", async () => {
    const user = userEvent.setup();
    let sent: { email?: string; role?: string } | undefined;
    server.use(
      http.post("/api/offices/current/memberships/invite", async ({ request }) => {
        sent = (await request.json()) as { email?: string; role?: string };
        return HttpResponse.json({
          membershipId: 61,
          status: "PENDING",
          role: "AGENT",
          officeId: 12,
          createdAt: "2026-11-01T00:00:00+09:00",
          updatedAt: "2026-11-01T00:00:00+09:00",
          version: 1,
          expiresAt: "2026-11-08T00:00:00+09:00",
        });
      }),
    );
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const manager = screen.getByLabelText(MANAGER_LABEL);
    await within(manager).findByRole("option", { name: "+ 직접 입력" });
    await user.selectOptions(manager, DIRECT_ENTRY);
    await user.type(screen.getByLabelText(EMAIL_LABEL), " new.agent@example.com ");
    await user.click(screen.getByRole("button", { name: "초대 보내기" }));
    expect(await screen.findByText(/수락하고 대표가 승인하면 담당자로 지정/)).not.toBeNull();
    expect(sent).toEqual({ email: "new.agent@example.com" });
    expect(screen.queryByLabelText(EMAIL_LABEL)).toBeNull();
    expect(screen.queryByRole("option", { name: "초대받은분" })).toBeNull();
  });

  it("이메일 형식이 틀리면 보내지 않고 서버 오류는 문구로 알린다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const manager = screen.getByLabelText(MANAGER_LABEL);
    await within(manager).findByRole("option", { name: "+ 직접 입력" });
    await user.selectOptions(manager, DIRECT_ENTRY);
    await user.type(screen.getByLabelText(EMAIL_LABEL), "not-an-email");
    await user.click(screen.getByRole("button", { name: "초대 보내기" }));
    expect(await screen.findByText("이메일 주소를 올바르게 입력해 주세요.")).not.toBeNull();

    await user.clear(screen.getByLabelText(EMAIL_LABEL));
    await user.type(screen.getByLabelText(EMAIL_LABEL), "unknown@example.com");
    await user.click(screen.getByRole("button", { name: "초대 보내기" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("같은 카카오 계정"),
    );
    const message = screen.getByRole("alert").textContent;
    expect(message).toContain("참고 이메일은 로그인 이메일로 자동 연결되지 않습니다");
    expect(message).toContain("이메일 로그인 연결하기");
    expect(message).toContain("직접 사무소 참여를 요청");
    expect(message).toContain("대표가 구성원 화면에서 승인");
    expect(message).not.toContain("unknown@example.com");
    expect(message).not.toContain("가입한 이메일이 아닙니다");
  });

  it.each([
    [
      "접수 제한",
      () => HttpResponse.json({ ...launchAvailabilityFixture, officeAdmission: false }),
    ],
    [
      "가용성 조회 실패",
      () => HttpResponse.json({ code: "INTERNAL_SERVER_ERROR" }, { status: 500 }),
    ],
  ])("%s 상태에서는 초대 옵션 없이 기존 담당자를 선택할 수 있다", async (_, response) => {
    const invite = vi.fn(() => HttpResponse.json({}));
    server.use(
      http.get("/api/public/launch-availability", response),
      http.post("/api/offices/current/memberships/invite", invite),
    );

    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });

    await screen.findByText(/직원 초대는 현재 이용할 수 없습니다/);
    const member = await screen.findByRole<HTMLOptionElement>("option", { name: "이중개" });
    expect(directEntryOption()).toBeUndefined();
    expect(screen.queryByLabelText(EMAIL_LABEL)).toBeNull();
    const manager = screen.getByLabelText<HTMLSelectElement>(MANAGER_LABEL);
    await userEvent.setup().selectOptions(manager, member.value);
    expect(manager.value).toBe(member.value);
    expect(invite).not.toHaveBeenCalled();
  });

  it.each([
    [
      "접수 종료",
      () => HttpResponse.json({ ...launchAvailabilityFixture, officeAdmission: false }),
    ],
    ["재조회 실패", () => HttpResponse.json({ code: "INTERNAL_SERVER_ERROR" }, { status: 500 })],
  ])("접수 중에서 %s로 재조회하는 동안 마우스와 Enter 제출을 막는다", async (_, response) => {
    const user = userEvent.setup();
    const invite = vi.fn(() => HttpResponse.json({}));
    server.use(http.post("/api/offices/current/memberships/invite", invite));
    const { queryClient } = renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const manager = screen.getByLabelText(MANAGER_LABEL);
    await within(manager).findByRole("option", { name: "+ 직접 입력" });
    await user.selectOptions(manager, DIRECT_ENTRY);
    const email = screen.getByLabelText(EMAIL_LABEL);
    await user.type(email, "new.agent@example.com");
    const submitButton = screen.getByRole("button", { name: "초대 보내기" });

    const releaseResponse = Promise.withResolvers<void>();
    server.use(
      http.get("/api/public/launch-availability", async () => {
        await releaseResponse.promise;
        return response();
      }),
    );
    try {
      act(() => {
        void queryClient.invalidateQueries({ queryKey: LAUNCH_AVAILABILITY_QUERY_KEY });
        expect(queryClient.getQueryState(LAUNCH_AVAILABILITY_QUERY_KEY)?.fetchStatus).toBe(
          "fetching",
        );
        fireEvent.keyDown(email, { key: "Enter" });
        fireEvent.click(submitButton);
      });
      await screen.findByText("직원 초대 가능 여부를 확인하고 있습니다.");
      expect(directEntryOption()).toBeUndefined();
      expect(screen.queryByLabelText(EMAIL_LABEL)).toBeNull();
    } finally {
      releaseResponse.resolve();
    }
    await screen.findByText(/직원 초대는 현재 이용할 수 없습니다/);
    expect(directEntryOption()).toBeUndefined();
    expect(screen.queryByLabelText(EMAIL_LABEL)).toBeNull();
    expect(invite).not.toHaveBeenCalled();
  });

  it("조회가 성공한 뒤 접수가 닫히면 서버의 403을 안내한다", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/offices/current/memberships/invite", () =>
        HttpResponse.json({ code: "FEATURE_NOT_OPEN" }, { status: 403 }),
      ),
    );
    renderOffice(<PropertyCreateScreen />, { role: "OWNER" });
    const manager = screen.getByLabelText(MANAGER_LABEL);
    await within(manager).findByRole("option", { name: "+ 직접 입력" });
    await user.selectOptions(manager, DIRECT_ENTRY);
    await user.type(screen.getByLabelText(EMAIL_LABEL), "new.agent@example.com{Enter}");
    expect(await screen.findByText("현재 직원을 초대할 수 없습니다.")).not.toBeNull();
  });

  it("대표가 아니면 직접 추가 입구를 보이지 않는다", async () => {
    renderOffice(<PropertyCreateScreen />, { role: "AGENT" });
    await screen.findByRole("option", { name: "이중개" });
    expect(directEntryOption()).toBeUndefined();
  });

  it("읽기 전용 상태에서는 초대 옵션이 없다", async () => {
    renderOffice(<PropertyCreateScreen />, { role: "OWNER", isReadOnly: true });
    expect(directEntryOption()).toBeUndefined();
  });
});
