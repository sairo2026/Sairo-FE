// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MembershipStatusResponse } from "@/lib/api/contracts/office.schema";
import {
  buildMockMember,
  getMockOfficeState,
  resetMockOfficeState,
  setMockOfficeState,
} from "@/mocks/handlers/office";
import { errorResponse } from "@/mocks/error-responses";
import { mockLegalNoticeCatalogItems } from "@/mocks/handlers/legal-notices";
import { server, startMockServer } from "@/mocks/server";
import {
  catalogConfirmation,
  confirmLegalNotice,
  legalNoticeCheckbox,
  recordRequests,
  stopRecordingRequests,
} from "@/shared/testing/legal-notice";
import { renderOffice } from "@/shared/testing/office-render";
import { MemberRequestsScreen } from "./member-requests-screen";
import { MembershipRequestForm, MembershipStatusScreen } from "./membership-screens";
import { OfficeEvidenceScreen } from "./office-evidence-screen";
import { OfficeRegistrationForm } from "./office-registration-form";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/office/register",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOfficeState();
  navigation.push.mockClear();
  navigation.replace.mockClear();
  stopRecordingRequests();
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

// 격리 환경에서 확인한 BE 400 계약: 확인 값 누락은 legalNoticeConfirmation REQUIRED, 항목 코드 불일치는 itemCode INVALID_VALUE.
const REJECTIONS = [
  {
    name: "확인 값이 없다",
    field: "legalNoticeConfirmation",
    code: "REQUIRED",
    copy: "고지 내용을 확인해 주세요.",
    stillChecked: true,
  },
  {
    name: "항목 코드가 다르다",
    field: "itemCode",
    code: "INVALID_VALUE",
    copy: "화면이 오래되었을 수 있습니다. 새로고침한 뒤 다시 시도해 주세요.",
    stillChecked: false,
  },
] as const;

function rejection(field: string, code: string) {
  return errorResponse(400, "INVALID_REQUEST", "검증 실패", {
    fieldErrors: [{ field, code, message: "검증 실패" }],
  });
}

async function waitNoticeReady(scope?: HTMLElement) {
  await waitFor(() =>
    expect((legalNoticeCheckbox(CHECK, scope) as HTMLInputElement).disabled).toBe(false),
  );
}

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
  await user.type(screen.getByLabelText(/^중개사무소 사업자등록번호/), "1234567890");
  await user.type(screen.getByLabelText(/^중개사무소 등록관청/), "서울특별시 종로구");
  await user.type(screen.getByLabelText(/^중개사무소 개설등록번호/), "11110-2026-00002");
  await user.click(screen.getByRole("button", { name: "다음" }));
  await screen.findByLabelText(/^사무소명/);
  await user.type(screen.getByLabelText(/^사무소명/), "새사무소");
  await user.type(screen.getByLabelText(/^사무소 대표자명/), "김대표");
  await user.type(screen.getByLabelText(/^사무소 대표 연락처/), "01011112222");
  await user.type(screen.getByLabelText(/^중개사무소 주소/), "서울시 종로구 1");
  await user.selectOptions(screen.getByLabelText(/^신청자의 등록관계/), "대표 본인");
}

