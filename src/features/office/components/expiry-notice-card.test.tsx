// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { MOCK_ACTIVE_CONTEXT, resetMockAuthState, setMockAuthContext } from "@/mocks/handlers/auth";
import {
  getMockOfficeState,
  resetMockOfficeState,
  setMockOfficeState,
} from "@/mocks/handlers/office";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { ExpiryNoticeCard } from "./expiry-notice-card";

const POLICY_URL = "/api/offices/current/expiry-notice-policy";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOfficeState();
  resetMockAuthState();
});

afterAll(() => stopServer());

function actAsOwner() {
  setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role: "OWNER" });
}

/** 저장 요청 본문을 모아 두고 응답은 기본 모의 서버와 같게 돌려준다. */
function captureWrites() {
  const bodies: unknown[] = [];
  server.use(
    http.put(POLICY_URL, async ({ request }) => {
      const body = (await request.json()) as { leadDays: number[] | null };
      bodies.push(body);
      setMockOfficeState({ expiryNoticeLeadDays: body.leadDays });
      return HttpResponse.json({
        leadDays: body.leadDays ?? [90, 30, 7],
        defaultLeadDays: [90, 30, 7],
        custom: body.leadDays !== null,
      });
    }),
  );
  return bodies;
}

describe("임대 만기 알림 카드", () => {
  it("불러오는 동안 안내하고 기본값과 알림 시점을 보여준다", async () => {
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    expect(screen.getByText("만기 알림 설정을 불러오는 중입니다.")).not.toBeNull();
    expect(await screen.findByText("기본값")).not.toBeNull();
    const list = screen.getByRole("list", { name: "현재 알림 시점" });
    expect(Array.from(list.querySelectorAll("li")).map((li) => li.textContent)).toEqual([
      "만기 90일 전",
      "만기 30일 전",
      "만기 7일 전",
    ]);
    expect(
      screen.getByText(
        "만기 알림은 설정한 날짜에 담당 중개사와 대표에게 계약마다 한 번씩 보냅니다.",
      ),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "기본값으로 되돌리기" })).toBeNull();
  });

  it("사용자 지정이면 지정 표시와 기본값을 함께 보여준다", async () => {
    setMockOfficeState({ expiryNoticeLeadDays: [120, 90, 60, 30] });
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    expect(await screen.findByText("사용자 지정")).not.toBeNull();
    const list = screen.getByRole("list", { name: "현재 알림 시점" });
    expect(Array.from(list.querySelectorAll("li")).map((li) => li.textContent)).toEqual([
      "만기 120일 전",
      "만기 90일 전",
      "만기 60일 전",
      "만기 30일 전",
    ]);
    expect(screen.getByText("기본값은 만기 90일·30일·7일 전입니다.")).not.toBeNull();
    expect(screen.getByRole("button", { name: "기본값으로 되돌리기" })).not.toBeNull();
  });

  it("고른 시점을 중복 없이 큰 값부터 정렬해 저장하고 목록을 갱신한다", async () => {
    actAsOwner();
    const bodies = captureWrites();
    const user = userEvent.setup();
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "알림 기간 변경" }));

    expect(screen.getByRole("button", { name: "만기 90일 전" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    await user.click(screen.getByRole("button", { name: "만기 120일 전" }));
    await user.click(screen.getByRole("button", { name: "만기 60일 전" }));
    await user.click(screen.getByRole("button", { name: "만기 7일 전" }));
    await user.type(screen.getByLabelText("직접 입력"), "45");
    await user.click(screen.getByRole("button", { name: "추가" }));
    // 이미 고른 값을 다시 입력해도 늘어나지 않는다.
    await user.type(screen.getByLabelText("직접 입력"), "90");
    await user.click(screen.getByRole("button", { name: "추가" }));
    expect(screen.getByText("만기 120일·90일·60일·45일·30일 전")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByText(/만기 알림 기간을 저장했습니다/)).not.toBeNull();
    expect(bodies).toEqual([{ leadDays: [120, 90, 60, 45, 30] }]);
    const list = await screen.findByRole("list", { name: "현재 알림 시점" });
    await waitFor(() =>
      expect(Array.from(list.querySelectorAll("li")).map((li) => li.textContent)).toEqual([
        "만기 120일 전",
        "만기 90일 전",
        "만기 60일 전",
        "만기 45일 전",
        "만기 30일 전",
      ]),
    );
    expect(screen.getByText("사용자 지정")).not.toBeNull();
  });

  it("직접 입력에서 Enter를 누르면 저장하지 않고 시점만 더한다", async () => {
    actAsOwner();
    const bodies = captureWrites();
    const user = userEvent.setup();
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "알림 기간 변경" }));
    await user.type(screen.getByLabelText("직접 입력"), "200{Enter}");
    expect(screen.getByText("만기 200일·90일·30일·7일 전")).not.toBeNull();
    expect(bodies).toEqual([]);
  });

  it("아무것도 고르지 않으면 저장하지 않고 안내한다", async () => {
    actAsOwner();
    const bodies = captureWrites();
    const user = userEvent.setup();
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "알림 기간 변경" }));
    for (const day of [90, 30, 7]) {
      await user.click(screen.getByRole("button", { name: `만기 ${day}일 전` }));
    }
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "알림 시점을 1개 이상 골라 주세요.",
    );
    expect(bodies).toEqual([]);
  });

  it("7개째 시점은 더하지 못하고 최대 6개 안내를 보여준다", async () => {
    actAsOwner();
    const user = userEvent.setup();
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "알림 기간 변경" }));
    for (const day of [120, 60, 14]) {
      await user.click(screen.getByRole("button", { name: `만기 ${day}일 전` }));
    }
    await user.type(screen.getByLabelText("직접 입력"), "45");
    await user.click(screen.getByRole("button", { name: "추가" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "알림 시점은 최대 6개까지 고를 수 있습니다.",
    );
    expect(screen.queryByRole("button", { name: "만기 45일 전" })).toBeNull();
    expect(screen.getByText("만기 120일·90일·60일·30일·14일·7일 전")).not.toBeNull();
  });

  it("0일과 366일 이상과 빈 입력은 범위 안내를 보여준다", async () => {
    actAsOwner();
    const user = userEvent.setup();
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "알림 기간 변경" }));
    await user.click(screen.getByRole("button", { name: "추가" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "알림 시점을 일수로 입력해 주세요.",
    );
    for (const value of ["0", "366"]) {
      await user.clear(screen.getByLabelText("직접 입력"));
      await user.type(screen.getByLabelText("직접 입력"), value);
      await user.click(screen.getByRole("button", { name: "추가" }));
      expect((await screen.findByRole("alert")).textContent).toBe(
        "알림 시점은 1일부터 365일 사이의 숫자로 입력해 주세요.",
      );
    }
  });

  it("취소하면 고르던 내용을 버리고 현재 설정으로 돌아간다", async () => {
    actAsOwner();
    const user = userEvent.setup();
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "알림 기간 변경" }));
    await user.click(screen.getByRole("button", { name: "만기 120일 전" }));
    await user.click(screen.getByRole("button", { name: "취소" }));
    expect(
      screen.getByRole("list", { name: "현재 알림 시점" }).querySelectorAll("li"),
    ).toHaveLength(3);
  });

  it("기본값으로 되돌리면 null을 보내고 기본값 표시로 돌아간다", async () => {
    actAsOwner();
    setMockOfficeState({ expiryNoticeLeadDays: [120, 60] });
    const bodies = captureWrites();
    const user = userEvent.setup();
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "기본값으로 되돌리기" }));
    expect(
      await screen.findByText("기본값(만기 90일·30일·7일 전)으로 되돌렸습니다."),
    ).not.toBeNull();
    expect(bodies).toEqual([{ leadDays: null }]);
    expect(await screen.findByText("기본값")).not.toBeNull();
    expect(getMockOfficeState().expiryNoticeLeadDays).toBeNull();
  });

  it("대표가 아니면 읽기 전용으로 보여준다", async () => {
    setMockOfficeState({ expiryNoticeLeadDays: [120, 60] });
    renderOffice(<ExpiryNoticeCard />, { role: "AGENT" });
    expect(await screen.findByText("만기 120일 전")).not.toBeNull();
    expect(screen.getByText("알림 기간은 대표만 바꿀 수 있습니다.")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "알림 기간 변경" })).toBeNull();
    expect(screen.queryByRole("button", { name: "기본값으로 되돌리기" })).toBeNull();
  });

  it("읽기 전용 상태의 대표에게는 변경 버튼을 숨긴다", async () => {
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER", isReadOnly: true });
    expect(await screen.findByText("만기 90일 전")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "알림 기간 변경" })).toBeNull();
  });

  it("서버가 대표가 아니라며 거절하면 권한 안내를 보여주고 편집 상태를 유지한다", async () => {
    // 모의 로그인 역할이 대표가 아니므로 모의 서버가 403으로 답한다.
    const user = userEvent.setup();
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "알림 기간 변경" }));
    await user.click(screen.getByRole("button", { name: "만기 120일 전" }));
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect((await screen.findByRole("alert")).textContent).toBe("이 작업을 할 권한이 없습니다.");
    expect(screen.getByRole("button", { name: "저장" })).not.toBeNull();
  });

  it("저장이 서버 오류로 실패하면 다시 시도할 수 있게 편집 상태를 유지한다", async () => {
    server.use(http.put(POLICY_URL, () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "알림 기간 변경" }));
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "서버에서 요청을 처리하지 못했습니다",
    );
    expect(screen.getByRole("button", { name: "저장" })).not.toBeNull();
  });

  it("서버가 검증 오류를 돌려주면 그 안내를 보여준다", async () => {
    server.use(
      http.put(POLICY_URL, () =>
        mockErrors.validation([
          { field: "leadDays", code: "INVALID_VALUE", message: "서버: 범위" },
        ]),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "알림 기간 변경" }));
    await user.click(screen.getByRole("button", { name: "저장" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("올바르지 않은 값입니다");
    expect(screen.queryByText(/서버:/)).toBeNull();
  });

  it("조회가 실패하면 오류를 안내하고 다시 시도하면 불러온다", async () => {
    server.use(http.get(POLICY_URL, () => mockErrors.server(), { once: true }));
    const user = userEvent.setup();
    renderOffice(<ExpiryNoticeCard />, { role: "OWNER" });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "서버에서 요청을 처리하지 못했습니다",
    );
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("만기 90일 전")).not.toBeNull();
  });
});
