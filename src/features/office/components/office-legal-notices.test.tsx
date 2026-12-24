// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MembershipStatusResponse } from "@/lib/api/contracts/office.schema";
import {
  buildMockMember,
  getMockOfficeState,
  resetMockOfficeState,
  setMockOfficeState,
} from "@/mocks/handlers/office";
import { server, startMockServer } from "@/mocks/server";
import { confirmLegalNotice, legalNoticeCheckbox } from "@/shared/testing/legal-notice";
import { renderOffice } from "@/shared/testing/office-render";
import { MemberRequestsScreen } from "./member-requests-screen";
import { MembershipRequestForm, MembershipStatusScreen } from "./membership-screens";
import { OfficeRegistrationForm } from "./office-registration-form";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const port = vi.hoisted(() => ({ record: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/office/register",
}));
vi.mock("@/shared/legal-notices/confirmation-port", () => ({
  recordLegalNoticeConfirmation: port.record,
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  window.sessionStorage.clear();
  port.record.mockResolvedValue({ recorded: false, reason: "NOT_CONNECTED" });
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOfficeState();
  navigation.push.mockClear();
  navigation.replace.mockClear();
  port.record.mockReset();
  vi.unstubAllEnvs();
});

afterAll(() => stopServer());

// 확정안 v1 원문. 상수를 다시 읽지 않고 문장을 그대로 옮겨 적어 화면과 대조한다.
const OFFICE_TITLE = "사무소 대표 안내";
const OFFICE_BODY =
  "사무소 대표는 공인중개사법 등 관계 법령에 따른 의무를 지킬 책임이 있습니다. 직원의 고용 신고, 법으로 정한 인원 제한, 직원의 업무 범위 관리가 여기에 포함됩니다. 직원의 업무상 행위에 대한 책임은 사무소 대표에게 있을 수 있습니다. 사이로는 고용 신고를 대신하거나 직원의 자격·인원 제한을 확인하거나 보증하지 않습니다.";
const OFFICE_CHECK = "사무소 대표로서 위 내용을 확인했습니다.";
const STAFF_TITLE = "직원 계정 안내";
const STAFF_BODY =
  "직원 계정은 사이로 서비스를 이용하는 권한입니다. 공인중개사 자격이나 중개행위 권한을 주지 않습니다. 실제 업무 범위는 관계 법령과 사무소 대표의 지시를 따릅니다.";
const APPROVE_TITLE = "직원 승인 안내";
const APPROVE_BODY =
  "승인하면 이 직원은 사무소의 고객·매물 정보를 이용할 수 있고 사무소 등록 정보도 볼 수 있습니다. 직원의 자격, 고용 신고, 업무 범위를 관리할 책임은 사무소에 있으며 사이로는 이를 확인하지 않습니다.";
const CHECK = "위 내용을 확인했습니다.";
const VERSION = "2026-12-24.v1";

type User = ReturnType<typeof userEvent.setup>;

function isDisabled(element: HTMLElement) {
  return (element as HTMLButtonElement).disabled;
}

function membership(partial: Partial<MembershipStatusResponse> = {}): MembershipStatusResponse {
  return {
    membershipId: 41,
    officeId: 5,
    officeName: "땡땡사무소",
    role: "AGENT",
    status: "PENDING",
    requestSource: "REQUEST",
    expiresAt: "2099-12-10T09:00:00+09:00",
    invitationAcceptedAt: null,
    rejectionReason: null,
    resolved: null,
    createdAt: "2026-11-10T09:00:00+09:00",
    updatedAt: "2026-11-10T09:00:00+09:00",
    version: 1,
    ...partial,
  };
}

async function reachDetailsStep(user: User) {
  renderOffice(<OfficeRegistrationForm />);
  await user.type(screen.getByLabelText("중개사무소 사업자등록번호"), "1234567890");
  await user.type(screen.getByLabelText("중개사무소 등록관청"), "서울특별시 종로구");
  await user.type(screen.getByLabelText("중개사무소 개설등록번호"), "11110-2026-00002");
  await user.click(screen.getByRole("button", { name: "다음" }));
  await screen.findByLabelText("사무소명");
  await user.type(screen.getByLabelText("사무소명"), "새사무소");
  await user.type(screen.getByLabelText("사무소 대표자명"), "김대표");
  await user.type(screen.getByLabelText("사무소 대표 연락처"), "01011112222");
  await user.type(screen.getByLabelText("중개사무소 주소"), "서울시 종로구 1");
  await user.selectOptions(screen.getByLabelText("신청자의 등록관계"), "대표 본인");
}

describe("② 사무소 등록 사무소 대표 안내", () => {
  it("원문 그대로 보이고 해제된 채 시작하며 확인 전에는 제출 버튼과 Enter 제출이 막힌다", async () => {
    const user = userEvent.setup();
    await reachDetailsStep(user);
    const group = screen.getByRole("group", { name: OFFICE_TITLE });
    expect(group.textContent).toBe(`${OFFICE_TITLE}${OFFICE_BODY}${OFFICE_CHECK}`);
    expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).checked).toBe(false);
    expect(isDisabled(screen.getByRole("button", { name: "다음" }))).toBe(true);
    await user.type(screen.getByLabelText("중개사무소 주소"), "{Enter}");
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(navigation.push).not.toHaveBeenCalled();
    expect(port.record).not.toHaveBeenCalled();
  });

  it("확인하면 제출이 열리고 확인 기록 포트를 한 번 부른 뒤 증빙으로 이동한다", async () => {
    const user = userEvent.setup();
    await reachDetailsStep(user);
    await confirmLegalNotice(user, OFFICE_CHECK);
    expect(isDisabled(screen.getByRole("button", { name: "다음" }))).toBe(false);
    await user.click(screen.getByRole("button", { name: "다음" }));
    await waitFor(() =>
      expect(navigation.push).toHaveBeenCalledWith(
        "/office/register/evidence?registrationId=31&entity=INDIVIDUAL",
      ),
    );
    expect(port.record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        path: "OFFICE_REGISTER",
        itemCode: "LN_OFFICE_OWNER_DUTY",
        version: VERSION,
      }),
    );
  });

  it("확인을 기록하지 못하면 신청을 만들지 않는다", async () => {
    port.record.mockRejectedValue(new Error("unavailable"));
    const user = userEvent.setup();
    await reachDetailsStep(user);
    await confirmLegalNotice(user, OFFICE_CHECK);
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(await screen.findByRole("alert")).not.toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("SHOW_ONLY에서는 체크박스 없이 안내만 보이고 확인 없이 제출하며 포트를 부르지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", "SHOW_ONLY");
    const user = userEvent.setup();
    await reachDetailsStep(user);
    expect(screen.getByRole("group", { name: OFFICE_TITLE }).textContent).toBe(
      `${OFFICE_TITLE}${OFFICE_BODY}`,
    );
    expect(screen.queryByRole("checkbox", { name: OFFICE_CHECK })).toBeNull();
    await user.click(screen.getByRole("button", { name: "다음" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledOnce());
    expect(port.record).not.toHaveBeenCalled();
  });
});

