// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getResponse, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { resetMockOfficeState } from "@/mocks/handlers/office";
import { resetMockWorkState, setMockWorkState } from "@/mocks/handlers/work";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import {
  getMockTransferState,
  resetMockTransferState,
  setMockTransferState,
  workTransferHandlers,
} from "@/mocks/handlers/work-transfer";
import type { MockTransferItem } from "@/mocks/handlers/work-transfer";
import { server, startMockServer } from "@/mocks/server";
import {
  confirmSessionPrincipalInTab,
  forgetConfirmedSessionPrincipalInTab,
} from "@/shared/session/session-principal";
import {
  HANDOVER_KEY_TTL_MS,
  clearUnconfirmedHandovers,
  rememberUnconfirmedTransfer,
} from "@/shared/session/unconfirmed-handover";
import { renderOffice } from "@/shared/testing/office-render";
import { createTransferJob, runTransfer } from "../model/work-transfer";
import { DelegationsScreen } from "./delegations-screen";
import { MemberDetailScreen } from "./member-detail-screen";
import { WorkTransferScreen } from "./work-transfer-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/members/2",
}));

const OWNER = { userId: 1, officeId: 12 };
const TRANSFER_PATH = "/api/work/handover/transfer";
const RETURN_PATH = "/api/work/handover/delegations/:delegationId/return";

let stopServer: () => void;

type SentTransfer = {
  key: string | null;
  body: { returnOn: string | null; delegationId: number | null; items: unknown[] };
};

/** 보낸 인계 요청을 모은다. 첫 응답을 잃게 할 수도 있다. */
function recordTransfers(options: { loseFirst?: boolean } = {}) {
  const sent: SentTransfer[] = [];
  server.use(
    http.post(TRANSFER_PATH, async ({ request }) => {
      sent.push({
        key: request.headers.get("Idempotency-Key"),
        body: (await request.clone().json()) as SentTransfer["body"],
      });
      if (!options.loseFirst || sent.length > 1) return undefined;
      await getResponse(workTransferHandlers, request.clone());
      return HttpResponse.error();
    }),
  );
  return sent;
}

function customers(count: number, assignee: number): MockTransferItem[] {
  return Array.from({ length: count }, (_, index) => ({
    targetType: "CUSTOMER",
    targetId: 1000 + index,
    title: `손님 ${index + 1}`,
    version: 1,
    assignee,
  }));
}

function delegationOf(items: MockTransferItem[]) {
  return {
    delegationId: 7,
    fromMembershipId: 2,
    fromName: "이중개",
    toMembershipId: 1,
    toName: "김대표",
    returnOn: "2026-11-09",
    due: true,
    status: "ACTIVE",
    total: items.length,
    remaining: items.length,
    createdAt: "2026-11-01T09:00:00+09:00",
    closedAt: null,
    items: items.map(({ targetType, targetId }) => ({ targetType, targetId })),
  };
}

async function openTransfer() {
  const user = userEvent.setup();
  renderOffice(<WorkTransferScreen membershipId={2} />, { role: "OWNER" });
  await screen.findByLabelText("김수요");
  return user;
}

async function chooseReceiver(user: ReturnType<typeof userEvent.setup>) {
  const receiver = screen.getByLabelText("받을 사람");
  await waitFor(() => expect(receiver).toHaveProperty("disabled", false));
  await user.selectOptions(receiver, "김대표");
}

async function confirmWith(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name }));
}

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  confirmSessionPrincipalInTab("member", OWNER);
  setMockWorkFeatures({ handoverPreview: true });
  setMockWorkState({ callerRole: "OWNER", callerMembershipId: 1 });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearUnconfirmedHandovers();
  server.resetHandlers();
  resetMockWorkFeatures();
  resetMockTransferState();
  resetMockWorkState();
  resetMockOfficeState();
});

afterAll(() => stopServer());

