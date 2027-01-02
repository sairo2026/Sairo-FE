// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockVisitState, setMockVisitState } from "@/mocks/handlers/visit";
import {
  buildMockReceivedOffer,
  getMockCobrokerageState,
  resetMockCobrokerageState,
  setMockCobrokerage,
} from "@/mocks/handlers/visit-cobrokerage";
import {
  getMockVisitRequestState,
  resetMockVisitRequestState,
} from "@/mocks/handlers/visit-request";
import { resetMockIdempotency } from "@/mocks/idempotency";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { ApplyGrantsScreen } from "./apply-grants-screen";
import { ReceivedGrantsScreen } from "./received-grants-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/granted-properties",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockCobrokerageState();
  resetMockVisitState();
  resetMockVisitRequestState();
  resetMockIdempotency();
});

afterAll(() => stopServer());

function required<T>(item: T | undefined): T {
  if (item === undefined) throw new Error("찾는 항목이 없습니다.");
  return item;
}

const OFFERS = "/api/properties/501/access-approvals/7001/cobrokerage-offers";
const afterDoubleClickGuard = () => new Promise((resolve) => setTimeout(resolve, 350));
const showSent = () =>
  renderOffice(<ApplyGrantsScreen propertyId={501} approvalId={7001} />, { role: "OWNER" });

async function fillOffer(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "공동중개 제안" }));
  const dialog = await screen.findByRole("dialog", { name: "공동중개 제안" });
  await user.type(within(dialog).getByLabelText("사무소명"), "땡땡");
  const options = await within(dialog).findAllByRole("option", { name: /땡땡사무소/ });
  await user.click(required(options.find((item) => item.textContent?.includes("성북구"))));
  return dialog;
}

describe("보낸 공동중개 제안", () => {
  it("제안 방식을 쓰지 않는 서버에서는 지금처럼 바로 허용한다", async () => {
    showSent();
    expect(await screen.findByRole("button", { name: "허용 추가" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "보낸 공동중개 제안" })).toBeNull();
  });

  it("제안 조회가 없는 서버에서도 지금처럼 바로 허용한다", async () => {
    server.use(http.get(OFFERS, () => mockErrors.notFound()));
    const user = userEvent.setup();
    showSent();
    await user.click(await screen.findByRole("button", { name: "허용 추가" }));
    expect(await screen.findByRole("dialog", { name: "신청 허용 추가" })).toBeTruthy();
  });

  it("공유할 정보를 골라 제안하고 허용은 아직 만들지 않는다", async () => {
    setMockCobrokerage({ enabled: true });
    const user = userEvent.setup();
    showSent();
    const dialog = await fillOffer(user);
    expect(within(dialog).getByText(/중개보수 약정은 따로 정해 주세요/)).toBeTruthy();
    await user.click(within(dialog).getByRole("checkbox", { name: "거래 금액" }));
    await user.click(within(dialog).getByRole("button", { name: "제안 보내기" }));
    expect(await screen.findByText(/공동중개를 제안했습니다/)).toBeTruthy();
    const list = await screen.findByRole("list", { name: "보낸 제안 목록" });
    expect(within(list).getByText("답을 기다림")).toBeTruthy();
    expect(within(list).getByText(/공유 거래 금액/)).toBeTruthy();
    expect(getMockVisitRequestState().grants).toHaveLength(0);
  });

  it("제안 결과를 모르면 같은 키로만 다시 보낸다", async () => {
    setMockCobrokerage({ enabled: true });
    const keys: Array<string | null> = [];
    server.use(
      http.post(OFFERS, ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        return keys.length === 1 ? HttpResponse.error() : undefined;
      }),
    );
    const user = userEvent.setup();
    showSent();
    const dialog = await fillOffer(user);
    await user.click(within(dialog).getByRole("button", { name: "제안 보내기" }));
    expect(await within(dialog).findByText(/아직 확인하지 못했습니다/)).toBeTruthy();
    await afterDoubleClickGuard();
    await user.click(within(dialog).getByRole("button", { name: "결과 다시 확인" }));
    expect(await screen.findByText(/공동중개를 제안했습니다/)).toBeTruthy();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(getMockCobrokerageState().sent).toHaveLength(1);
  });

  it("답을 기다리는 제안을 취소한다", async () => {
    setMockCobrokerage({
      sent: [
        {
          offerId: 6100,
          state: "PENDING",
          granteeOfficeName: "한강부동산",
          scope: "OFFICE",
          shareItems: [],
          offeredAt: "2026-12-20T09:00:00+09:00",
          respondBy: "2026-12-27T09:00:00+09:00",
        },
      ],
    });
    const user = userEvent.setup();
    showSent();
    // 제안 방식이 꺼져도 남은 제안은 보이고 취소할 수 있다.
    await user.click(await screen.findByRole("button", { name: "한강부동산 제안 취소" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "제안 취소" }));
    expect(await screen.findByText("제안을 취소했습니다.")).toBeTruthy();
    expect(getMockCobrokerageState().sent[0]?.state).toBe("CANCELLED");
  });
});