describe("③ 직원의 참여 요청 직원 계정 안내", () => {
  it("원문 그대로 보이고 해제된 채 시작하며 확인 전에는 참여 요청이 막힌다", async () => {
    const user = userEvent.setup();
    renderOffice(<MembershipRequestForm officeId={5} />);
    const group = screen.getByRole("group", { name: STAFF_TITLE });
    expect(group.textContent).toBe(`${STAFF_TITLE}${STAFF_BODY}${CHECK}`);
    expect((legalNoticeCheckbox() as HTMLInputElement).checked).toBe(false);
    expect(isDisabled(screen.getByRole("button", { name: "참여 요청" }))).toBe(true);
    await user.click(screen.getByRole("button", { name: "참여 요청" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(port.record).not.toHaveBeenCalled();
  });

  it("확인하면 참여 요청이 열리고 확인 기록 포트를 한 번 부른다", async () => {
    const user = userEvent.setup();
    renderOffice(<MembershipRequestForm officeId={5} />);
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "참여 요청" }));
    expect(await screen.findByRole("dialog")).not.toBeNull();
    expect(port.record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        path: "STAFF_REQUEST",
        itemCode: "LN_STAFF_ACCOUNT_SCOPE",
        version: VERSION,
      }),
    );
  });

  it("SHOW_ONLY에서는 확인 없이 요청하고 포트를 부르지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", "SHOW_ONLY");
    const user = userEvent.setup();
    renderOffice(<MembershipRequestForm officeId={5} />);
    expect(screen.queryByRole("checkbox", { name: CHECK })).toBeNull();
    await user.click(screen.getByRole("button", { name: "참여 요청" }));
    expect(await screen.findByRole("dialog")).not.toBeNull();
    expect(port.record).not.toHaveBeenCalled();
  });
});

