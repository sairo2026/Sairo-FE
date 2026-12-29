// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { MOCK_ACTIVE_CONTEXT, resetMockAuthState, setMockAuthContext } from "@/mocks/handlers/auth";
import {
  enableMockContractNotices,
  resetMockContractNotices,
} from "@/mocks/handlers/contract-notices";
import { resetMockOfficeState } from "@/mocks/handlers/office";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { ContractNoticeCard } from "./contract-notice-card";
import { ExpiryNoticeCard } from "./expiry-notice-card";

const PATH = "/api/offices/current/contract-notice-timings";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockContractNotices();
  resetMockOfficeState();
  resetMockAuthState();
});

afterAll(() => stopServer());

function open(role: "OWNER" | "AGENT") {
  setMockAuthContext({ ...MOCK_ACTIVE_CONTEXT, role });
  return renderOffice(
    <>
      <ExpiryNoticeCard />
      <ContractNoticeCard />
    </>,
    { role },
  );
}

/** 저장 본문을 모으고 응답은 모의 서버에 맡긴다. */
function captureWrites() {
  const sent: Array<{ kind: string; body: unknown }> = [];
  server.use(
    http.put(`${PATH}/:kind`, async ({ params, request }) => {
      sent.push({ kind: String(params.kind), body: await request.clone().json() });
      return undefined;
    }),
  );
  return sent;
}

describe("계약 일정 알림 카드", () => {
  it("기능이 꺼졌거나 없는 서버에서는 카드를 만들지 않는다", async () => {
    open("OWNER");
    await screen.findByText("기본값");
    expect(screen.queryByText("계약 일정 알림")).toBeNull();
    cleanup();
    server.use(http.get(PATH, () => mockErrors.notFound()));
    open("OWNER");
    await screen.findByText("기본값");
    expect(screen.queryByText("계약 일정 알림")).toBeNull();
  });

  it("종류별 시점을 보이고 법정 기한 알림은 제공하지 않는다고 적는다", async () => {
    enableMockContractNotices();
    open("OWNER");
    expect(await screen.findByText("중도금 7일·1일 전")).not.toBeNull();
    expect(screen.getByText("잔금 7일·1일 전")).not.toBeNull();
    expect(screen.getByText("입주 7일·1일 전")).not.toBeNull();
    expect(
      screen.getByText(/법정 기한 알림은 제공하지 않습니다.*법에 따른 통지를 대신하지 않습니다/),
    ).not.toBeNull();
    // 만기 시점은 위의 임대 만기 알림 카드 한 곳에서만 바꾼다.
    expect(screen.queryByRole("button", { name: /만기 알림 시점 변경/ })).toBeNull();
  });

  it("대표가 시점을 바꾸고, 모두 풀어 받지 않게 하고, 기본값으로 되돌린다", async () => {
    enableMockContractNotices();
    const sent = captureWrites();
    const user = userEvent.setup();
    open("OWNER");
    await user.click(await screen.findByRole("button", { name: "잔금 알림 시점 변경" }));
    await user.click(screen.getByRole("button", { name: "잔금 14일 전" }));
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByText("잔금 알림 시점을 저장했습니다.")).not.toBeNull();
    expect(screen.getByText("잔금 14일·7일·1일 전")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "잔금 알림 시점 변경" }));
    for (const day of [14, 7, 1]) {
      await user.click(screen.getByRole("button", { name: `잔금 ${day}일 전` }));
    }
    await user.click(screen.getByRole("button", { name: "저장" }));
    expect(await screen.findByText("잔금 알림을 받지 않도록 저장했습니다.")).not.toBeNull();
    expect(screen.getByText("알림을 받지 않음")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "잔금 알림 기본값으로 되돌리기" }));
    expect(await screen.findByText("잔금 7일·1일 전")).not.toBeNull();
    expect(sent).toEqual([
      { kind: "BALANCE", body: { leadDays: [14, 7, 1] } },
      { kind: "BALANCE", body: { leadDays: [] } },
      { kind: "BALANCE", body: { leadDays: null } },
    ]);
  });

  it("지금 알림이 가지 않는 종류는 그렇게 표시한다", async () => {
    enableMockContractNotices();
    server.use(
      http.get(PATH, () =>
        HttpResponse.json({
          enabled: true,
          items: [
            {
              kind: "MOVE_IN",
              leadDays: [7],
              defaultLeadDays: [7],
              custom: false,
              active: false,
              minItems: 0,
              maxItems: 6,
              maxLeadDays: 90,
            },
          ],
        }),
      ),
    );
    open("AGENT");
    const row = (await screen.findByRole("heading", { name: "입주" })).closest("li");
    expect(within(row as HTMLElement).getByText("지금은 보내지 않음")).not.toBeNull();
  });

  it("직원은 볼 수만 있다", async () => {
    enableMockContractNotices();
    open("AGENT");
    await screen.findByText("잔금 7일·1일 전");
    expect(screen.getByText("알림 시점은 대표만 바꿀 수 있습니다.")).not.toBeNull();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /알림 시점 변경/ })).toBeNull(),
    );
  });
});