describe("업무 골라 넘기기", () => {
  it("종류를 바꿔 가며 고른 것만 넘기고 방문 링크가 끝남을 먼저 알린다", async () => {
    const user = await openTransfer();
    await user.click(screen.getByLabelText("박법인"));
    await user.click(screen.getByRole("button", { name: "방문 1건" }));
    await user.click(await screen.findByLabelText("김수요"));
    expect(screen.getByText("고른 업무: 고객 1건, 방문 1건")).not.toBeNull();
    await chooseReceiver(user);
    await user.click(screen.getByRole("button", { name: "고른 업무 넘기기" }));
    expect(
      within(await screen.findByRole("dialog")).getByText(/보낸 링크가 끝납니다/),
    ).not.toBeNull();
    await confirmWith(user, "넘기기");
    expect(await screen.findByText(/김대표님에게 2건을 넘겼습니다/)).not.toBeNull();
    const moved = getMockTransferState().items.filter((item) => item.assignee === 1);
    expect(moved.map((item) => item.targetId)).toEqual([302, 801]);
    expect(getMockTransferState().delegations).toEqual([]);
  });

  it("일부만 넘어가면 넘기지 못한 항목과 까닭을 보이고 바뀐 항목은 고른 채로 둔다", async () => {
    const user = await openTransfer();
    await user.click(screen.getByLabelText("불러온 고객 2건 모두 고르기"));
    await chooseReceiver(user);
    setMockTransferState({
      items: getMockTransferState().items.map((item) => {
        if (item.targetId === 301) return { ...item, assignee: 4 };
        return item.targetId === 302 ? { ...item, version: 3 } : item;
      }),
    });
    await user.click(screen.getByRole("button", { name: "고른 업무 넘기기" }));
    await confirmWith(user, "넘기기");
    const failures = await screen.findByRole("region", { name: "넘기지 못한 업무" });
    expect(within(failures).getByText("고객 · 김수요")).not.toBeNull();
    expect(within(failures).getByText(/담당자가 다른 사람으로 바뀌어/)).not.toBeNull();
    expect(within(failures).getByText("고객 · 박법인")).not.toBeNull();
    expect(screen.getByText("고른 업무: 고객 1건")).not.toBeNull();
    await chooseReceiver(user);
    await user.click(screen.getByRole("button", { name: "고른 업무 넘기기" }));
    await confirmWith(user, "넘기기");
    expect(await screen.findByText(/김대표님에게 1건을 넘겼습니다/)).not.toBeNull();
  });

  it("휴가 위임은 100건씩 나눠 같은 위임으로 이어 보낸다", async () => {
    setMockTransferState({ items: customers(120, 2) });
    const sent = recordTransfers();
    const user = userEvent.setup();
    renderOffice(<WorkTransferScreen membershipId={2} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "고객 더 보기" }));
    await user.click(await screen.findByLabelText("불러온 고객 120건 모두 고르기"));
    await chooseReceiver(user);
    await user.click(screen.getByLabelText("휴가 동안 맡기기"));
    expect(screen.getByText(/자동으로 돌아오지 않습니다/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "고른 업무 맡기기" }));
    expect(await screen.findByText("돌려받을 날은 내일 이후로 골라 주세요.")).not.toBeNull();
    fireEvent.change(screen.getByLabelText(/돌려받을 날/), { target: { value: "2099-01-10" } });
    await user.click(screen.getByRole("button", { name: "고른 업무 맡기기" }));
    await confirmWith(user, "맡기기");
    expect(await screen.findByText(/김대표님에게 120건을 맡겼습니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "휴가 위임 보기" })).not.toBeNull();
    expect(sent.map((item) => item.body.items.length)).toEqual([100, 20]);
    expect(sent[0]?.body).toMatchObject({ returnOn: "2099-01-10", delegationId: null });
    expect(sent[1]?.body).toMatchObject({ returnOn: null, delegationId: 1 });
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
    expect(getMockTransferState().delegations.map((item) => item.total)).toEqual([120]);
  });

  it("응답을 잃으면 다시 열어도 같은 키로 확인하고 그때까지 접근 정지를 잠근다", async () => {
    const sent = recordTransfers({ loseFirst: true });
    const user = await openTransfer();
    await user.click(screen.getByLabelText("김수요"));
    await chooseReceiver(user);
    await user.click(screen.getByRole("button", { name: "고른 업무 넘기기" }));
    await confirmWith(user, "넘기기");
    expect(await screen.findByText(/처리되었는지 확인하지 못했습니다/)).not.toBeNull();
    const stored = window.sessionStorage.getItem("sairo:unconfirmed-handover:1:12:transfer:2");
    expect(stored).toContain('"targetId":301');
    // 고객 이름은 저장하지 않는다.
    expect(stored).not.toContain("김수요");

    cleanup();
    renderOffice(<MemberDetailScreen membershipId={2} />, { role: "OWNER" });
    expect(await screen.findByRole("link", { name: "결과 확인하러 가기" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "접근 정지" })).toHaveProperty("disabled", true);

    cleanup();
    renderOffice(<WorkTransferScreen membershipId={2} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "결과 다시 확인" }));
    expect(await screen.findByText(/1건을 넘겼습니다/)).not.toBeNull();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(screen.queryByRole("button", { name: "결과 다시 확인" })).toBeNull();
  });

  it("결과를 다시 확인하다 요청 횟수에 걸리면 처리되지 않았다고 하지 않는다", async () => {
    recordTransfers({ loseFirst: true });
    const user = await openTransfer();
    await user.click(screen.getByLabelText("김수요"));
    await chooseReceiver(user);
    await user.click(screen.getByRole("button", { name: "고른 업무 넘기기" }));
    await confirmWith(user, "넘기기");
    const recheck = await screen.findByRole("button", { name: "결과 다시 확인" });
    server.use(
      http.post(TRANSFER_PATH, () =>
        errorResponse(429, "RATE_LIMITED", "요청이 너무 많습니다.", { retryAfterSeconds: 30 }),
      ),
    );
    await user.click(recheck);
    expect(await screen.findByText(/30초 뒤에 ‘결과 다시 확인’을 눌러 주세요/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "결과 다시 확인" })).not.toBeNull();
  });

  async function delegateBothCustomers() {
    const user = await openTransfer();
    await user.click(screen.getByLabelText("불러온 고객 2건 모두 고르기"));
    await chooseReceiver(user);
    await user.click(screen.getByLabelText("휴가 동안 맡기기"));
    fireEvent.change(screen.getByLabelText(/돌려받을 날/), { target: { value: "2099-01-10" } });
    await user.click(screen.getByRole("button", { name: "고른 업무 맡기기" }));
    await confirmWith(user, "맡기기");
  }

  function setUnreturnable(targetIds: readonly number[]) {
    setMockTransferState({
      items: getMockTransferState().items.map((item) =>
        targetIds.includes(item.targetId) ? { ...item, returnable: false } : item,
      ),
    });
  }

  it("돌려받을 수 없는 업무만 빼고 나머지는 휴가 위임으로 맡긴다", async () => {
    setUnreturnable([302]);
    await delegateBothCustomers();
    expect(
      await screen.findByText(/김대표님에게 1건을 맡겼습니다\. 1건은 그대로 있습니다/),
    ).not.toBeNull();
    const failures = screen.getByRole("region", { name: "넘기지 못한 업무" });
    expect(within(failures).getByText("고객 · 박법인")).not.toBeNull();
    expect(within(failures).getByText(/돌려받을 수 없어 맡기지 않았습니다/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "휴가 위임 보기" })).not.toBeNull();
    expect(getMockTransferState().delegations.map((item) => item.total)).toEqual([1]);
  });

  it("모두 돌려받을 수 없으면 휴가 위임이 만들어졌다고 하지 않는다", async () => {
    setUnreturnable([301, 302]);
    await delegateBothCustomers();
    expect(
      await screen.findByText(/휴가 위임을 만들지 않았습니다\. 2건은 그대로 있습니다/),
    ).not.toBeNull();
    expect(screen.queryByText(/맡겼습니다/)).toBeNull();
    expect(screen.queryByRole("link", { name: "휴가 위임 보기" })).toBeNull();
    expect(getMockTransferState().delegations).toEqual([]);
  });

  it("요청 전체가 거절되면 고른 업무를 남기고 알린다", async () => {
    server.use(
      http.post(TRANSFER_PATH, () =>
        errorResponse(409, "INVALID_TRANSITION", "현재 상태에서 할 수 없는 작업입니다."),
      ),
    );
    await delegateBothCustomers();
    expect(await screen.findByRole("alert")).not.toBeNull();
    expect(screen.getByText("고른 업무: 고객 2건")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "결과 다시 확인" })).toBeNull();
    expect(screen.queryByRole("link", { name: "휴가 위임 보기" })).toBeNull();
  });

  it("새로고침한 뒤 확인한 결과에도 서버가 준 이름을 보이고, 이름이 없으면 종류만 보인다", async () => {
    setMockTransferState({
      items: getMockTransferState().items.map((item) => {
        if (item.targetId === 301) return { ...item, assignee: 4 };
        return item.targetId === 302 ? { ...item, assignee: 4, title: null } : item;
      }),
    });
    const job = createTransferJob({
      toMembershipId: 1,
      returnOn: null,
      items: [301, 302].map((targetId) => ({
        targetType: "CUSTOMER" as const,
        targetId,
        title: null,
        version: 1,
      })),
    });
    rememberUnconfirmedTransfer(OWNER, 2, job);
    const user = userEvent.setup();
    renderOffice(<WorkTransferScreen membershipId={2} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "결과 다시 확인" }));
    const failures = await screen.findByRole("region", { name: "넘기지 못한 업무" });
    expect(within(failures).getByText("고객 · 김수요")).not.toBeNull();
    expect(within(failures).getByText("고객")).not.toBeNull();
  });

  it("대표가 아니면 열 수 없고, 기능이 꺼진 서버의 구성원 상세는 그대로다", async () => {
    renderOffice(<WorkTransferScreen membershipId={2} />, { role: "AGENT" });
    expect(screen.queryByText("업무 골라 넘기기")).toBeNull();
    cleanup();
    setMockWorkFeatures(null);
    renderOffice(<MemberDetailScreen membershipId={2} />, { role: "OWNER" });
    expect(await screen.findByText("1단계. 업무 인계")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "업무 골라 넘기기" })).toBeNull();
  });
});