describe("② 사무소 등록 사무소 대표 안내", () => {
  it("원문 그대로 보이고 해제된 채 시작하며 확인 전에는 제출 버튼과 Enter 제출이 막힌다", async () => {
    const sent = recordRequests("POST", /^\/api\/office-registrations$/);
    const user = userEvent.setup();
    await reachDetailsStep(user);
    const group = screen.getByRole("group", { name: OFFICE_TITLE });
    expect(group.textContent).toBe(`${OFFICE_TITLE}${OFFICE_BODY}${OFFICE_CHECK}`);
    expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).checked).toBe(false);
    expect(isDisabled(screen.getByRole("button", { name: "다음" }))).toBe(true);
    await user.type(screen.getByLabelText(/^중개사무소 주소/), "{Enter}");
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(navigation.push).not.toHaveBeenCalled();
    expect(sent.count()).toBe(0);
  });

  it("확인하면 제출이 열리고 요청 본문에 카탈로그 값 그대로 legalNoticeConfirmation을 싣고 증빙으로 이동한다", async () => {
    const sent = recordRequests("POST", /^\/api\/office-registrations$/);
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
    const [body] = await sent.json();
    expect(body?.legalNoticeConfirmation).toEqual(await catalogConfirmation("OFFICE_REGISTER"));
  });

  it("안내 문구를 받지 못하면 제출이 막히고 입력은 보존되며 다시 시도하면 풀린다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        calls += 1;
        if (calls === 1) return errorResponse(500, "INTERNAL_ERROR", "서버 오류");
        return HttpResponse.json({ items: await mockLegalNoticeCatalogItems() });
      }),
    );
    const user = userEvent.setup();
    await reachDetailsStep(user);
    expect((await screen.findByRole("alert")).textContent).toContain("안내 문구");
    expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).disabled).toBe(true);
    expect(isDisabled(screen.getByRole("button", { name: "다음" }))).toBe(true);
    expect((screen.getByLabelText(/^사무소명/) as HTMLInputElement).value).toBe("새사무소");
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    await waitFor(() =>
      expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).disabled).toBe(false),
    );
    expect((screen.getByLabelText(/^사무소명/) as HTMLInputElement).value).toBe("새사무소");
  });

  it("서버가 안내 문구가 바뀌었다고(409) 하면 입력을 보존하고 다시 확인하게 하며 카탈로그를 다시 받는다", async () => {
    let catalogCalls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        catalogCalls += 1;
        return HttpResponse.json({ items: await mockLegalNoticeCatalogItems() });
      }),
      http.post("/api/office-registrations", () =>
        errorResponse(409, "LEGAL_NOTICE_STALE", "문구가 바뀌었습니다."),
      ),
    );
    const user = userEvent.setup();
    await reachDetailsStep(user);
    await confirmLegalNotice(user, OFFICE_CHECK);
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(await screen.findByText(/안내 문구가 바뀌었습니다/)).not.toBeNull();
    await waitFor(() => expect(catalogCalls).toBe(2));
    await waitFor(() =>
      expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).disabled).toBe(false),
    );
    expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).checked).toBe(false);
    expect(isDisabled(screen.getByRole("button", { name: "다음" }))).toBe(true);
    expect((screen.getByLabelText(/^사무소명/) as HTMLInputElement).value).toBe("새사무소");
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("SHOW_ONLY에서는 체크박스 없이 안내만 보이고 확인 없이 제출하며 확인 값을 싣지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", "SHOW_ONLY");
    const sent = recordRequests("POST", /^\/api\/office-registrations$/);
    const user = userEvent.setup();
    await reachDetailsStep(user);
    expect(screen.getByRole("group", { name: OFFICE_TITLE }).textContent).toBe(
      `${OFFICE_TITLE}${OFFICE_BODY}`,
    );
    expect(screen.queryByRole("checkbox", { name: OFFICE_CHECK })).toBeNull();
    await user.click(screen.getByRole("button", { name: "다음" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledOnce());
    const [body] = await sent.json();
    expect(body).not.toHaveProperty("legalNoticeConfirmation");
  });
});

