// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { MOCK_ACTIVE_CONTEXT, resetMockAuthState, setMockAuthContext } from "@/mocks/handlers/auth";
import { buildMockMember, resetMockOfficeState, setMockOfficeState } from "@/mocks/handlers/office";
import {
  buildMockAccountNotification,
  buildMockInvitation,
  getMockOfficeExtraState,
  resetMockOfficeExtraState,
  setMockOfficeExtra,
} from "@/mocks/handlers/office-extra";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { coOwnersKey } from "../hooks/use-co-owners";
import { MemberDetailScreen } from "./member-detail-screen";
import { MemberRequestsScreen } from "./member-requests-screen";
import { MembersScreen } from "./members-screen";
import { MembershipStatusScreen } from "./membership-screens";
import { OfficeInfoScreen } from "./office-info-screen";
import { OfficeEvidenceScreen } from "./office-evidence-screen";
import { OfficeReviewScreen } from "./office-review-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/members",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOfficeState();
  resetMockOfficeExtraState();
  resetMockAuthState();
});

afterAll(() => stopServer());

describe("상태 화면의 받은 알림", () => {
  it("거절 알림을 보여주고 확인하면 읽음으로 바꾼다", async () => {
    setMockOfficeExtra({ notifications: [buildMockAccountNotification()] });
    const user = userEvent.setup();
    renderOffice(<MembershipStatusScreen />);
    const list = await screen.findByRole("list", { name: "받은 알림 목록" });
    expect(within(list).getByText("참여 결과")).not.toBeNull();
    expect(within(list).getByText("사무소 참여 요청이 거절되었습니다.")).not.toBeNull();
    await user.click(within(list).getByRole("button", { name: "참여 결과 알림 확인" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "참여 결과 알림 확인" })).toBeNull(),
    );
    expect(getMockOfficeExtraState().notifications[0]?.read).toBe(true);
  });

  it("알림이 없거나 기능이 없는 서버면 영역을 그리지 않는다", async () => {
    server.use(http.get("/api/me/notifications", () => mockErrors.notFound()));
    renderOffice(<MembershipStatusScreen />);
    expect(await screen.findByText("진행 중인 참여 요청이나 초대가 없습니다.")).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "받은 알림" })).toBeNull();
    expect(screen.queryByRole("button", { name: "알림 다시 불러오기" })).toBeNull();
  });

  it("심사 화면은 본인 알림이 없는 서버에서만 알림을 보내지 않는다고 안내한다", async () => {
    setMockOfficeState({
      registration: {
        registrationId: 31,
        status: "PENDING_REVIEW",
        currentRevisionNo: 1,
        entityType: "INDIVIDUAL",
      },
    });
    setMockOfficeExtra({ notifications: [buildMockAccountNotification()] });
    const { unmount } = renderOffice(<OfficeReviewScreen />);
    await screen.findByRole("list", { name: "받은 알림 목록" });
    expect(screen.getByText(/심사 결과는 이 화면에 표시됩니다/)).not.toBeNull();
    expect(screen.queryByText(/따로 알림을 보내지는 않습니다/)).toBeNull();
    unmount();
    server.use(http.get("/api/me/notifications", () => mockErrors.notFound()));
    renderOffice(<OfficeReviewScreen />);
    expect(await screen.findByText(/따로 알림을 보내지는 않습니다/)).not.toBeNull();
  });
});

