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
  publicTitle: "출시 기념 3개월 무료",
  publicDescription: "가입일부터 3개월 동안 무료로 이용합니다.",
  internalDescription: null,
  capacity: 50,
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
  publicTitle: "출시 기념 3개월 무료",
  publicDescription: "가입 마감이 연장되었습니다.\n새 마감일까지 신청할 수 있습니다.",
  internalDescription: "연장 근거는 내부 문서 참고",
  capacity: 80,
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
      publicTitle: null,
      publicDescription: null,
      internalDescription: null,
      capacity: null,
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
    // 문구와 정원도 함께 채워 중지·연장 개정이 문구를 잃거나 정원 상한을 없애지 않게 한다.
    expect(screen.getByRole("textbox", { name: /고객 공개 제목/ })).toHaveProperty(
      "value",
      "출시 기념 3개월 무료",
    );
    expect(screen.getByRole("textbox", { name: /고객 공개 설명/ })).toHaveProperty(
      "value",
      "가입일부터 3개월 동안 무료로 이용합니다.",
    );
    expect(screen.getByRole("textbox", { name: /일반 혜택 정원/ })).toHaveProperty("value", "50");
  });

  it("문구와 정원은 앞뒤 공백을 지우고 빈 칸은 비어 있는 값으로 보낸다", async () => {
    listWith([approved]);
    let sent: Record<string, unknown> | null = null;
    server.use(
      http.post(ROOT, async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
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
    await user.type(screen.getByRole("textbox", { name: /내부 근거 코드/ }), "copy-2027-01");
    await user.type(screen.getByRole("textbox", { name: /고객 공개 제목/ }), "  봄맞이 무료  ");
    await user.type(screen.getByRole("textbox", { name: /고객 공개 설명/ }), "   ");
    await user.type(screen.getByRole("textbox", { name: /내부 설명/ }), "내부 메모");
    await user.type(screen.getByRole("textbox", { name: /일반 혜택 정원/ }), "30");
    await user.click(screen.getByRole("button", { name: "정책 변경 제안" }));
    expect(await screen.findByText(/3번 제안을 등록했습니다/)).not.toBeNull();
    expect(sent).toMatchObject({
      publicTitle: "봄맞이 무료",
      publicDescription: null,
      internalDescription: "내부 메모",
      capacity: 30,
    });
  });

  it.each([
    ["정원이 0이면", "일반 혜택 정원", "0", /정원은 1~100000 사이/],
    ["정원이 상한을 넘으면", "일반 혜택 정원", "100001", /정원은 1~100000 사이/],
  ])("%s 요청 없이 알린다", async (_name, label, value, message) => {
    listWith([approved]);
    let posted = 0;
    server.use(
      http.post(ROOT, () => {
        posted += 1;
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
    await user.type(screen.getByRole("textbox", { name: /내부 근거 코드/ }), "copy-2027-01");
    await user.type(screen.getByRole("textbox", { name: new RegExp(label) }), value);
    await user.click(screen.getByRole("button", { name: "정책 변경 제안" }));
    expect(await screen.findByText(message)).not.toBeNull();
    expect(posted).toBe(0);
  });

  it("고객 공개 제목이 80자를 넘으면 요청 없이 알린다", async () => {
    listWith([approved]);
    let posted = 0;
    server.use(
      http.post(ROOT, () => {
        posted += 1;
        return HttpResponse.json({}, { status: 201 });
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
    await user.type(screen.getByRole("textbox", { name: /내부 근거 코드/ }), "copy-2027-01");
    // 입력 칸의 글자 수 제한을 우회한 값(붙여넣기 등)이 와도 요청 전에 막는지 본다.
    fireEvent.change(screen.getByRole("textbox", { name: /고객 공개 제목/ }), {
      target: { value: "가".repeat(81) },
    });
    await user.click(screen.getByRole("button", { name: "정책 변경 제안" }));
    expect(await screen.findByText(/고객 공개 제목은 80자 이하/)).not.toBeNull();
    expect(posted).toBe(0);
  });

  it("승인 확인 창에서 고객 공개 문구, 내부 설명, 정원을 모두 보여 준다", async () => {
    listWith([proposedByOther, approved]);
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING"]);
    await user.click(await screen.findByRole("button", { name: "2번 제안 승인" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("출시 기념 3개월 무료")).not.toBeNull();
    expect(within(dialog).getByText("연장 근거는 내부 문서 참고")).not.toBeNull();
    expect(within(dialog).getByText("80곳")).not.toBeNull();
    const description = within(dialog).getByText(/가입 마감이 연장되었습니다/);
    expect(description.textContent).toBe(
      "가입 마감이 연장되었습니다.\n새 마감일까지 신청할 수 있습니다.",
    );
    expect(description.className).toContain("whitespace-pre-line");
    expect(within(dialog).getByText(/내부 설명 \(고객에게 보이지 않음\)/)).not.toBeNull();
  });

  it("적용 중인 정책의 발급 현황을 보여 주고 조회가 실패해도 화면을 막지 않는다", async () => {
    listWith([approved]);
    server.use(
      http.get(`${ROOT}/1/issuance`, () =>
        HttpResponse.json({
          policyId: 1,
          capacity: 50,
          remainingCapacity: 47,
          recorded: 3,
          activated: 2,
          trialsIssued: 1,
        }),
      ),
    );
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING"]);
    await loaded();
    const section = await screen.findByRole("region", { name: "발급 현황" });
    expect(within(section).getByText("47곳")).not.toBeNull();
    expect(within(section).getByText("3곳")).not.toBeNull();
    cleanup();

    server.use(
      http.get(`${ROOT}/1/issuance`, () =>
        HttpResponse.json({ code: "FORBIDDEN" }, { status: 403 }),
      ),
    );
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING"]);
    await loaded();
    const alert = await screen.findByRole("alert");
    expect((alert.textContent ?? "").length).toBeGreaterThan(0);
    // 이 알림은 발급 현황 조회 실패에서 나온 것이어야 한다. 정책 목록 조회는 성공했으므로 변경 기록 표는 그대로 보인다.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(
      screen.queryByText("정책을 불러오지 못했습니다. 아래 기록에서 다시 시도해 주세요."),
    ).toBeNull();
    expect(screen.getByRole("table", { name: "정책 변경 기록" })).not.toBeNull();
  });

  it("정원이 없는 정책은 남은 정원을 해당 없음으로 보여 준다", async () => {
    listWith([{ ...approved, capacity: null }], { ...approved, capacity: null });
    server.use(
      http.get(`${ROOT}/1/issuance`, () =>
        HttpResponse.json({
          policyId: 1,
          capacity: null,
          remainingCapacity: null,
          recorded: 0,
          activated: 0,
          trialsIssued: 0,
        }),
      ),
    );
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING"]);
    await loaded();
    const section = await screen.findByRole("region", { name: "발급 현황" });
    expect(within(section).getByText("해당 없음")).not.toBeNull();
    expect(within(section).getAllByText("상한 없음").length).toBeGreaterThan(0);
  });

  it("정원을 채운 재개·연장 제안에는 정원을 새로 센다는 안내와 현재 기록 수를 보여 준다", async () => {
    listWith([approved]);
    server.use(
      http.get(`${ROOT}/1/issuance`, () =>
        HttpResponse.json({
          policyId: 1,
          capacity: 50,
          remainingCapacity: 47,
          recorded: 3,
          activated: 2,
          trialsIssued: 1,
        }),
      ),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS"]);
    await loaded();
    expect(screen.queryByRole("note")).toBeNull();
    await user.selectOptions(screen.getByRole("combobox", { name: /조치/ }), "EXTEND");
    const note = await screen.findByText(/정원은 개정마다 새로 셉니다/);
    await waitFor(() =>
      expect(note.textContent).toMatch(/1번 개정\(시작 예약\)에는 3곳이 기록되어 있습니다/),
    );
    expect(note.textContent).toMatch(/그대로 두면 이 개정에서 그만큼 더 받을 수 있게/);
  });

  it("일시 중지 개정 직후의 재개 제안에는 이전 개정의 기록 수를 누적처럼 보이지 않는다", async () => {
    const paused = { ...approved, id: 4, action: "PAUSE", status: "APPROVED" };
    listWith([paused, approved], paused);
    server.use(
      http.get(`${ROOT}/4/issuance`, () =>
        HttpResponse.json({
          policyId: 4,
          capacity: 50,
          remainingCapacity: 50,
          recorded: 0,
          activated: 0,
          trialsIssued: 0,
        }),
      ),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS"]);
    await loaded();
    // 발급 현황 응답이 도착한 뒤에 검사해야 숫자 노출 가드가 빠진 회귀를 결정적으로 잡는다.
    const section = await screen.findByRole("region", { name: "발급 현황" });
    await within(section).findByText(/새 일반\s*혜택이 기록되지 않습니다/);
    await user.selectOptions(screen.getByRole("combobox", { name: /조치/ }), "RESUME");
    const note = await screen.findByText(/정원은 개정마다 새로 셉니다/);
    expect(note.textContent).toMatch(
      /이전 개정에서 이미 받은 사무소는 이 개정의 정원에 포함되지 않/,
    );
    expect(note.textContent).not.toMatch(/곳이 기록되어 있습니다/);
  });

  it("적용 중인 개정이 일시 중지 조치면 남은 정원을 보이지 않고 새 혜택이 기록되지 않는다고 알린다", async () => {
    const paused = { ...approved, id: 4, action: "PAUSE", status: "APPROVED" };
    listWith([paused, approved], paused);
    server.use(
      http.get(`${ROOT}/4/issuance`, () =>
        HttpResponse.json({
          policyId: 4,
          capacity: 50,
          remainingCapacity: 47,
          recorded: 3,
          activated: 2,
          trialsIssued: 1,
        }),
      ),
    );
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING"]);
    await loaded();
    const section = await screen.findByRole("region", { name: "발급 현황" });
    expect(within(section).getByText(/새 일반\s*혜택이 기록되지 않습니다/)).not.toBeNull();
    expect(within(section).queryByText("남은 정원")).toBeNull();
    expect(within(section).getByText("3곳")).not.toBeNull();
  });

  it("승인이 무효가 되면 제안자의 운영담당 권한이 사라진 경우도 원인으로 알린다", async () => {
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
    expect(await screen.findByText(/운영담당 권한이 더 이상 유효하지 않아/)).not.toBeNull();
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
      // 서버는 승인 때 저장된 값과 모든 필드를 그대로 비교하므로 비어 있는 값도 null로 되돌려 보낸다.
      publicTitle: "출시 기념 3개월 무료",
      publicDescription: "가입 마감이 연장되었습니다.\n새 마감일까지 신청할 수 있습니다.",
      internalDescription: "연장 근거는 내부 문서 참고",
      capacity: 80,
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

  it("대표는 본인 제안을 대표 단독 확정하고 응답의 제안자·승인자가 같을 때만 단독 확정으로 표시한다", async () => {
    const own = { ...proposedByOther, proposedByOperatorId: 1 };
    let revisions: unknown[] = [own, approved];
    server.use(http.get(ROOT, () => HttpResponse.json({ current: approved, revisions })));
    server.use(
      http.post(`${ROOT}/2/approve`, () => {
        const done = {
          ...own,
          status: "APPROVED",
          approvedAt: "2026-12-21T00:00:00Z",
          approvedByOperatorId: 1,
        };
        revisions = [done, approved];
        return HttpResponse.json(done);
      }),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS", "BILLING", "REPRESENTATIVE"], 1);
    await loaded();
    const table = screen.getByRole("table", { name: "정책 변경 기록" });
    expect(within(table).getByText("확정 대기")).not.toBeNull();
    expect(within(table).queryByText("다른 운영자의 승인이 필요합니다.")).toBeNull();
    await user.click(screen.getByRole("button", { name: "2번 제안 대표 단독 확정" }));
    const dialog = screen.getByRole("dialog", { name: "대표 단독 확정 확인" });
    await user.click(within(dialog).getByRole("button", { name: "대표 단독 확정" }));
    expect(await screen.findByText("2번 제안을 대표 단독 확정했습니다.")).not.toBeNull();
    expect(await within(table).findByText("승인 완료 · 대표 단독 확정")).not.toBeNull();
  });

  it("대표라도 결제담당 역할이 없으면 본인 제안을 확정하지 못하고 필요한 역할을 알린다", async () => {
    listWith([{ ...proposedByOther, proposedByOperatorId: 1 }, approved]);
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS", "REPRESENTATIVE"], 1);
    await loaded();
    expect(screen.queryByRole("button", { name: /대표 단독 확정/ })).toBeNull();
    expect(screen.getByText(/대표 단독 확정에는 결제담당 역할도 함께 필요합니다/)).not.toBeNull();
  });

  it("대표로 보였지만 서버가 본인 승인을 거절하면 대표 권한을 다시 확인하라고 알린다", async () => {
    listWith([{ ...proposedByOther, proposedByOperatorId: 1 }, approved]);
    server.use(
      http.post(`${ROOT}/2/approve`, () =>
        HttpResponse.json({ code: "SELF_APPROVAL_FORBIDDEN", message: "x" }, { status: 403 }),
      ),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING", "REPRESENTATIVE"], 1);
    await user.click(await screen.findByRole("button", { name: "2번 제안 대표 단독 확정" }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "대표 단독 확정" }),
    );
    expect(await screen.findByText(/서버가 대표 단독 확정을 받지 않았습니다/)).not.toBeNull();
  });

  it("대표가 다른 운영자 제안을 승인하면 대표 단독 확정이 아니라 일반 승인으로 표시한다", async () => {
    listWith([proposedByOther, approved]);
    server.use(
      http.post(`${ROOT}/2/approve`, () =>
        HttpResponse.json({
          ...proposedByOther,
          status: "APPROVED",
          approvedAt: "2026-12-21T00:00:00Z",
          approvedByOperatorId: 1,
        }),
      ),
    );
    const user = userEvent.setup();
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["BILLING", "REPRESENTATIVE"], 1);
    await user.click(await screen.findByRole("button", { name: "2번 제안 승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "정책 승인" }));
    expect(await screen.findByText("2번 제안을 승인했습니다.")).not.toBeNull();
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
      await screen.findByText(/저장된 제안과 일치하지 않거나, 이미 처리된 제안이거나/),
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

  it("서버가 정책 기능을 아직 열지 않았으면(404) 준비 전임을 알리고 제안 폼을 열지 않는다", async () => {
    server.use(
      http.get(ROOT, () => HttpResponse.json({ code: "RESOURCE_NOT_FOUND" }, { status: 404 })),
    );
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS"]);
    expect(await screen.findByText(/정책 기능이 아직 열려 있지 않습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "정책 변경 제안" })).toBeNull();
    expect(screen.queryByText(/적용 중인 일반 출시 혜택 정책이 없습니다/)).toBeNull();
    expect(screen.queryByText(/정책을 불러오지 못했습니다/)).toBeNull();
  });

  it("정책이 하나도 없어도 조회에 성공하면 운영담당에게 제안 폼을 보여 준다", async () => {
    server.use(http.get(ROOT, () => HttpResponse.json({ current: null, revisions: [] })));
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS"]);
    expect(await screen.findByRole("button", { name: "정책 변경 제안" })).not.toBeNull();
    expect(screen.getByText(/적용 중인 일반 출시 혜택 정책이 없습니다/)).not.toBeNull();
  });

  it("조회가 실패하면 제안 폼도 열지 않는다", async () => {
    server.use(http.get(ROOT, () => HttpResponse.json({ code: "FORBIDDEN" }, { status: 403 })));
    renderOpsScreen(<LaunchPromotionPolicyScreen />, ["OPS"]);
    expect(await screen.findByText(/정책을 불러오지 못했습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "정책 변경 제안" })).toBeNull();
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
