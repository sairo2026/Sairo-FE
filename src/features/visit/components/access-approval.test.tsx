// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import {
  buildMockApproval,
  getMockVisitState,
  resetMockVisitState,
  setMockVisitState,
} from "@/mocks/handlers/visit";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { AccessApprovalScreen } from "./access-approval-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/properties/501/access-approvals",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockVisitState();
  resetMockPropertyState();
});

afterAll(() => stopServer());

async function openForm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "+ 출입승인 등록" }));
  return screen.findByRole("dialog");
}

describe("출입승인 화면", () => {
  it("간단한 안내에서 승인자 개인정보 고지 전문을 펼쳐 확인할 수 있다", async () => {
    const user = userEvent.setup();
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText(/등록하기 전에 승인할 분에게/)).not.toBeNull();
    const summary = screen.getByText("승인자 개인정보 보관 안내 자세히 보기");
    const details = summary.closest("details");
    expect(details?.open).toBe(false);
    await user.click(summary);
    expect(details?.open).toBe(true);
    expect(details?.textContent).toContain("등록한 정보는 출입승인이 끝난 뒤");
  });

  it("로딩 뒤 출입승인 이력과 활성 링크 없음 상태를 보여준다", async () => {
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    expect(screen.getByText("매물 정보를 불러오는 중입니다.")).not.toBeNull();
    expect(await screen.findByText("박점유")).not.toBeNull();
    expect(screen.getByText("대표 승인자")).not.toBeNull();
    expect(await screen.findByText("활성 링크가 없습니다.")).not.toBeNull();
    expect(screen.getByRole("link", { name: "승인자 조건" })).not.toBeNull();
    expect(screen.getByRole("link", { name: "신청 허용" })).not.toBeNull();
  });

  it("없는 매물은 찾을 수 없음 화면을 보여준다", async () => {
    renderOffice(<AccessApprovalScreen propertyId={999} />, { role: "OWNER" });
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
  });

  it("출입승인이 없으면 빈 안내를 보여준다", async () => {
    setMockVisitState({ approvals: [] });
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("등록된 출입승인이 없습니다.")).not.toBeNull();
  });

  it("이력 조회가 거절되면 접근 권한 화면을 보여준다", async () => {
    server.use(http.get("/api/properties/501/access-approvals", () => mockErrors.forbidden()));
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
  });

  it("승인자 링크를 발급하면 원문을 한 번만 보여주고 상태가 바뀐다", async () => {
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<AccessApprovalScreen propertyId={501} />, {
      role: "AGENT",
    });
    await user.click(await screen.findByRole("button", { name: "링크 발급" }));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("발급된 링크") as HTMLInputElement).value).toContain(
      "https://sairo.example.com/approver/",
    );
    expect(within(dialog).getByText(/출입승인당 하나/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "닫기" }));
    expect(await screen.findByRole("button", { name: "링크 재발급" })).not.toBeNull();
    expect(screen.getByText(/마지막 접속 없음/)).not.toBeNull();
    expect(queryClient.getMutationCache().getAll()[0]?.state.data).toBeUndefined();
  });

  it("서버가 기존 승인자 링크 재발급을 허용한 경우에만 재발급을 제공한다", async () => {
    server.use(
      http.get("/api/properties/501/access-approvals/7001/approver-property-link", () =>
        HttpResponse.json({ hasActiveLink: true, linkId: 41, approvalRole: "PRIMARY" }),
      ),
    );
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText(/활성 링크 · 발급/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "링크 재발급" })).toBeNull();
    expect(screen.queryByRole("button", { name: "링크 발급" })).toBeNull();
    expect(screen.getByRole("button", { name: "링크 폐기" })).not.toBeNull();
  });

  it("재발급할 수 없는 상태로 거절되면 안내 후 최신 상태를 받아 재발급 버튼을 감춘다", async () => {
    let statusReads = 0;
    const path = "/api/properties/501/access-approvals/7001/approver-property-link";
    server.use(
      http.get(path, () => {
        statusReads += 1;
        return HttpResponse.json({
          hasActiveLink: statusReads === 1,
          linkId: statusReads === 1 ? 41 : null,
          reissueAllowed: statusReads === 1,
          approvalRole: "PRIMARY",
        });
      }),
      http.post(`${path}/reissue`, () =>
        errorResponse(409, "INVALID_TRANSITION", "진행 중인 방문이 없습니다."),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "링크 재발급" }));
    const confirmation = await screen.findByRole("dialog", {
      name: "승인자 링크를 재발급하시겠습니까?",
    });
    await user.click(within(confirmation).getByRole("button", { name: "재발급" }));

    expect(await screen.findByText(/링크 상태가 바뀌었습니다/)).not.toBeNull();
    await waitFor(() => expect(statusReads).toBe(2));
    await waitFor(() => expect(screen.queryByRole("button", { name: "링크 재발급" })).toBeNull());
    expect(screen.queryByLabelText("발급된 링크")).toBeNull();
  });

  it("다른 탭에서 승인자 링크가 바뀌면 서버 상태를 다시 가져온다", async () => {
    let statusReads = 0;
    const reissueIds: Array<string | null> = [];
    const path = "/api/properties/501/access-approvals/7001/approver-property-link";
    server.use(
      http.get(path, () => {
        statusReads += 1;
        return HttpResponse.json({
          hasActiveLink: true,
          linkId: statusReads === 1 ? 41 : 42,
          reissueAllowed: true,
          approvalRole: "PRIMARY",
        });
      }),
      http.post(`${path}/reissue`, ({ request }) => {
        reissueIds.push(new URL(request.url).searchParams.get("expectedLinkId"));
        return errorResponse(409, "VERSION_CONFLICT", "이미 다른 링크로 바뀌었습니다.");
      }),
    );
    const user = userEvent.setup();
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "링크 재발급" }));
    const confirmation = await screen.findByRole("dialog", {
      name: "승인자 링크를 재발급하시겠습니까?",
    });
    await user.click(within(confirmation).getByRole("button", { name: "재발급" }));

    expect(await screen.findByText(/링크 상태가 바뀌었습니다/)).not.toBeNull();
    await waitFor(() => expect(statusReads).toBe(2));
    expect(reissueIds).toEqual(["41"]);
    expect(screen.queryByLabelText("발급된 링크")).toBeNull();
  });

  it("승인자 연락처가 내려온 출입승인에만 전화 연결을 붙인다", async () => {
    setMockVisitState({
      approvals: [
        buildMockApproval({
          approvalId: 7001,
          propertyId: 501,
          approverName: "박점유",
          approverPhone: "010-2222-3333",
        }),
        buildMockApproval({
          approvalId: 7002,
          propertyId: 501,
          approverName: "번호없음",
          approverPhone: null,
        }),
      ],
    });
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    const call = await screen.findByRole("link", { name: "박점유님께 전화" });
    expect(call.getAttribute("href")).toBe("tel:01022223333");
    expect(screen.queryByRole("link", { name: "번호없음님께 전화" })).toBeNull();
    // 번호 글자는 화면에 새로 늘어놓지 않는다.
    expect(screen.queryByText(/010-2222-3333/)).toBeNull();
  });

  it("연락처가 없는 출입승인도 링크를 발급할 수 있다", async () => {
    setMockVisitState({
      approvals: [buildMockApproval({ approvalId: 7002, propertyId: 501, approverPhone: null })],
    });
    const user = userEvent.setup();
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    const issue = await screen.findByRole("button", { name: "링크 발급" });
    expect(issue.getAttribute("aria-disabled")).not.toBe("true");
    await user.click(issue);
    expect(await screen.findByRole("dialog")).not.toBeNull();
  });

  it("공동 승인자 출입승인은 읽기 전용 링크라고 안내하고 신청 허용 진입점이 없다", async () => {
    setMockVisitState({
      approvals: [
        buildMockApproval({ approvalId: 7003, propertyId: 501, approvalRole: "CO_APPROVER" }),
      ],
    });
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("공동 승인자 링크는 읽기 전용입니다.")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "신청 허용" })).toBeNull();
  });

  it("링크 발급이 서버에서 거절되면 오류를 보여준다", async () => {
    server.use(
      http.post("/api/properties/501/access-approvals/7001/approver-property-link", () =>
        errorResponse(409, "INVALID_TRANSITION", "상태"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "링크 발급" }));
    expect(await screen.findByText(/지금 상태에서는 처리할 수 없습니다/)).not.toBeNull();
  });

  it("활성 링크를 폐기한다", async () => {
    setMockVisitState({
      approverLinks: {
        7001: {
          linkId: 1,
          issuedAt: "2026-11-10T09:00:00+09:00",
          expiresAt: "2026-11-17T09:00:00+09:00",
          lastAccessedAt: null,
        },
      },
    });
    const user = userEvent.setup();
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "링크 폐기" }));
    const confirm = await screen.findByRole("dialog");
    expect(within(confirm).getByText("승인자 링크를 폐기하시겠습니까?")).not.toBeNull();
    await user.click(within(confirm).getByRole("button", { name: "폐기" }));
    await waitFor(() => expect(getMockVisitState().approverLinks[7001]).toBeUndefined());
    expect(await screen.findByText("활성 링크가 없습니다.")).not.toBeNull();
  });

  it("철회된 출입승인은 철회 정보만 보여주고 링크 버튼이 없다", async () => {
    setMockVisitState({
      approvals: [
        buildMockApproval({
          approvalId: 7004,
          propertyId: 501,
          revokedAt: "2026-11-09T10:00:00+09:00",
          revocationReason: "점유자 변경",
        }),
      ],
    });
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("철회됨")).not.toBeNull();
    expect(screen.getByText(/점유자 변경/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "링크 발급" })).toBeNull();
  });

  it("중개보조원에게는 링크 발급 영역이 없고 안내만 보인다", async () => {
    setMockVisitState({ callerRole: "DEPUTY" });
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "DEPUTY" });
    expect(
      await screen.findByText(
        /승인자 링크는 승인된 대표와 자격번호가 있는 직원\(소속공인중개사\)만/,
      ),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "링크 발급" })).toBeNull();
  });

  it("출입승인 등록은 이름과 연락처를 검사한다", async () => {
    const user = userEvent.setup();
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    const dialog = await openForm(user);
    await user.click(within(dialog).getByRole("button", { name: "등록" }));
    expect(await within(dialog).findByText("승인자 이름을 입력해 주세요.")).not.toBeNull();
    expect(within(dialog).getByText("승인자 본인 입력은 연락처가 필요합니다.")).not.toBeNull();
  });

  it("공동 승인자로 출입승인을 등록한다", async () => {
    const user = userEvent.setup();
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    const dialog = await openForm(user);
    await user.type(within(dialog).getByLabelText("승인자 이름"), "정관리");
    await user.type(within(dialog).getByLabelText("승인자 연락처"), "01011112222");
    await user.click(within(dialog).getByLabelText("공동 승인자"));
    fireEvent.change(within(dialog).getByLabelText("승인 종료일"), {
      target: { value: "2099-12-31" },
    });
    await user.click(within(dialog).getByRole("button", { name: "등록" }));
    await waitFor(() => expect(getMockVisitState().approvals).toHaveLength(2));
    expect(getMockVisitState().approvals[0]?.approvalRole).toBe("CO_APPROVER");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("같은 기간 대표 승인자가 이미 있으면 서버 오류를 안내한다", async () => {
    const user = userEvent.setup();
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    const dialog = await openForm(user);
    await user.type(within(dialog).getByLabelText("승인자 이름"), "정대표");
    await user.type(within(dialog).getByLabelText("승인자 연락처"), "01033334444");
    fireEvent.change(within(dialog).getByLabelText("승인 시작일"), {
      target: { value: "2026-11-05" },
    });
    fireEvent.change(within(dialog).getByLabelText("승인 종료일"), {
      target: { value: "2099-12-31" },
    });
    await user.click(within(dialog).getByRole("button", { name: "등록" }));
    expect(await within(dialog).findByText(/대표 승인자 출입승인이 이미 있습니다/)).not.toBeNull();
  });

  it("대리 입력은 실제 확인 시각을 요구한다", async () => {
    const user = userEvent.setup();
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "AGENT" });
    const dialog = await openForm(user);
    await user.click(within(dialog).getByLabelText("중개사 대리 입력"));
    expect(within(dialog).getByLabelText("확인한 날짜")).not.toBeNull();
    fireEvent.change(within(dialog).getByLabelText("확인한 날짜"), {
      target: { value: "2099-01-01" },
    });
    await user.type(within(dialog).getByLabelText("승인자 이름"), "정대리");
    await user.click(within(dialog).getByRole("button", { name: "등록" }));
    expect(await within(dialog).findByText("확인 시각은 현재 이후일 수 없습니다.")).not.toBeNull();
  });

  it("읽기 전용 상태에서는 등록 버튼이 막힌다", async () => {
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER", isReadOnly: true });
    expect(
      (await screen.findByRole("button", { name: "+ 출입승인 등록" })).getAttribute(
        "aria-disabled",
      ),
    ).toBe("true");
  });

  it("요청이 많으면 잠시 후 다시 시도하라는 화면을 보여준다", async () => {
    server.use(http.get("/api/properties/501/access-approvals", () => mockErrors.rateLimited(10)));
    renderOffice(<AccessApprovalScreen propertyId={501} />, { role: "OWNER" });
    expect(await screen.findByText("요청이 너무 많습니다")).not.toBeNull();
  });
});