describe("고객에게 보이는 연락처", () => {
  it("값을 주지 않는 서버에서는 영역이 없다", async () => {
    renderOffice(<OfficeInfoScreen />, { role: "OWNER" });
    await screen.findByText("사이로 공인중개사사무소");
    expect(screen.queryByText("고객에게 보이는 연락처")).toBeNull();
  });

  it("대표 번호가 보인다고 알리고 업무 연락처를 정하면 그 번호로 바뀐다", async () => {
    setMockOfficeExtra({ businessContactPhone: null });
    const user = userEvent.setup();
    renderOffice(<OfficeInfoScreen />, { role: "OWNER" });
    expect(await screen.findByText(/고객에게 대표 번호가 보입니다/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "업무 연락처 정하기" }));
    await user.click(screen.getByRole("button", { name: "업무 연락처 저장" }));
    expect(screen.getByText("연락처는 숫자 7~15자리로 입력해 주세요.")).not.toBeNull();
    await user.type(screen.getByLabelText("업무 연락처"), "0212345678");
    await user.click(screen.getByRole("button", { name: "업무 연락처 저장" }));
    expect(await screen.findByText("업무 연락처를 저장했습니다.")).not.toBeNull();
    await waitFor(() => expect(screen.queryByText(/고객에게 대표 번호가 보입니다/)).toBeNull());
    expect(getMockOfficeExtraState().businessContactPhone?.replace(/\D/g, "")).toBe("0212345678");
  });

  it("보조원에게는 대표 번호를 보이지 않고 바꾸는 단추도 없다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "DEPUTY" });
    setMockOfficeExtra({ businessContactPhone: null });
    renderOffice(<OfficeInfoScreen />, { role: "DEPUTY" });
    expect(await screen.findByText("대표 번호 (번호는 표시하지 않습니다)")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "업무 연락처 정하기" })).toBeNull();
  });
});

