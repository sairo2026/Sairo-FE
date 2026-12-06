// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { renderOpsScreen } from "../home/testing/render-ops-screen";
import { LaunchPromotionPolicyScreen } from "./launch-promotion-policy-screen";

const ROOT = "/api/ops/launch-promotion-policies";

const approved = {
  id: 1,
  action: "SCHEDULE",
  status: "APPROVED",
  effectiveAt: "2026-12-01T00:00:00Z",
  joinedFrom: "2026-12-14",
  joinedThrough: "2027-03-13",
  freeCalendarMonths: 3,
  evidenceReference: "seed-policy-1",
  proposedAt: "2026-12-01T00:00:00Z",
  approvedAt: "2026-12-01T00:00:00Z",
  proposedByOperatorId: null,
  approvedByOperatorId: null,
};
const proposedByOther = {
  id: 2,
  action: "EXTEND",
  status: "PROPOSED",
  effectiveAt: "2027-01-01T00:00:00Z",
  joinedFrom: "2026-12-14",
  joinedThrough: "2027-04-13",
  freeCalendarMonths: 3,
  evidenceReference: "extend-2027-01",
  proposedAt: "2026-12-20T00:00:00Z",
  approvedAt: null,
  proposedByOperatorId: 7,
  approvedByOperatorId: null,
};

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stop());

// 표 뼈대는 불러오는 중에도 나타나므로 서버 자료가 실제로 보일 때까지 기다린다.
async function loaded() {
  await screen.findAllByText("seed-policy-1");
}

function listWith(revisions: unknown[], current: unknown = approved) {
  server.use(http.get(ROOT, () => HttpResponse.json({ current, revisions })));
}

