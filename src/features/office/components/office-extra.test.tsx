// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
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
    server.use(http.get("/api/offices/current/invitations", () => mockErrors.notFound()));
    renderOffice(<MemberRequestsScreen />, { role: "OWNER" });
    await screen.findByText("승인을 기다리는 참여 요청이나 초대가 없습니다.");
    expect(screen.queryByText("보낸 초대")).toBeNull();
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