describe("보낸 초대", () => {
  it("가입 여부를 단정하지 않는 문구로 접수를 알리고 목록에 더한다", async () => {
    setMockOfficeExtra({ invitationsEnabled: true });
    const user = userEvent.setup();
    renderOffice(<MemberRequestsScreen />, { role: "OWNER" });
    await user.type(await screen.findByLabelText("초대할 이메일"), "new@example.com");
    await user.click(screen.getByRole("button", { name: "초대 보내기" }));
    expect(
      await screen.findByText(/초대를 접수했습니다. 상대가 사이로에서 인증한 이메일이면/),
    ).not.toBeNull();
    const list = await screen.findByRole("list", { name: "보낸 초대 목록" });
    expect(within(list).getByText("new@example.com")).not.toBeNull();
    expect(within(list).getByText("수락 전")).not.toBeNull();
  });

  it("초대를 취소하면 상태가 바뀌고 다시 누를 수 없다", async () => {
    setMockOfficeExtra({ invitationsEnabled: true, invitations: [buildMockInvitation()] });
    const user = userEvent.setup();
    renderOffice(<MemberRequestsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "staff@example.com 초대 취소" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "초대 취소" }));
    expect(await screen.findByText("취소됨")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "staff@example.com 초대 취소" })).toBeNull();
  });

  it("목록이 없는 서버에서는 영역을 그리지 않는다", async () => {
    setMockOfficeExtra({ invitationsEnabled: false, invitations: [buildMockInvitation()] });
    renderOffice(<MemberRequestsScreen />, { role: "OWNER" });
    await screen.findByText("승인을 기다리는 참여 요청이나 초대가 없습니다.");
    expect(screen.queryByText("보낸 초대")).toBeNull();
  });

  it("20건이 넘으면 서버가 준 위치부터 이어서 불러온다", async () => {
    setMockOfficeExtra({
      invitationsEnabled: true,
      invitations: Array.from({ length: 21 }, (_, index) =>
        buildMockInvitation({ invitationId: index + 1, email: `staff${index + 1}@example.com` }),
      ),
    });
    const user = userEvent.setup();
    renderOffice(<MemberRequestsScreen />, { role: "OWNER" });
    const list = await screen.findByRole("list", { name: "보낸 초대 목록" });
    expect(within(list).queryByText("staff1@example.com")).toBeNull();
    await user.click(screen.getByRole("button", { name: "이전 초대 더 보기" }));
    expect(await within(list).findByText("staff1@example.com")).not.toBeNull();
    expect(within(list).getAllByRole("listitem")).toHaveLength(21);
  });

  it("서버가 이메일 칸의 안내를 주면 그 문구를 그대로 보여준다", async () => {
    server.use(
      http.post("/api/offices/current/memberships/invite", () =>
        HttpResponse.json(
          {
            code: "RESOURCE_NOT_FOUND",
            message: "대상을 찾을 수 없습니다.",
            fieldErrors: [
              { field: "email", code: "NOT_FOUND", message: "이 주소로 초대할 수 없습니다." },
            ],
          },
          { status: 404 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<MemberRequestsScreen />, { role: "OWNER" });
    await user.type(await screen.findByLabelText("초대할 이메일"), "new@example.com");
    await user.click(screen.getByRole("button", { name: "초대 보내기" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "이 주소로 초대할 수 없습니다.",
    );
  });
});

describe("공동 대표", () => {
  it("기능이 꺼져 있으면 대표에게도 보이지 않는다", async () => {
    renderOffice(<MembersScreen />, { role: "OWNER" });
    await screen.findByText("이중개");
    expect(screen.queryByText("공동 대표")).toBeNull();
  });

  it("권한을 고르지 않으면 막고 지정한 뒤 정지할 수 있다", async () => {
    setMockOfficeExtra({ coOwners: { enabled: true, myPermissions: [], items: [] } });
    const user = userEvent.setup();
    renderOffice(<MembersScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "공동 대표 지정" }));
    const dialog = screen.getByRole("dialog", { name: "공동 대표 지정" });
    await user.selectOptions(await within(dialog).findByLabelText("직원"), "2");
    await user.click(within(dialog).getByRole("button", { name: "지정" }));
    expect(within(dialog).getByText("맡길 권한을 하나 이상 선택해 주세요.")).not.toBeNull();
    await user.click(within(dialog).getByRole("checkbox", { name: "구성원 관리" }));
    await user.click(within(dialog).getByRole("button", { name: "지정" }));
    const list = await screen.findByRole("list", { name: "공동 대표 목록" });
    expect(within(list).getByText("이중개")).not.toBeNull();
    await user.click(within(list).getByRole("button", { name: "이중개 권한 정지" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "권한 정지" }));
    expect(await screen.findByText("공동 대표 권한을 정지했습니다.")).not.toBeNull();
    expect(getMockOfficeExtraState().coOwners.items[0]?.status).toBe("SUSPENDED");
  });

  it("구성원 관리를 맡은 직원은 참여 요청 화면을 열고 공동 대표를 지정할 수는 없다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "AGENT" });
    setMockOfficeExtra({ coOwners: { enabled: true, myPermissions: ["STAFF"], items: [] } });
    const { unmount } = renderOffice(<MembersScreen />, { role: "AGENT" });
    expect(await screen.findByRole("tab", { name: "고용명부" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "참여 요청·초대" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "공동 대표 지정" })).toBeNull();
    unmount();
    renderOffice(<MemberRequestsScreen />, { role: "AGENT" });
    expect(await screen.findByRole("button", { name: "초대 보내기" })).not.toBeNull();
  });

  it("권한을 확인하지 못한 직원에게는 관리 화면을 열지 않는다", async () => {
    server.use(http.get("/api/offices/current/co-owners", () => mockErrors.server()));
    setMockOfficeState({ members: [buildMockMember({ membershipId: 2, displayName: "이중개" })] });
    renderOffice(<MembersScreen />, { role: "AGENT" });
    await screen.findByText("이중개");
    expect(screen.queryByRole("tab", { name: "고용명부" })).toBeNull();
    expect(await screen.findByRole("button", { name: "권한 다시 확인" })).not.toBeNull();
  });

  it("받아 둔 권한이 있어도 다시 확인하지 못하면 맡은 화면을 닫고 확인되면 다시 연다", async () => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "AGENT" });
    setMockOfficeExtra({
      coOwners: { enabled: true, myPermissions: ["STAFF", "CONSENT"], items: [] },
    });
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<MembersScreen />, { role: "AGENT" });
    await screen.findByRole("tab", { name: "고용명부" });
    expect(screen.getByRole("link", { name: "재위탁 동의" })).not.toBeNull();
    server.use(http.get("/api/offices/current/co-owners", () => mockErrors.server()));
    await act(() => queryClient.invalidateQueries({ queryKey: coOwnersKey }));
    const retry = await screen.findByRole("button", { name: "권한 다시 확인" });
    expect(screen.queryByRole("tab", { name: "고용명부" })).toBeNull();
    expect(screen.queryByRole("link", { name: "참여 요청·초대" })).toBeNull();
    expect(screen.queryByRole("link", { name: "재위탁 동의" })).toBeNull();
    server.resetHandlers();
    await user.click(retry);
    expect(await screen.findByRole("tab", { name: "고용명부" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "권한 다시 확인" })).toBeNull();
  });

  it.each([
    ["참여 요청", <MemberRequestsScreen key="requests" />, "초대 보내기"],
    ["구성원 상세", <MemberDetailScreen key="detail" membershipId={2} />, "접근 정지"],
  ])("%s 화면도 권한을 다시 확인하지 못하면 닫는다", async (_, ui, action) => {
    setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "AGENT" });
    setMockOfficeExtra({ coOwners: { enabled: true, myPermissions: ["STAFF"], items: [] } });
    const { queryClient } = renderOffice(ui, { role: "AGENT" });
    await screen.findByRole("button", { name: action });
    server.use(http.get("/api/offices/current/co-owners", () => mockErrors.server()));
    await act(() => queryClient.invalidateQueries({ queryKey: coOwnersKey }));
    expect(await screen.findByRole("button", { name: "권한 다시 확인" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: action })).toBeNull();
    expect(screen.queryByText("접근 권한이 없습니다")).toBeNull();
  });

  it("원래 대표의 화면은 권한 조회가 실패해도 그대로 열린다", async () => {
    server.use(http.get("/api/offices/current/co-owners", () => mockErrors.server()));
    renderOffice(<MembersScreen />, { role: "OWNER" });
    await screen.findByText("이중개");
    expect(screen.getByRole("tab", { name: "고용명부" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "참여 요청·초대" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "권한 다시 확인" })).toBeNull();
  });

  it("승인된 구성원이 100명을 넘어도 뒤쪽 직원을 지정할 수 있다", async () => {
    setMockOfficeExtra({ coOwners: { enabled: true, myPermissions: [], items: [] } });
    setMockOfficeState({
      members: Array.from({ length: 120 }, (_, index) =>
        buildMockMember({
          membershipId: index + 1,
          role: index === 0 ? "OWNER" : "AGENT",
          displayName: `직원${index + 1}`,
        }),
      ),
    });
    const user = userEvent.setup();
    renderOffice(<MembersScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "공동 대표 지정" }));
    const dialog = screen.getByRole("dialog", { name: "공동 대표 지정" });
    await user.selectOptions(await within(dialog).findByLabelText("직원"), "120");
    await user.click(within(dialog).getByRole("checkbox", { name: "구성원 관리" }));
    await user.click(within(dialog).getByRole("button", { name: "지정" }));
    const list = await screen.findByRole("list", { name: "공동 대표 목록" });
    expect(within(list).getByText("직원120")).not.toBeNull();
  });
});

