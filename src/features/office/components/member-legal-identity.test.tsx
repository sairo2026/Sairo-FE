// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { MembershipDetailWithIdentity } from "@/lib/api/contracts/member-legal-identity.schema";
import { errorResponse } from "@/mocks/error-responses";
import {
  getMockOfficeState,
  resetMockOfficeState,
  setMockOfficeState,
} from "@/mocks/handlers/office";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { MemberDetailScreen } from "./member-detail-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/members/2",
}));

const RECORD_PATH = "/api/offices/:officeId/memberships/:membershipId/legal-identity";

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOfficeState();
});
afterAll(() => stopServer());

function setDetail(patch: Partial<MembershipDetailWithIdentity>) {
  setMockOfficeState({ detail: { ...getMockOfficeState().detail, ...patch } });
}

async function openCard(isReadOnly = false) {
  renderOffice(<MemberDetailScreen membershipId={2} />, { role: "OWNER", isReadOnly });
  return screen.findByRole("heading", { name: "법적 신분 확인" });
}

async function choose(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.selectOptions(screen.getByLabelText("확인한 법적 신분"), label);
}

const save = () => screen.getByRole("button", { name: "확인 내용 저장" });

describe("구성원 법적 신분 확인", () => {
  it("왜 필요한지와 선택 사항임을 알리고, 대표 확인을 표시해야 저장한다", async () => {
    const requests: Array<{ body: unknown; version: string | null }> = [];
    server.use(
      http.put(RECORD_PATH, async ({ request }) => {
        requests.push({
          body: await request.clone().json(),
          version: request.headers.get("If-Match"),
        });
        return undefined;
      }),
    );
    const user = userEvent.setup();
    await openCard();
    expect(screen.getByText("확인 필요")).not.toBeNull();
    expect(screen.getByText(/기록하지 않아도 직원은 지금처럼 일할 수 있고/)).not.toBeNull();
    await choose(user, "중개보조원 아님");
    await user.click(save());
    expect(requests).toEqual([]);
    await user.click(screen.getByLabelText("대표인 제가 직접 확인한 내용입니다."));
    await user.click(save());
    expect(await screen.findByText("법적 신분을 기록했습니다.")).not.toBeNull();
    expect(requests).toEqual([
      { body: { legalIdentity: "NOT_ASSISTANT", ownerConfirmed: true }, version: "5" },
    ]);
    await waitFor(() => expect(screen.queryByText("확인 필요")).toBeNull());
    // 이미 남긴 기록은 아직 확인하지 못함으로 되돌릴 수 있다.
    const select = screen.getByLabelText("확인한 법적 신분");
    expect(within(select).getByRole("option", { name: "아직 확인하지 못함" })).not.toBeNull();
  });

  it("계정 권한과 맞지 않는 신분은 보내지 않고 이유를 알린다", async () => {
    const user = userEvent.setup();
    await openCard();
    await choose(user, "중개보조원");
    expect(screen.getByText(/중개보조원으로 기록할 수 없습니다/)).not.toBeNull();
    expect(screen.queryByLabelText("대표인 제가 직접 확인한 내용입니다.")).toBeNull();
    expect((save() as HTMLButtonElement).disabled).toBe(true);
  });

  it("중개보조원 계정은 중개보조원으로 기록한다", async () => {
    setDetail({ role: "DEPUTY" });
    const user = userEvent.setup();
    await openCard();
    await choose(user, "중개보조원");
    await user.click(screen.getByLabelText("대표인 제가 직접 확인한 내용입니다."));
    await user.click(save());
    expect(await screen.findByText("법적 신분을 기록했습니다.")).not.toBeNull();
    expect(getMockOfficeState().detail.legalIdentity).toBe("ASSISTANT");
  });

  it.each([
    [409, "VERSION_CONFLICT", /그사이 구성원 정보가 바뀌었습니다/],
    [409, "LEGAL_IDENTITY_ROLE_MISMATCH", /직원의 계정 권한이 바뀌어/],
    [500, "INTERNAL_ERROR", /저장 결과를 확인하지 못했습니다/],
  ])("%s %s이면 이유를 구분해 알리고 다시 확인받는다", async (status, code, message) => {
    server.use(http.put(RECORD_PATH, () => errorResponse(status, code, "오류")));
    const user = userEvent.setup();
    await openCard();
    await choose(user, "중개보조원 아님");
    await user.click(screen.getByLabelText("대표인 제가 직접 확인한 내용입니다."));
    await user.click(save());
    expect(await screen.findByText(message)).not.toBeNull();
    await waitFor(() =>
      expect(
        (screen.getByLabelText("대표인 제가 직접 확인한 내용입니다.") as HTMLInputElement).checked,
      ).toBe(false),
    );
  });

  it("저장된 뒤 응답만 잃으면 저장된 기록을 보여 주고 앞선 선택과 확인을 비운다", async () => {
    let requests = 0;
    server.use(
      http.put(RECORD_PATH, () => {
        requests += 1;
        setDetail({
          legalIdentity: "NOT_ASSISTANT",
          legalIdentityConfirmedAt: "2026-11-10T09:00:00+09:00",
          legalIdentityNeedsConfirmation: false,
          version: getMockOfficeState().detail.version + 1,
        });
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    await openCard();
    await choose(user, "중개보조원 아님");
    await user.click(screen.getByLabelText("대표인 제가 직접 확인한 내용입니다."));
    await user.click(save());
    await waitFor(() => expect(screen.queryByText("확인 필요")).toBeNull());
    expect(screen.getByRole("alert")).not.toBeNull();
    const select = screen.getByLabelText<HTMLSelectElement>("확인한 법적 신분");
    await waitFor(() => expect(select.disabled).toBe(false));
    expect(select.value).toBe("");
    // 보이지 않는 값을 다시 확인해 저장할 길이 없어야 한다.
    expect(screen.queryByLabelText("대표인 제가 직접 확인한 내용입니다.")).toBeNull();
    expect((save() as HTMLButtonElement).disabled).toBe(true);
    await choose(user, "아직 확인하지 못함");
    expect(
      screen.getByLabelText<HTMLInputElement>("대표인 제가 직접 확인한 내용입니다.").checked,
    ).toBe(false);
    expect(requests).toBe(1);
  });

  it("읽기 전용이거나 정지된 직원이면 기록만 보이고, 기록을 모르는 서버에서는 숨긴다", async () => {
    await openCard(true);
    expect(screen.queryByRole("button", { name: "확인 내용 저장" })).toBeNull();
    cleanup();
    setDetail({ status: "SUSPENDED", legalIdentityNeedsConfirmation: false });
    await openCard();
    expect(screen.queryByRole("button", { name: "확인 내용 저장" })).toBeNull();
    cleanup();
    setDetail({ status: "APPROVED", legalIdentityNeedsConfirmation: undefined });
    renderOffice(<MemberDetailScreen membershipId={2} />, { role: "OWNER" });
    expect(await screen.findByText("구성원 정보")).not.toBeNull();
    expect(screen.queryByText("법적 신분 확인")).toBeNull();
  });

  it("대상이 대표이면 서버가 확인이 필요하다고 해도 카드를 숨긴다", async () => {
    setDetail({ role: "OWNER", status: "APPROVED", legalIdentityNeedsConfirmation: true });
    renderOffice(<MemberDetailScreen membershipId={2} />, { role: "OWNER" });
    expect(await screen.findByText("구성원 정보")).not.toBeNull();
    // 대표 대상에는 담당 업무 인계도 없다. 실제로 대표의 상세를 보고 있는지 함께 확인한다.
    expect(screen.queryByText("넘어갈 담당 업무")).toBeNull();
    expect(screen.queryByText("법적 신분 확인")).toBeNull();
  });
});