describe("③ 직원의 참여 요청 직원 계정 안내", () => {
  it("원문 그대로 보이고 해제된 채 시작하며 확인 전에는 참여 요청이 막힌다", async () => {
    const sent = recordRequests("POST", /^\/api\/offices\/5\/memberships$/);
    const user = userEvent.setup();
    renderOffice(<MembershipRequestForm officeId={5} />);
    const group = screen.getByRole("group", { name: STAFF_TITLE });
    await waitNoticeReady();
    expect(group.textContent).toBe(`${STAFF_TITLE}${STAFF_BODY}${CHECK}`);
    expect((legalNoticeCheckbox() as HTMLInputElement).checked).toBe(false);
    expect(isDisabled(screen.getByRole("button", { name: "참여 요청" }))).toBe(true);
    await user.click(screen.getByRole("button", { name: "참여 요청" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sent.count()).toBe(0);
  });

  it("확인하면 참여 요청이 열리고 요청 본문에 카탈로그 값 그대로 legalNoticeConfirmation을 싣는다", async () => {
    const sent = recordRequests("POST", /^\/api\/offices\/5\/memberships$/);
    const user = userEvent.setup();
    renderOffice(<MembershipRequestForm officeId={5} />);
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "참여 요청" }));
    expect(await screen.findByRole("dialog")).not.toBeNull();
    const [body] = await sent.json();
    expect(body?.legalNoticeConfirmation).toEqual(await catalogConfirmation("STAFF_REQUEST"));
  });

  it("안내 문구를 받지 못하면 참여 요청이 막히고 다시 시도하면 풀린다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        calls += 1;
        if (calls === 1) return errorResponse(500, "INTERNAL_ERROR", "서버 오류");
        return HttpResponse.json({ items: await mockLegalNoticeCatalogItems() });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<MembershipRequestForm officeId={5} />);
    expect((await screen.findByRole("alert")).textContent).toContain("안내 문구");
    expect(isDisabled(screen.getByRole("button", { name: "참여 요청" }))).toBe(true);
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    await waitNoticeReady();
    await confirmLegalNotice(user);
    expect(isDisabled(screen.getByRole("button", { name: "참여 요청" }))).toBe(false);
  });

  it("서버가 안내 문구가 바뀌었다고(409) 하면 확인을 풀고 카탈로그를 다시 받는다", async () => {
    let catalogCalls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        catalogCalls += 1;
        return HttpResponse.json({ items: await mockLegalNoticeCatalogItems() });
      }),
      http.post("/api/offices/:officeId/memberships", () =>
        errorResponse(409, "LEGAL_NOTICE_STALE", "문구가 바뀌었습니다."),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<MembershipRequestForm officeId={5} />);
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "참여 요청" }));
    expect(await screen.findByText(/안내 문구가 바뀌었습니다/)).not.toBeNull();
    await waitFor(() => expect(catalogCalls).toBe(2));
    await waitNoticeReady();
    expect((legalNoticeCheckbox() as HTMLInputElement).checked).toBe(false);
    expect(isDisabled(screen.getByRole("button", { name: "참여 요청" }))).toBe(true);
  });

  it("SHOW_ONLY에서는 확인 없이 요청하고 확인 값을 싣지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", "SHOW_ONLY");
    const sent = recordRequests("POST", /^\/api\/offices\/5\/memberships$/);
    const user = userEvent.setup();
    renderOffice(<MembershipRequestForm officeId={5} />);
    expect(screen.queryByRole("checkbox", { name: CHECK })).toBeNull();
    await user.click(screen.getByRole("button", { name: "참여 요청" }));
    expect(await screen.findByRole("dialog")).not.toBeNull();
    const [body] = await sent.json();
    expect(body).not.toHaveProperty("legalNoticeConfirmation");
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

  it("확인 전에는 재신청이 막히고 확인하면 열리며 요청 본문에 카탈로그 값 그대로 확인 값을 싣는다", async () => {
    const sent = recordRequests("POST", /^\/api\/memberships\/41\/reapplication-start$/);
    const user = userEvent.setup();
    const form = await openReapplication(user);
    await waitNoticeReady(form);
    expect(within(form).getByRole("group", { name: STAFF_TITLE }).textContent).toBe(
      `${STAFF_TITLE}${STAFF_BODY}${CHECK}`,
    );
    expect(isDisabled(within(form).getByRole("button", { name: "재신청" }))).toBe(true);
    await confirmLegalNotice(user, CHECK, form);
    expect(isDisabled(within(form).getByRole("button", { name: "재신청" }))).toBe(false);
    await user.click(within(form).getByRole("button", { name: "재신청" }));
    expect(await screen.findByText("대표의 승인을 기다리고 있습니다.")).not.toBeNull();
    const [body] = await sent.json();
    expect(body?.legalNoticeConfirmation).toEqual(await catalogConfirmation("STAFF_REQUEST"));
  });
});