describe("공동 대표 권한이 다른 곳에서 바뀐 경우", () => {
  const OWNER_ROW = {
    membershipId: 2,
    displayName: "이중개",
    status: "ACTIVE",
    permissions: ["STAFF", "CONSENT"],
    suspendedAt: null,
    version: 1,
  };

  /** 두 권한이 있는 공동 대표의 변경 창을 연 뒤, 다른 화면에서 목록이 `items`로 바뀐 상태를 만든다. */
  async function openThenChange(items: Array<typeof OWNER_ROW>) {
    const sent: Array<{ version: string | null; body: unknown }> = [];
    server.events.on("request:start", ({ request }) => {
      if (request.method !== "PUT") return;
      const entry = { version: request.headers.get("If-Match"), body: undefined as unknown };
      sent.push(entry);
      void request
        .clone()
        .json()
        .then((body: unknown) => (entry.body = body));
    });
    setMockOfficeExtra({ coOwners: { enabled: true, myPermissions: [], items: [OWNER_ROW] } });
    const user = userEvent.setup();
    renderOffice(<MembersScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "이중개 권한 변경" }));
    const dialog = within(screen.getByRole("dialog", { name: "공동 대표 권한 변경" }));
    setMockOfficeExtra({ coOwners: { enabled: true, myPermissions: [], items } });
    return { user, dialog, sent, save: () => dialog.getByRole("button", { name: "권한 저장" }) };
  }

  afterEach(() => server.events.removeAllListeners());

  it("바뀐 설정을 보여주고 다시 확인한 뒤에만 거둔 권한 없이 저장한다", async () => {
    const { user, dialog, sent, save } = await openThenChange([
      { ...OWNER_ROW, permissions: ["CONSENT"], version: 2 },
    ]);
    await user.click(save());
    expect(
      await dialog.findByText(
        /이전 설정은 구성원 관리, 재위탁 동의 \(사용 중\), 지금 설정은 재위탁 동의 \(사용 중\)/,
      ),
    ).not.toBeNull();
    const staff = dialog.getByRole<HTMLInputElement>("checkbox", { name: "구성원 관리" });
    expect(staff.checked).toBe(false);
    await user.click(save());
    expect(dialog.getByText("바뀐 설정을 확인했다고 표시한 뒤 저장해 주세요.")).not.toBeNull();
    expect(sent).toHaveLength(1);
    await user.click(dialog.getByRole("checkbox", { name: "바뀐 설정을 확인했습니다." }));
    await user.click(save());
    expect(await screen.findByText("공동 대표 권한을 저장했습니다.")).not.toBeNull();
    expect(sent[1]).toEqual({ version: "2", body: { permissions: ["CONSENT"] } });
    expect(getMockOfficeExtraState().coOwners.items[0]?.permissions).toEqual(["CONSENT"]);
  });

  it("지금 설정을 불러오지 못하면 저장을 막고 불러온 뒤에 다시 고르게 한다", async () => {
    const { user, dialog, sent, save } = await openThenChange([
      { ...OWNER_ROW, permissions: ["CONSENT"], version: 2 },
    ]);
    server.use(http.get("/api/offices/current/co-owners", () => mockErrors.server()));
    await user.click(save());
    const reload = await dialog.findByRole("button", { name: "지금 설정 불러오기" });
    await waitFor(() => expect(save().getAttribute("aria-busy")).not.toBe("true"));
    expect(save().hasAttribute("disabled")).toBe(true);
    server.resetHandlers();
    await user.click(reload);
    expect(await dialog.findByText(/다른 곳에서 이 직원의 설정이 바뀌었습니다/)).not.toBeNull();
    expect(sent).toHaveLength(1);
  });

  it("그 사이 해제된 직원에게는 권한을 다시 저장하지 않는다", async () => {
    const { user, dialog, sent, save } = await openThenChange([]);
    await user.click(save());
    expect(await dialog.findByText(/다른 곳에서 공동 대표를 해제해/)).not.toBeNull();
    expect(save().hasAttribute("disabled")).toBe(true);
    // 버전을 빼고 다시 보내면 서버가 새 지정으로 받아들인다.
    expect(sent.map((item) => item.version)).toEqual(["1"]);
    expect(getMockOfficeExtraState().coOwners.items).toEqual([]);
  });

  it("해제한 직원을 다시 지정하면 이어진 버전으로 권한을 바꾼다", async () => {
    setMockOfficeExtra({
      coOwners: { enabled: true, myPermissions: [], items: [{ ...OWNER_ROW, version: 4 }] },
    });
    const user = userEvent.setup();
    renderOffice(<MembersScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "이중개 공동 대표 해제" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "공동 대표 해제" }),
    );
    expect(await screen.findByText("지정한 공동 대표가 없습니다.")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "공동 대표 지정" }));
    const added = within(screen.getByRole("dialog", { name: "공동 대표 지정" }));
    await user.selectOptions(await added.findByLabelText("직원"), "2");
    await user.click(added.getByRole("checkbox", { name: "구성원 관리" }));
    await user.click(added.getByRole("button", { name: "지정" }));
    await user.click(await screen.findByRole("button", { name: "이중개 권한 변경" }));
    const changed = within(screen.getByRole("dialog", { name: "공동 대표 권한 변경" }));
    await user.click(changed.getByRole("checkbox", { name: "재위탁 동의" }));
    await user.click(changed.getByRole("button", { name: "권한 저장" }));
    await waitFor(() => expect(getMockOfficeExtraState().coOwners.items[0]?.version).toBe(6));
  });

  const SUSPENDED_ROW = { ...OWNER_ROW, status: "SUSPENDED", version: 3 };

  /** 정지된 공동 대표가 보이는 목록을 연 뒤, 다른 화면에서 목록이 `items`로 바뀐 상태로 다시 열기를 누른다. */
  async function pressResume(items: Array<typeof OWNER_ROW>) {
    const resumed: Array<string | null> = [];
    server.events.on("request:start", ({ request }) => {
      if (request.url.endsWith("/resume")) resumed.push(request.headers.get("If-Match"));
    });
    setMockOfficeExtra({ coOwners: { enabled: true, myPermissions: [], items: [SUSPENDED_ROW] } });
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<MembersScreen />, { role: "OWNER" });
    const button = await screen.findByRole("button", { name: "이중개 권한 다시 열기" });
    setMockOfficeExtra({ coOwners: { enabled: true, myPermissions: [], items } });
    return { user, queryClient, resumed, press: () => user.click(button) };
  }

  it("다시 열기 전에 지금 권한을 새로 읽어 보여준다", async () => {
    const { user, resumed, press } = await pressResume([
      { ...SUSPENDED_ROW, permissions: ["CONSENT"], version: 4 },
    ]);
    await press();
    const dialog = within(await screen.findByRole("dialog", { name: "공동 대표 권한 다시 열기" }));
    expect(dialog.getByText(/다시 열리는 권한은 재위탁 동의입니다/)).not.toBeNull();
    expect(resumed).toHaveLength(0);
    await user.click(dialog.getByRole("button", { name: "다시 열기" }));
    expect(await screen.findByText("공동 대표 권한을 다시 열었습니다.")).not.toBeNull();
    expect(resumed).toEqual(["4"]);
  });

  it.each([
    { name: "설정이 바뀌면", version: 4, copy: /설정이 바뀌어 권한을 다시 열지 않았습니다/ },
    { name: "해제되면", version: null, copy: /이미 해제된 공동 대표입니다/ },
  ])("다시 열기를 누르기 직전에 $name 서버가 거절하고 다시 보내지 않는다", async (change) => {
    const { user, resumed, press } = await pressResume([SUSPENDED_ROW]);
    await press();
    const dialog = within(await screen.findByRole("dialog", { name: "공동 대표 권한 다시 열기" }));
    const items = change.version === null ? [] : [{ ...SUSPENDED_ROW, version: change.version }];
    setMockOfficeExtra({ coOwners: { enabled: true, myPermissions: [], items } });
    await user.click(dialog.getByRole("button", { name: "다시 열기" }));
    expect(await screen.findByText(change.copy)).not.toBeNull();
    expect(resumed).toEqual(["3"]);
    expect(getMockOfficeExtraState().coOwners.items).toEqual(items);
  });

  it("확인창을 연 사이 설정이 바뀌면 다시 열지 않는다", async () => {
    const { queryClient, resumed, press } = await pressResume([SUSPENDED_ROW]);
    await press();
    await screen.findByRole("dialog", { name: "공동 대표 권한 다시 열기" });
    setMockOfficeExtra({
      coOwners: { enabled: true, myPermissions: [], items: [{ ...SUSPENDED_ROW, version: 4 }] },
    });
    await act(() => queryClient.invalidateQueries({ queryKey: coOwnersKey }));
    expect(await screen.findByText(/설정이 바뀌어 권한을 다시 열지 않았습니다/)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(resumed).toHaveLength(0);
  });

  it("그 사이 해제됐으면 다시 열지 않고 알린다", async () => {
    const { resumed, press } = await pressResume([]);
    await press();
    expect(await screen.findByText(/이미 해제된 공동 대표입니다/)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(resumed).toHaveLength(0);
  });

  it("지금 설정을 읽지 못하면 다시 열지 않는다", async () => {
    const { resumed, press } = await pressResume([SUSPENDED_ROW]);
    server.use(http.get("/api/offices/current/co-owners", () => mockErrors.server()));
    await press();
    expect(await screen.findByText(/지금 설정을 확인하지 못해/)).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(resumed).toHaveLength(0);
  });
});

describe("개설등록번호 확인 안내", () => {
  it("증빙 화면에서 번호를 한 번 더 확인하게 한다", async () => {
    renderOffice(
      <OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" licenseNotice="CHECK_FORMAT" />,
    );
    expect(
      await screen.findByText(/등록증에 적힌 번호와 같은지 한 번 더 확인해 주세요/),
    ).not.toBeNull();
  });
});