describe("출시 프로모션 정책 화면", () => {
  it("적용 중인 정책과 변경 기록을 보여준다", async () => {
    listWith([proposedByOther, approved]);
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING"]);
    await loaded();
    const table = screen.getByRole("table", { name: "정책 변경 기록" });
    expect(within(table).getByText("독립 승인 대기")).not.toBeNull();
    expect(within(table).getByText("승인 완료")).not.toBeNull();
    expect(screen.getByText("지금 적용 중인 정책")).not.toBeNull();
    expect(screen.getAllByText("2027-03-13").length).toBeGreaterThan(0);
  });

  it("운영담당은 입력을 서울 시각으로 바꿔 제안하고 승인 전에는 적용되지 않는다고 알린다", async () => {
    listWith([approved]);
    let sent: unknown = null;
    server.use(
      http.post(ROOT, async ({ request }) => {
        sent = await request.json();
        return HttpResponse.json({ ...proposedByOther, id: 3 }, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS"]);
    await loaded();

    fireEvent.change(screen.getByLabelText(/적용 시작 날짜/), { target: { value: "2027-01-01" } });
    fireEvent.change(screen.getByLabelText(/가입 대상 시작일/), {
      target: { value: "2026-12-14" },
    });
    fireEvent.change(screen.getByLabelText(/가입 대상 마감일/), {
      target: { value: "2027-04-13" },
    });
    await user.type(screen.getByRole("textbox", { name: /무료 이용 개월 수/ }), "3");
    await user.type(screen.getByRole("textbox", { name: /내부 근거 코드/ }), "extend-2027-01");
    await user.click(screen.getByRole("button", { name: "정책 변경 제안" }));

    expect(await screen.findByText(/3번 제안을 등록했습니다/)).not.toBeNull();
    expect(screen.getByText(/승인 전에는 적용되지 않습니다/)).not.toBeNull();
    expect(sent).toEqual({
      action: "SCHEDULE",
      effectiveAt: "2027-01-01T00:00:00+09:00",
      joinedFrom: "2026-12-14",
      joinedThrough: "2027-04-13",
      freeCalendarMonths: 3,
      evidenceReference: "extend-2027-01",
    });
    expect(screen.getByRole("textbox", { name: /내부 근거 코드/ })).toHaveProperty("value", "");
  });

  it("맞지 않는 입력은 요청 없이 알리고 마감일이 시작일보다 앞서도 보내지 않는다", async () => {
    listWith([approved]);
    let posts = 0;
    server.use(
      http.post(ROOT, () => {
        posts += 1;
        return HttpResponse.json(proposedByOther, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS"]);
    await loaded();

    await user.click(screen.getByRole("button", { name: "정책 변경 제안" }));
    expect(await screen.findByText("적용 시작 날짜와 시각을 입력해 주세요.")).not.toBeNull();

    fireEvent.change(screen.getByLabelText(/적용 시작 날짜/), { target: { value: "2027-01-01" } });
    fireEvent.change(screen.getByLabelText(/가입 대상 시작일/), {
      target: { value: "2027-04-13" },
    });
    fireEvent.change(screen.getByLabelText(/가입 대상 마감일/), {
      target: { value: "2026-12-14" },
    });
    await user.click(screen.getByRole("button", { name: "정책 변경 제안" }));
    expect(await screen.findByText(/마감일은 시작일보다 앞설 수 없습니다/)).not.toBeNull();

    fireEvent.change(screen.getByLabelText(/가입 대상 마감일/), {
      target: { value: "2027-04-13" },
    });
    await user.type(screen.getByRole("textbox", { name: /무료 이용 개월 수/ }), "121");
    await user.click(screen.getByRole("button", { name: "정책 변경 제안" }));
    expect(await screen.findByText(/1~120 사이의 정수/)).not.toBeNull();

    await user.clear(screen.getByRole("textbox", { name: /무료 이용 개월 수/ }));
    await user.type(screen.getByRole("textbox", { name: /무료 이용 개월 수/ }), "3");
    await user.type(screen.getByRole("textbox", { name: /내부 근거 코드/ }), "-bad code");
    await user.click(screen.getByRole("button", { name: "정책 변경 제안" }));
    expect(await screen.findByText(/내부 근거 코드는 영문·숫자로 시작/)).not.toBeNull();
    expect(posts).toBe(0);
  });

  it("중지·종료를 고르면 지금 적용 중인 조건을 먼저 채운다", async () => {
    listWith([approved]);
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS"]);
    await loaded();

    await user.selectOptions(screen.getByRole("combobox", { name: /조치/ }), "PAUSE");
    expect(screen.getByLabelText(/가입 대상 시작일/)).toHaveProperty("value", "2026-12-14");
    expect(screen.getByLabelText(/가입 대상 마감일/)).toHaveProperty("value", "2027-03-13");
    expect(screen.getByRole("textbox", { name: /무료 이용 개월 수/ })).toHaveProperty("value", "3");
  });

  it("결제담당은 다른 운영자의 제안 내용을 확인하고 같은 내용으로 승인한다", async () => {
    let revisions: unknown[] = [proposedByOther, approved];
    server.use(http.get(ROOT, () => HttpResponse.json({ current: approved, revisions })));
    let sent: unknown = null;
    server.use(
      http.post(`${ROOT}/2/approve`, async ({ request }) => {
        sent = await request.json();
        revisions = [{ ...proposedByOther, status: "APPROVED" }, approved];
        return HttpResponse.json({ ...proposedByOther, status: "APPROVED" });
      }),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING"]);
    await user.click(await screen.findByRole("button", { name: "2번 제안 승인" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("2027-04-13")).not.toBeNull();
    expect(within(dialog).getByText("extend-2027-01")).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "정책 승인" }));

    expect(await screen.findByText("2번 제안을 승인했습니다.")).not.toBeNull();
    expect(sent).toEqual({
      action: "EXTEND",
      effectiveAt: "2027-01-01T00:00:00Z",
      joinedFrom: "2026-12-14",
      joinedThrough: "2027-04-13",
      freeCalendarMonths: 3,
      evidenceReference: "extend-2027-01",
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: "2번 제안 승인" })).toBeNull());
  });

  it("본인이 제안한 기록과 운영담당 단독 화면에는 승인 버튼이 없다", async () => {
    listWith([{ ...proposedByOther, proposedByOperatorId: 1 }, approved]);
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING"], 1);
    await loaded();
    expect(screen.queryByRole("button", { name: /제안 승인/ })).toBeNull();
    cleanup();

    listWith([proposedByOther, approved]);
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS"], 1);
    await loaded();
    expect(screen.queryByRole("button", { name: /제안 승인/ })).toBeNull();
    expect(screen.getByRole("button", { name: "정책 변경 제안" })).not.toBeNull();
  });

  it("서버가 승인을 거절하면 사유를 알리고 기록은 그대로 둔다", async () => {
    listWith([proposedByOther, approved]);
    server.use(
      http.post(`${ROOT}/2/approve`, () =>
        HttpResponse.json({ code: "APPROVAL_INVALIDATED" }, { status: 409 }),
      ),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING"]);
    await user.click(await screen.findByRole("button", { name: "2번 제안 승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "정책 승인" }));
    expect(
      await screen.findByText(/저장된 제안과 일치하지 않거나 이미 처리된 제안/),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "2번 제안 승인" })).not.toBeNull();
  });
  it("조회가 실패하면 정책이 없다고 말하지 않고 불러오지 못했다고 알린다", async () => {
    server.use(
      http.get(ROOT, () => HttpResponse.json({ code: "INTERNAL_ERROR" }, { status: 500 })),
    );
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS"]);
    expect(await screen.findByText(/정책을 불러오지 못했습니다/)).not.toBeNull();
    expect(screen.queryByText(/적용 중인 일반 출시 혜택 정책이 없습니다/)).toBeNull();
  });

  it("적용 중인 정책이 중지나 종료 조치로 끝난 상태면 상태를 풀어 쓴다", async () => {
    listWith([{ ...approved, id: 5, action: "PAUSE", status: "APPROVED" }, approved], {
      ...approved,
      id: 5,
      action: "PAUSE",
    });
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING"]);
    await loaded();
    expect(screen.getByText("일시 중지 중")).not.toBeNull();
  });

  it("고른 조치에 맞는 조건을 미리 안내한다", async () => {
    listWith([approved]);
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS"]);
    await loaded();
    expect(screen.getByText(/이전 정책이 종료됐거나/)).not.toBeNull();
    await user.selectOptions(screen.getByRole("combobox", { name: /조치/ }), "EXTEND");
    expect(screen.getByText(/가입 대상 마감일만 이전보다 뒤로 미룰 수 있습니다/)).not.toBeNull();
  });

  it("승인 요청을 보내기 전에 확인 창을 닫아 재인증 창과 겹치지 않는다", async () => {
    listWith([proposedByOther, approved]);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post(`${ROOT}/2/approve`, async () => {
        await gate;
        return HttpResponse.json({ ...proposedByOther, status: "APPROVED" });
      }),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING"]);
    await user.click(await screen.findByRole("button", { name: "2번 제안 승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "정책 승인" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "2번 제안 승인" })).toHaveProperty("disabled", true);
    release();
    expect(await screen.findByText("2번 제안을 승인했습니다.")).not.toBeNull();
  });
});