describe("④ 초대 수락 직원 계정 안내", () => {
  async function openInvitation() {
    setMockOfficeState({ myMembership: membership({ requestSource: "INVITE" }) });
    renderOffice(<MembershipStatusScreen />);
    return screen.findByRole("form", { name: "초대 수락" });
  }

  it("원문 그대로 보이고 해제된 채 시작하며 확인 전에는 수락이 막힌다", async () => {
    const sent = recordRequests("POST", /^\/api\/memberships\/41\/accept-invitation$/);
    const user = userEvent.setup();
    const form = await openInvitation();
    await waitNoticeReady(form);
    expect(within(form).getByRole("group", { name: STAFF_TITLE }).textContent).toBe(
      `${STAFF_TITLE}${STAFF_BODY}${CHECK}`,
    );
    expect((legalNoticeCheckbox(CHECK, form) as HTMLInputElement).checked).toBe(false);
    expect(isDisabled(within(form).getByRole("button", { name: "초대 수락" }))).toBe(true);
    await user.click(within(form).getByRole("button", { name: "초대 수락" }));
    expect(sent.count()).toBe(0);
    expect(screen.getByRole("form", { name: "초대 수락" })).not.toBeNull();
  });

  it("확인하면 수락이 열리고 요청 본문에 INVITE_ACCEPT 카탈로그 값 그대로 확인 값을 싣는다", async () => {
    const sent = recordRequests("POST", /^\/api\/memberships\/41\/accept-invitation$/);
    const user = userEvent.setup();
    const form = await openInvitation();
    await confirmLegalNotice(user, CHECK, form);
    await user.click(within(form).getByRole("button", { name: "초대 수락" }));
    expect(
      await screen.findByText(
        "초대를 수락했습니다. 대표가 승인하면 업무 화면을 사용할 수 있습니다.",
      ),
    ).not.toBeNull();
    const [body] = await sent.json();
    expect(body?.legalNoticeConfirmation).toEqual(await catalogConfirmation("INVITE_ACCEPT"));
  });

  it("서버가 안내 문구가 바뀌었다고(409) 하면 확인을 풀고 다시 확인하게 한다", async () => {
    let catalogCalls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        catalogCalls += 1;
        return HttpResponse.json({ items: await mockLegalNoticeCatalogItems() });
      }),
      http.post("/api/memberships/:membershipId/accept-invitation", () =>
        errorResponse(409, "LEGAL_NOTICE_STALE", "문구가 바뀌었습니다."),
      ),
    );
    const user = userEvent.setup();
    const form = await openInvitation();
    await confirmLegalNotice(user, CHECK, form);
    await user.click(within(form).getByRole("button", { name: "초대 수락" }));
    expect(await screen.findByText(/안내 문구가 바뀌었습니다/)).not.toBeNull();
    await waitFor(() => expect(catalogCalls).toBe(2));
    const again = screen.getByRole("form", { name: "초대 수락" });
    await waitNoticeReady(again);
    expect((legalNoticeCheckbox(CHECK, again) as HTMLInputElement).checked).toBe(false);
    expect(isDisabled(within(again).getByRole("button", { name: "초대 수락" }))).toBe(true);
  });

  it("SHOW_ONLY에서는 확인 없이 수락하고 확인 값을 싣지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", "SHOW_ONLY");
    const sent = recordRequests("POST", /^\/api\/memberships\/41\/accept-invitation$/);
    const user = userEvent.setup();
    const form = await openInvitation();
    expect(within(form).queryByRole("checkbox")).toBeNull();
    await user.click(within(form).getByRole("button", { name: "초대 수락" }));
    expect(
      await screen.findByText(
        "초대를 수락했습니다. 대표가 승인하면 업무 화면을 사용할 수 있습니다.",
      ),
    ).not.toBeNull();
    const [body] = await sent.json();
    expect(body).not.toHaveProperty("legalNoticeConfirmation");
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
    const sent = recordRequests("POST", /^\/api\/memberships\/20\/approve$/);
    const user = userEvent.setup();
    const dialog = await openApproval(user);
    // 문구 검증 중에는 같은 그룹에 진행 안내가 붙는다. 검증 후 원문 전체를 대조한다.
    await waitFor(() => {
      expect(within(dialog).getByRole("group", { name: APPROVE_TITLE }).textContent).toBe(
        `${APPROVE_TITLE}${APPROVE_BODY}${CHECK}`,
      );
    });
    expect((legalNoticeCheckbox(CHECK, dialog) as HTMLInputElement).checked).toBe(false);
    expect(isDisabled(within(dialog).getByRole("button", { name: "승인" }))).toBe(true);
    expect(statusOf()).toBe("PENDING");
    expect(sent.count()).toBe(0);
  });

  it("확인 뒤에 승인하면 본문이 legalNoticeConfirmation 하나뿐이고 legalStatus는 싣지 않는다", async () => {
    const sent = recordRequests("POST", /^\/api\/memberships\/20\/approve$/);
    const user = userEvent.setup();
    const dialog = await openApproval(user);
    await confirmLegalNotice(user, CHECK, dialog);
    expect(isDisabled(within(dialog).getByRole("button", { name: "승인" }))).toBe(false);
    await user.click(within(dialog).getByRole("button", { name: "승인" }));
    expect(await screen.findByText("참여를 승인했습니다.")).not.toBeNull();
    const bodies = await sent.json();
    expect(bodies).toEqual([
      { legalNoticeConfirmation: await catalogConfirmation("STAFF_APPROVE") },
    ]);
    // legalStatus를 보내면 직원이 중개보조원으로 바뀌어 고객·매물·계약 기능이 막힌다.
    expect(JSON.stringify(bodies)).not.toContain("legalStatus");
  });

  it("취소하면 승인하지 않고 다시 열면 확인이 해제된 상태로 시작한다", async () => {
    const sent = recordRequests("POST", /^\/api\/memberships\/20\/approve$/);
    const user = userEvent.setup();
    const dialog = await openApproval(user);
    await confirmLegalNotice(user, CHECK, dialog);
    await user.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(statusOf()).toBe("PENDING");
    await user.click(screen.getByRole("button", { name: "신청자 승인" }));
    const reopened = await screen.findByRole("dialog");
    expect((legalNoticeCheckbox(CHECK, reopened) as HTMLInputElement).checked).toBe(false);
    expect(sent.count()).toBe(0);
  });

  it("안내 문구를 받지 못하면 승인 버튼이 막히고 다시 시도하면 풀린다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        calls += 1;
        if (calls === 1) return errorResponse(500, "INTERNAL_ERROR", "서버 오류");
        return HttpResponse.json({ items: await mockLegalNoticeCatalogItems() });
      }),
    );
    const user = userEvent.setup();
    const dialog = await openApproval(user);
    expect((await within(dialog).findByRole("alert")).textContent).toContain("안내 문구");
    expect(isDisabled(within(dialog).getByRole("button", { name: "승인" }))).toBe(true);
    await user.click(within(dialog).getByRole("button", { name: "다시 시도" }));
    await waitNoticeReady(dialog);
    await confirmLegalNotice(user, CHECK, dialog);
    expect(isDisabled(within(dialog).getByRole("button", { name: "승인" }))).toBe(false);
    expect(statusOf()).toBe("PENDING");
  });

  it("서버가 안내 문구가 바뀌었다고(409) 하면 알리고 승인하지 않으며 다음 대화상자는 다시 확인하게 한다", async () => {
    let catalogCalls = 0;
    server.use(
      http.get("/api/legal-notices/catalog", async () => {
        catalogCalls += 1;
        return HttpResponse.json({ items: await mockLegalNoticeCatalogItems() });
      }),
      http.post("/api/memberships/:membershipId/approve", () =>
        errorResponse(409, "LEGAL_NOTICE_STALE", "문구가 바뀌었습니다."),
      ),
    );
    const user = userEvent.setup();
    const dialog = await openApproval(user);
    await confirmLegalNotice(user, CHECK, dialog);
    await user.click(within(dialog).getByRole("button", { name: "승인" }));
    expect(await screen.findByText(/안내 문구가 바뀌었습니다/)).not.toBeNull();
    expect(statusOf()).toBe("PENDING");
    // 대화상자가 닫힌 동안에는 카탈로그가 무효 처리만 되고, 다시 열 때 최신 문구를 받아 온다.
    await user.click(screen.getByRole("button", { name: "신청자 승인" }));
    const reopened = await screen.findByRole("dialog");
    await waitFor(() => expect(catalogCalls).toBe(2));
    await waitNoticeReady(reopened);
    expect((legalNoticeCheckbox(CHECK, reopened) as HTMLInputElement).checked).toBe(false);
  });

  it("SHOW_ONLY에서는 체크박스 없이 안내만 보이고 바로 승인하며 본문을 비운 채 보낸다", async () => {
    vi.stubEnv("NEXT_PUBLIC_LEGAL_NOTICE_MODE", "SHOW_ONLY");
    const sent = recordRequests("POST", /^\/api\/memberships\/20\/approve$/);
    const user = userEvent.setup();
    const dialog = await openApproval(user);
    expect(within(dialog).getByRole("group", { name: APPROVE_TITLE }).textContent).toBe(
      `${APPROVE_TITLE}${APPROVE_BODY}`,
    );
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "승인" }));
    expect(await screen.findByText("참여를 승인했습니다.")).not.toBeNull();
    const bodies = await sent.json();
    expect(JSON.stringify(bodies)).not.toContain("legalNoticeConfirmation");
    expect(JSON.stringify(bodies)).not.toContain("legalStatus");
  });
});