describe("묶음 보내기", () => {
  const job = () =>
    createTransferJob({
      toMembershipId: 1,
      returnOn: null,
      items: [{ targetType: "CUSTOMER", targetId: 1, title: null, version: 1 }],
    });

  it("보내기 직전에 기간이 지났으면 보내지 않는다", async () => {
    const send = vi.fn();
    const late = { ...job(), sentAt: new Date().getTime() - HANDOVER_KEY_TTL_MS };
    const outcome = await runTransfer({
      fromMembershipId: 2,
      job: late,
      isRecheck: true,
      send,
      remember: () => true,
      isSameAccount: () => true,
    });
    expect(outcome).toMatchObject({ status: "expired", isRecheck: true });
    expect(send).not.toHaveBeenCalled();
  });

  it("기억할 수 없거나 계정이 바뀌었으면 보내지 않는다", async () => {
    const send = vi.fn();
    const base = { fromMembershipId: 2, isRecheck: false, send };
    const blocked = await runTransfer({
      ...base,
      job: job(),
      remember: () => false,
      isSameAccount: () => true,
    });
    const switched = await runTransfer({
      ...base,
      job: job(),
      remember: () => true,
      isSameAccount: () => false,
    });
    expect([blocked.status, switched.status]).toEqual(["blocked", "switched"]);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("휴가 위임 돌려받기", () => {
  it("그사이 담당이 바뀐 업무는 그대로 두고 까닭을 알린다", async () => {
    const items = customers(2, 1);
    setMockTransferState({
      items: items.map((item, index) => (index === 1 ? { ...item, assignee: 4 } : item)),
      delegations: [delegationOf(items)],
    });
    const user = userEvent.setup();
    renderOffice(<DelegationsScreen />, { role: "OWNER" });
    expect(await screen.findByText("돌려받을 날이 됨")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "이중개님 → 김대표님 돌려받기" }));
    expect(
      within(await screen.findByRole("dialog")).getByText(/돌아오지 않고 그대로 있습니다/),
    ).not.toBeNull();
    await confirmWith(user, "돌려받기");
    expect(await screen.findByText("1건을 돌려받았습니다.")).not.toBeNull();
    const left = screen.getByRole("region", { name: "돌아오지 않은 업무" });
    expect(within(left).getByText("고객 · 손님 2")).not.toBeNull();
    expect(within(left).getByText(/그사이 담당자가 다른 사람으로 바뀌어/)).not.toBeNull();
    expect(await screen.findByText("맡긴 업무가 없습니다")).not.toBeNull();
  });

  it("이름이 오지 않은 업무는 종류와 건수로 보인다", async () => {
    const items = customers(2, 4).map((item) => ({ ...item, title: null }));
    setMockTransferState({ items, delegations: [delegationOf(items)] });
    const user = userEvent.setup();
    renderOffice(<DelegationsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: /돌려받기/ }));
    await confirmWith(user, "돌려받기");
    expect(await screen.findByText("돌아온 업무가 없습니다.")).not.toBeNull();
    const left = screen.getByRole("region", { name: "돌아오지 않은 업무" });
    expect(within(left).getByText("고객 2건")).not.toBeNull();
  });

  it("역할이 바뀌어 하나도 돌려받을 수 없으면 까닭을 알리고 위임을 남긴다", async () => {
    const items = customers(1, 1).map((item) => ({ ...item, returnable: false }));
    setMockTransferState({ items, delegations: [delegationOf(items)] });
    const user = userEvent.setup();
    renderOffice(<DelegationsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: /돌려받기/ }));
    await confirmWith(user, "돌려받기");
    expect(await screen.findByText(/원래 담당자의 상태나 역할이 바뀌어/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "결과 다시 확인" })).toBeNull();
    expect(screen.getByRole("button", { name: /돌려받기/ })).not.toBeNull();
  });

  it("돌려받지 못한 업무가 계속 남으면 같은 요청을 되풀이하지 않는다", async () => {
    const items = customers(2, 1);
    setMockTransferState({ items, delegations: [delegationOf(items)] });
    let calls = 0;
    server.use(
      http.post(RETURN_PATH, () => {
        calls += 1;
        return HttpResponse.json({
          moved: 0,
          failed: 1,
          remaining: 1,
          status: "ACTIVE",
          items: [
            {
              targetType: "CUSTOMER",
              targetId: 1000,
              result: "NOT_RETURNABLE",
              version: null,
              title: "손님 1",
            },
          ],
        });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<DelegationsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: /돌려받기/ }));
    await confirmWith(user, "돌려받기");
    expect(await screen.findByText(/아직 1건이 남아 있습니다/)).not.toBeNull();
    expect(screen.getAllByText("고객 · 손님 1")).toHaveLength(1);
    expect(calls).toBe(2);
  });

  it("100건이 넘으면 묶음마다 새 키로 남은 업무가 없을 때까지 보낸다", async () => {
    const items = customers(150, 1);
    setMockTransferState({ items, delegations: [delegationOf(items)] });
    const keys: (string | null)[] = [];
    server.use(
      http.post(RETURN_PATH, ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderOffice(<DelegationsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: /돌려받기/ }));
    await confirmWith(user, "돌려받기");
    expect(await screen.findByText("150건을 돌려받았습니다.")).not.toBeNull();
    expect(new Set(keys).size).toBe(2);
  });

  it("응답을 잃으면 같은 키로 다시 확인한다", async () => {
    const items = customers(1, 1);
    setMockTransferState({ items, delegations: [delegationOf(items)] });
    const keys: (string | null)[] = [];
    server.use(
      http.post(RETURN_PATH, async ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key"));
        if (keys.length > 1) return undefined;
        await getResponse(workTransferHandlers, request.clone());
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<DelegationsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: /돌려받기/ }));
    await confirmWith(user, "돌려받기");
    await user.click(await screen.findByRole("button", { name: "결과 다시 확인" }));
    expect(await screen.findByText("1건을 돌려받았습니다.")).not.toBeNull();
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });
});

it("다른 계정으로 로그인하면 앞 계정의 미확인 요청을 보이지 않는다", async () => {
  recordTransfers({ loseFirst: true });
  const user = await openTransfer();
  await user.click(screen.getByLabelText("김수요"));
  await chooseReceiver(user);
  await user.click(screen.getByRole("button", { name: "고른 업무 넘기기" }));
  await confirmWith(user, "넘기기");
  await screen.findByRole("button", { name: "결과 다시 확인" });
  cleanup();
  forgetConfirmedSessionPrincipalInTab("member");
  confirmSessionPrincipalInTab("member", { userId: 9, officeId: 12 });
  renderOffice(<WorkTransferScreen membershipId={2} />, { role: "OWNER" });
  await screen.findByText("박법인");
  expect(screen.queryByRole("button", { name: "결과 다시 확인" })).toBeNull();
});