describe("③ 거절 뒤 재신청도 같은 직원 계정 안내를 확인한다", () => {
  async function openReapplication(user: User) {
    setMockOfficeState({
      myMembership: membership({
        status: "REJECTED",
        rejectionReason: "확인 불가",
        resolved: false,
      }),
    });
    renderOffice(<MembershipStatusScreen />);
    await user.click(await screen.findByRole("button", { name: "재신청 시작" }));
    return screen.findByRole("form", { name: "재신청" });
  }

  it("확인 전에는 재신청이 막히고 확인하면 열린다", async () => {
    const user = userEvent.setup();
    const form = await openReapplication(user);
    expect(within(form).getByRole("group", { name: STAFF_TITLE }).textContent).toBe(
      `${STAFF_TITLE}${STAFF_BODY}${CHECK}`,
    );
    expect(isDisabled(within(form).getByRole("button", { name: "재신청" }))).toBe(true);
    await confirmLegalNotice(user, CHECK, form);
    expect(isDisabled(within(form).getByRole("button", { name: "재신청" }))).toBe(false);
    await user.click(within(form).getByRole("button", { name: "재신청" }));
    expect(await screen.findByText("대표의 승인을 기다리고 있습니다.")).not.toBeNull();
    expect(port.record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ path: "STAFF_REQUEST", version: VERSION }),
    );
  });
});

describe("④ 초대 수락 직원 계정 안내", () => {
  async function openInvitation() {
    setMockOfficeState({ myMembership: membership({ requestSource: "INVITE" }) });
    renderOffice(<MembershipStatusScreen />);
    return screen.findByRole("form", { name: "초대 수락" });
  }

  it("원문 그대로 보이고 해제된 채 시작하며 확인 전에는 수락이 막힌다", async () => {
    const user = userEvent.setup();
    const form = await openInvitation();
    expect(within(form).getByRole("group", { name: STAFF_TITLE }).textContent).toBe(
      `${STAFF_TITLE}${STAFF_BODY}${CHECK}`,
    );
    expect((legalNoticeCheckbox(CHECK, form) as HTMLInputElement).checked).toBe(false);
    expect(isDisabled(within(form).getByRole("button", { name: "초대 수락" }))).toBe(true);
    await user.click(within(form).getByRole("button", { name: "초대 수락" }));
    expect(port.record).not.toHaveBeenCalled();
    expect(screen.getByRole("form", { name: "초대 수락" })).not.toBeNull();
  });

  it("확인하면 수락이 열리고 확인 기록 포트를 INVITE_ACCEPT로 한 번 부른다", async () => {
    const user = userEvent.setup();
    const form = await openInvitation();
    await confirmLegalNotice(user, CHECK, form);
    await user.click(within(form).getByRole("button", { name: "초대 수락" }));
    expect(
      await screen.findByText(
        "초대를 수락했습니다. 대표가 승인하면 업무 화면을 사용할 수 있습니다.",
      ),
    ).not.toBeNull();
    expect(port.record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        path: "INVITE_ACCEPT",
        itemCode: "LN_STAFF_ACCOUNT_SCOPE",
        version: VERSION,
      }),
    );
  });

  it("SHOW_ONLY에서는 확인 없이 수락하고 포트를 부르지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", "SHOW_ONLY");
    const user = userEvent.setup();
    const form = await openInvitation();
    expect(within(form).queryByRole("checkbox")).toBeNull();
    await user.click(within(form).getByRole("button", { name: "초대 수락" }));
    expect(
      await screen.findByText(
        "초대를 수락했습니다. 대표가 승인하면 업무 화면을 사용할 수 있습니다.",
      ),
    ).not.toBeNull();
    expect(port.record).not.toHaveBeenCalled();
  });
});