describe("② 증빙 제출(보완·재제출) 사무소 대표 안내", () => {
  function pngFile(name: string) {
    return new File([new Uint8Array(10)], name, { type: "image/png" });
  }

  async function selectAll(user: User) {
    await user.upload(screen.getByLabelText("중개사무소 개설등록증"), pngFile("a.png"));
    await user.upload(screen.getByLabelText("중개사무소 사업자등록증"), pngFile("b.png"));
    await user.upload(screen.getByLabelText("공인중개사 자격증"), pngFile("c.png"));
  }

  const EVIDENCE_PATH = /^\/api\/office-registrations\/31\/evidence$/;

  it("주소에 확인했다는 힌트를 붙여도 ②를 다시 확인받고 확인 전에는 제출하지 않는다", async () => {
    window.history.replaceState(
      null,
      "",
      "/office/register/evidence?registrationId=31&noticeConfirmed=1",
    );
    const sent = recordRequests("POST", EVIDENCE_PATH);
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    expect(await screen.findByRole("group", { name: OFFICE_TITLE })).not.toBeNull();
    await selectAll(user);
    expect(isDisabled(screen.getByRole("button", { name: "등록" }))).toBe(true);
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(sent.count()).toBe(0);
    window.history.replaceState(null, "", "/");
  });

  it("확인된 연결이 없는 신청(보완·재제출)이면 ②를 확인해야 등록할 수 있고 세 값을 함께 보낸다", async () => {
    const sent = recordRequests("POST", EVIDENCE_PATH);
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    const group = await screen.findByRole("group", { name: OFFICE_TITLE });
    await waitFor(() =>
      expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).disabled).toBe(false),
    );
    expect(group.textContent).toBe(`${OFFICE_TITLE}${OFFICE_BODY}${OFFICE_CHECK}`);
    await selectAll(user);
    expect(isDisabled(screen.getByRole("button", { name: "등록" }))).toBe(true);
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(sent.count()).toBe(0);
    await confirmLegalNotice(user, OFFICE_CHECK);
    expect(isDisabled(screen.getByRole("button", { name: "등록" }))).toBe(false);
    await user.click(screen.getByRole("button", { name: "등록" }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith("/office/review"));
    const [fields] = await sent.fields();
    const expected = await catalogConfirmation("OFFICE_REGISTER");
    expect(fields?.legalNoticeItemCode).toEqual([expected.itemCode]);
    expect(fields?.legalNoticeVersion).toEqual([expected.version]);
    expect(fields?.legalNoticeContentHash).toEqual([expected.contentHash]);
    expect(fields?.evidenceType).toHaveLength(3);
  });

  it("안내 문구를 받지 못하면 등록이 막히고 선택한 파일은 그대로 남는다", async () => {
    server.use(
      http.get("/api/legal-notices/catalog", () =>
        errorResponse(500, "INTERNAL_ERROR", "서버 오류"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    await selectAll(user);
    expect((await screen.findByRole("alert")).textContent).toContain("안내 문구");
    expect(isDisabled(screen.getByRole("button", { name: "등록" }))).toBe(true);
    expect(screen.getByText("a.png")).not.toBeNull();
  });

  it("서버가 안내 문구가 바뀌었다고(409) 하면 확인을 풀고 파일은 그대로 두며 다시 확인하게 한다", async () => {
    server.use(
      http.post("/api/office-registrations/:registrationId/evidence", () =>
        errorResponse(409, "LEGAL_NOTICE_STALE", "문구가 바뀌었습니다."),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    await selectAll(user);
    await confirmLegalNotice(user, OFFICE_CHECK);
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(await screen.findByText(/안내 문구가 바뀌었습니다/)).not.toBeNull();
    await waitFor(() =>
      expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).disabled).toBe(false),
    );
    expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).checked).toBe(false);
    expect(isDisabled(screen.getByRole("button", { name: "등록" }))).toBe(true);
    expect(screen.getByText("a.png")).not.toBeNull();
    expect(navigation.replace).not.toHaveBeenCalled();
  });
});