describe("받은 공동중개 제안", () => {
  const show = (role: "OWNER" | "AGENT" | "DEPUTY" = "OWNER") =>
    renderOffice(<ReceivedGrantsScreen />, { role });

  it("기능이 없고 남은 제안도 없으면 영역을 보이지 않는다", async () => {
    show();
    expect(await screen.findByText("허용받은 매물이 없습니다.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "받은 공동중개 제안" })).toBeNull();
  });

  it("수락하면 공유받은 매물 정보를 볼 수 있고 끝낼 수 있다", async () => {
    setMockCobrokerage({ enabled: true, received: [buildMockReceivedOffer({ offerId: 6001 })] });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "정릉부동산 제안 수락" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "수락" }));
    await user.click(await screen.findByRole("button", { name: "정릉부동산 매물 정보 보기" }));
    const dialog = screen.getByRole("dialog", { name: "공유받은 매물 정보" });
    expect(await within(dialog).findByText(/850,000,000원/)).toBeTruthy();
    expect(within(dialog).getByText("공유하지 않음")).toBeTruthy();
    const closers = within(dialog).getAllByRole("button", { name: "닫기" });
    await user.click(required(closers[closers.length - 1]));
    await user.click(screen.getByRole("button", { name: "정릉부동산 공동중개 끝내기" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "끝내기" }));
    await waitFor(() => expect(getMockCobrokerageState().received[0]?.state).toBe("ENDED"));
  });

  it("답할 수 없는 사람에게는 이유를 알리고 버튼을 보이지 않는다", async () => {
    setMockCobrokerage({
      enabled: true,
      received: [buildMockReceivedOffer({ offerId: 6001, canRespond: false })],
    });
    show("AGENT");
    expect(await screen.findByText(/사무소 전체에 온 제안은 대표가 답합니다/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /제안 수락/ })).toBeNull();
  });

  it("읽기만 가능한 상태에서는 수락·거절·끝내기를 모두 막고 매물 정보만 볼 수 있다", async () => {
    setMockCobrokerage({
      enabled: true,
      received: [
        buildMockReceivedOffer({ offerId: 6001 }),
        buildMockReceivedOffer({ offerId: 6002, state: "ACCEPTED", ownerOfficeName: "한강부동산" }),
      ],
    });
    renderOffice(<ReceivedGrantsScreen />, { role: "OWNER", isReadOnly: true });
    const isDisabled = (name: string) =>
      screen.getByRole<HTMLButtonElement>("button", { name }).disabled;
    await screen.findByRole("button", { name: "정릉부동산 제안 수락" });
    expect(isDisabled("정릉부동산 제안 수락")).toBe(true);
    expect(isDisabled("정릉부동산 제안 거절")).toBe(true);
    expect(isDisabled("한강부동산 공동중개 끝내기")).toBe(true);
    expect(isDisabled("한강부동산 매물 정보 보기")).toBe(false);
  });

  it("그 사이 기간이 지났으면 이유를 알리고 목록을 새로 불러온다", async () => {
    setMockCobrokerage({ enabled: true, received: [buildMockReceivedOffer({ offerId: 6001 })] });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "정릉부동산 제안 수락" }));
    setMockCobrokerage({
      received: [buildMockReceivedOffer({ offerId: 6001, state: "EXPIRED" })],
    });
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "수락" }));
    expect(await screen.findByText(/이미 답했거나 기간이 지났는지/)).toBeTruthy();
    expect(await screen.findByText("답할 기간 지남")).toBeTruthy();
  });

  it("중개보조원에게는 보이지 않는다", async () => {
    setMockVisitState({ callerRole: "DEPUTY" });
    setMockCobrokerage({ enabled: true, received: [buildMockReceivedOffer({ offerId: 6001 })] });
    show("DEPUTY");
    expect(await screen.findByText("이 화면은 이 계정에는 제공되지 않습니다.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "받은 공동중개 제안" })).toBeNull();
  });
});