describe("⑤ 대표의 직원 승인 안내", () => {
  function seedPending() {
    setMockOfficeState({
      members: [
        buildMockMember({
          membershipId: 20,
          displayName: "신청자",
          status: "PENDING",
          approvedAt: null,
          expiresAt: "2099-12-10T09:00:00+09:00",
        }),
      ],
    });
  }

  async function openApproval(user: User) {
    seedPending();
    renderOffice(<MemberRequestsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "신청자 승인" }));
    return screen.findByRole("dialog", { name: "신청자님의 참여를 승인합니다." });
  }

  function statusOf() {
    return getMockOfficeState().members.find((member) => member.membershipId === 20)?.status;
  }

  it("승인 버튼은 바로 승인하지 않고 원문 안내와 해제된 체크박스를 띄운다", async () => {
    const user = userEvent.setup();
    const dialog = await openApproval(user);
    expect(within(dialog).getByRole("group", { name: APPROVE_TITLE }).textContent).toBe(
      `${APPROVE_TITLE}${APPROVE_BODY}${CHECK}`,
    );
    expect((legalNoticeCheckbox(CHECK, dialog) as HTMLInputElement).checked).toBe(false);
    expect(isDisabled(within(dialog).getByRole("button", { name: "승인" }))).toBe(true);
    expect(statusOf()).toBe("PENDING");
    expect(port.record).not.toHaveBeenCalled();
  });

  it("확인 뒤에 승인하면 한 번 기록 포트를 부르고 승인한다", async () => {
    const user = userEvent.setup();
    const dialog = await openApproval(user);
    await confirmLegalNotice(user, CHECK, dialog);
    expect(isDisabled(within(dialog).getByRole("button", { name: "승인" }))).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "승인" }));
    expect(await screen.findByText("참여를 승인했습니다.")).not.toBeNull();
    expect(port.record).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        path: "STAFF_APPROVE",
        itemCode: "LN_APPROVE_RESPONSIBILITY",
        version: VERSION,
      }),
    );
  });

  it("취소하면 승인하지 않고 다시 열면 확인이 해제된 상태로 시작한다", async () => {
    const user = userEvent.setup();
    const dialog = await openApproval(user);
    await confirmLegalNotice(user, CHECK, dialog);
    await user.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(statusOf()).toBe("PENDING");
    await user.click(screen.getByRole("button", { name: "신청자 승인" }));
    const reopened = await screen.findByRole("dialog");
    expect((legalNoticeCheckbox(CHECK, reopened) as HTMLInputElement).checked).toBe(false);
    expect(port.record).not.toHaveBeenCalled();
  });

  it("확인을 기록하지 못하면 승인하지 않고 알린다", async () => {
    port.record.mockRejectedValue(new Error("unavailable"));
    const user = userEvent.setup();
    const dialog = await openApproval(user);
    await confirmLegalNotice(user, CHECK, dialog);
    await user.click(within(dialog).getByRole("button", { name: "승인" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "승인을 진행하지 못했습니다",
    );
    expect(statusOf()).toBe("PENDING");
  });

  it("SHOW_ONLY에서는 체크박스 없이 안내만 보이고 바로 승인하며 포트를 부르지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", "SHOW_ONLY");
    const user = userEvent.setup();
    const dialog = await openApproval(user);
    expect(within(dialog).getByRole("group", { name: APPROVE_TITLE }).textContent).toBe(
      `${APPROVE_TITLE}${APPROVE_BODY}`,
    );
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "승인" }));
    expect(await screen.findByText("참여를 승인했습니다.")).not.toBeNull();
    expect(port.record).not.toHaveBeenCalled();
  });
});