describe.each(REJECTIONS)("서버가 고지 확인 값을 거절하면($name)", (item) => {
  it("사무소 등록 신청은 입력을 보존하고 안내 문구를 보이며 증빙으로 이동하지 않는다", async () => {
    server.use(http.post("/api/office-registrations", () => rejection(item.field, item.code)));
    const user = userEvent.setup();
    await reachDetailsStep(user);
    await confirmLegalNotice(user, OFFICE_CHECK);
    await user.click(screen.getByRole("button", { name: "다음" }));
    expect(await screen.findByText(item.copy)).not.toBeNull();
    await waitFor(() =>
      expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).disabled).toBe(false),
    );
    expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).checked).toBe(item.stillChecked);
    expect((screen.getByLabelText(/^사무소명/) as HTMLInputElement).value).toBe("새사무소");
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("증빙 제출은 선택한 파일을 그대로 두고 안내 문구를 보인다", async () => {
    server.use(
      http.post("/api/office-registrations/:registrationId/evidence", () =>
        rejection(item.field, item.code),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<OfficeEvidenceScreen registrationId={31} entity="INDIVIDUAL" />);
    for (const [label, name] of [
      ["중개사무소 개설등록증", "a.png"],
      ["중개사무소 사업자등록증", "b.png"],
      ["공인중개사 자격증", "c.png"],
    ] as const) {
      await user.upload(
        screen.getByLabelText(label),
        new File([new Uint8Array(10)], name, { type: "image/png" }),
      );
    }
    await confirmLegalNotice(user, OFFICE_CHECK);
    await user.click(screen.getByRole("button", { name: "등록" }));
    expect(await screen.findByText(item.copy)).not.toBeNull();
    await waitFor(() =>
      expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).disabled).toBe(false),
    );
    expect((legalNoticeCheckbox(OFFICE_CHECK) as HTMLInputElement).checked).toBe(item.stillChecked);
    expect(screen.getByText("a.png")).not.toBeNull();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it("참여 신청은 안내 문구를 보인다", async () => {
    server.use(
      http.post("/api/offices/:officeId/memberships", () => rejection(item.field, item.code)),
    );
    const user = userEvent.setup();
    renderOffice(<MembershipRequestForm officeId={5} />);
    await confirmLegalNotice(user);
    await user.click(screen.getByRole("button", { name: "참여 요청" }));
    expect(await screen.findByText(item.copy)).not.toBeNull();
    await waitNoticeReady();
    expect((legalNoticeCheckbox() as HTMLInputElement).checked).toBe(item.stillChecked);
  });

  it("초대 수락은 안내 문구를 보인다", async () => {
    server.use(
      http.post("/api/memberships/:membershipId/accept-invitation", () =>
        rejection(item.field, item.code),
      ),
    );
    setMockOfficeState({ myMembership: membership({ requestSource: "INVITE" }) });
    renderOffice(<MembershipStatusScreen />);
    const form = await screen.findByRole("form", { name: "초대 수락" });
    const user = userEvent.setup();
    await confirmLegalNotice(user, CHECK, form);
    await user.click(within(form).getByRole("button", { name: "초대 수락" }));
    expect(await screen.findByText(item.copy)).not.toBeNull();
    const again = screen.getByRole("form", { name: "초대 수락" });
    await waitNoticeReady(again);
    expect((legalNoticeCheckbox(CHECK, again) as HTMLInputElement).checked).toBe(item.stillChecked);
  });

  it("직원 승인은 안내 문구를 보이고 승인하지 않는다", async () => {
    server.use(
      http.post("/api/memberships/:membershipId/approve", () => rejection(item.field, item.code)),
    );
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
    renderOffice(<MemberRequestsScreen />, { role: "OWNER" });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "신청자 승인" }));
    const dialog = await screen.findByRole("dialog", { name: "신청자님의 참여를 승인합니다." });
    await confirmLegalNotice(user, CHECK, dialog);
    await user.click(within(dialog).getByRole("button", { name: "승인" }));
    expect(await screen.findByText(item.copy)).not.toBeNull();
    expect(getMockOfficeState().members.find((member) => member.membershipId === 20)?.status).toBe(
      "PENDING",
    );
  });
});
