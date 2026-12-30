// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import {
  buildMockCandidate,
  buildMockCoordination,
  getMockVisitState,
  resetMockVisitState,
  setMockVisitState,
} from "@/mocks/handlers/visit";
import type { MockCoordination } from "@/mocks/handlers/visit";
import { resetMockVisitFollowState } from "@/mocks/handlers/visit-follow";
import {
  getMockVisitStaffState,
  resetMockVisitStaffState,
  setMockVisitStaff,
} from "@/mocks/handlers/visit-staff";
import { resetMockIdempotency } from "@/mocks/idempotency";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { addDays, todayKst, toKstIso } from "../model/time";
import { CoordinationDetailScreen } from "./coordination-detail-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/coordinations/801",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockVisitStaffState();
  resetMockVisitState();
  resetMockVisitFollowState();
  resetMockCustomerState();
  resetMockPropertyState();
  resetMockIdempotency();
});

afterAll(() => stopServer());

type User = ReturnType<typeof userEvent.setup>;

const PHONE_PATH = "/api/visit-coordinations/:id/phone-confirmations";
const day = (days: number) => addDays(todayKst(), days);
/** 저장 버튼은 더블 클릭 방지로 300ms 안의 연속 클릭을 무시한다. */
const afterDoubleClickGuard = () => new Promise((resolve) => setTimeout(resolve, 350));

/** 내일 10시부터 12시까지 고객이 가능하다고 답한 조율. */
function prepare(partial: Partial<MockCoordination> = {}) {
  setMockVisitState({
    coordinations: [
      buildMockCoordination({
        coordinationId: 801,
        status: "COORDINATABLE",
        periodStartDate: todayKst(),
        periodEndDate: day(7),
        customerTimeSlots: [
          { startsAt: toKstIso(day(1), "10:00"), endsAt: toKstIso(day(1), "12:00") },
        ],
        candidateProperties: [
          buildMockCandidate({ candidatePropertyId: 8011, propertyId: 501, approvalId: 7001 }),
          buildMockCandidate({
            candidatePropertyId: 8012,
            propertyId: 502,
            propertyName: "역삼 오피스텔",
          }),
        ],
        ...partial,
      }),
    ],
  });
}

function show(role: "OWNER" | "AGENT" | "DEPUTY" = "OWNER", isReadOnly = false) {
  return renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role, isReadOnly });
}

function change(dialog: HTMLElement, label: string, value: string) {
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
}

async function pick(user: User, dialog: HTMLElement, group: string, option: string) {
  const fieldset = within(dialog).getByRole("group", { name: group });
  await user.click(within(fieldset).getByRole("radio", { name: option }));
}

async function openConfirm(user: User) {
  await user.click(await screen.findByRole("button", { name: "국민대 앞 아파트 전화로 확정" }));
  return screen.getByRole("dialog", { name: "전화로 방문 확정하기" });
}

async function fillConfirm(user: User, dialog: HTMLElement, time = "10:30") {
  change(dialog, "방문 날짜", day(1));
  change(dialog, "시작 시각", time);
  await pick(user, dialog, "승인자 동의 방법", "전화");
  await user.click(
    within(dialog).getByRole("button", { name: "승인자 동의 시각을 지금으로 입력" }),
  );
}

describe("승인자가 연 시간", () => {
  it("승인자가 답한 시간과 겹침을 아직 확인하지 않았다는 안내를 후보마다 보여 준다", async () => {
    prepare({
      candidateProperties: [
        buildMockCandidate({
          candidatePropertyId: 8011,
          propertyId: 501,
          approverRespondedAt: "2026-12-01T09:00:00+09:00",
          approverTimeSlots: [
            { startsAt: toKstIso(day(1), "10:00"), endsAt: toKstIso(day(1), "11:00") },
          ],
        }),
      ],
    });
    show();
    const group = await screen.findByRole("group", { name: "국민대 앞 아파트 승인자가 연 시간" });
    expect(within(group).getByText(/승인자가 2026-12-01 09:00에 입력/)).toBeTruthy();
    expect(within(group).getAllByRole("listitem")).toHaveLength(1);
    expect(within(group).getByText(/겹치는지는 아직 확인하지 않은 시간/)).toBeTruthy();
  });

  it("시간을 늘 비워 보내던 서버에서는 입력하지 않았다고 단정하지 않는다", async () => {
    prepare();
    show();
    await screen.findByText("방문 연락 기록");
    expect(screen.queryByText(/승인자가 시간을 아직 입력하지 않았거나/)).toBeNull();
    expect(screen.queryByText("승인자가 아직 등록되지 않았습니다.")).toBeNull();
  });

  it("새 서버에서는 승인자가 없는 매물과 열린 시간이 없는 매물을 구분한다", async () => {
    prepare();
    setMockVisitStaff({ enabled: false });
    show();
    expect(await screen.findByText(/승인자가 시간을 아직 입력하지 않았거나/)).toBeTruthy();
    expect(screen.getByText("승인자가 아직 등록되지 않았습니다.")).toBeTruthy();
  });
});

describe("전화로 조율", () => {
  it("기능이 없는 서버에는 묻지 않고 영역도 보이지 않는다", async () => {
    prepare();
    let calls = 0;
    server.use(
      http.get("/api/visit-coordinations/:id/staff-coordination", () => {
        calls += 1;
        return HttpResponse.json({ enabled: true });
      }),
    );
    show();
    await screen.findByText("방문 연락 기록");
    expect(screen.queryByRole("heading", { name: "전화로 조율" })).toBeNull();
    expect(calls).toBe(0);
  });

  it("기능을 끈 서버에서는 영역이 보이지 않는다", async () => {
    prepare();
    setMockVisitStaff({ enabled: false });
    show();
    await screen.findByText("방문 연락 기록");
    expect(screen.queryByRole("heading", { name: "전화로 조율" })).toBeNull();
  });

  it("승인자 동의를 남기고 고객이 답한 시간 안에서 바로 확정한다", async () => {
    prepare();
    setMockVisitStaff({ enabled: true });
    const user = userEvent.setup();
    show();
    const dialog = await openConfirm(user);
    await fillConfirm(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "방문 확정" }));
    expect(await screen.findByText(/국민대 앞 아파트 방문을 .*확정했습니다/)).toBeTruthy();
    const item = getMockVisitState().coordinations[0]?.scheduleItems?.[0];
    expect(Date.parse(item?.scheduledStartAt ?? "")).toBe(Date.parse(toKstIso(day(1), "10:30")));
    expect(Date.parse(item?.scheduledEndAt ?? "")).toBe(Date.parse(toKstIso(day(1), "11:00")));
    expect(
      await screen.findByRole("button", { name: "국민대 앞 아파트 전화로 시간 바꾸기" }),
    ).toBeTruthy();
  });

  it("고객이 답한 시간 밖이면 고객 확인을 남겨야 보낸다", async () => {
    prepare();
    setMockVisitStaff({ enabled: true });
    const user = userEvent.setup();
    show();
    const dialog = await openConfirm(user);
    await fillConfirm(user, dialog, "15:00");
    await user.click(within(dialog).getByRole("button", { name: "방문 확정" }));
    expect(within(dialog).getByText(/고객이 답한 가능 시간 밖이거나/)).toBeTruthy();
    expect(getMockVisitStaffState().confirmations).toHaveLength(0);

    await user.click(within(dialog).getByRole("checkbox", { name: /고객에게도 이 시간을/ }));
    await pick(user, dialog, "고객 확인 방법", "문자 메시지");
    await user.click(
      within(dialog).getByRole("button", { name: "고객 확인 시각을 지금으로 입력" }),
    );
    await afterDoubleClickGuard();
    await user.click(within(dialog).getByRole("button", { name: "방문 확정" }));
    await waitFor(() => expect(getMockVisitStaffState().confirmations).toHaveLength(1));
    expect(getMockVisitStaffState().confirmations[0]?.customerConsentMethod).toBe("MESSAGE");
  });

  it("승인자 조건을 벗어나면 이유와 예외 동의 방법을 알려 준다", async () => {
    prepare();
    setMockVisitStaff({ enabled: true, outsideStarts: [toKstIso(day(1), "10:30")] });
    const user = userEvent.setup();
    show();
    const dialog = await openConfirm(user);
    await fillConfirm(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "방문 확정" }));
    expect(await within(dialog).findByText(/승인자가 연 시간 밖입니다/)).toBeTruthy();
    await user.click(within(dialog).getByRole("checkbox", { name: /조건을 벗어나는 것까지/ }));
    await afterDoubleClickGuard();
    await user.click(within(dialog).getByRole("button", { name: "방문 확정" }));
    await waitFor(() => expect(getMockVisitStaffState().confirmations).toHaveLength(1));
    expect(getMockVisitStaffState().confirmations[0]?.outsideApprovedTime).toBe(true);
  });

  it("저장 결과를 모르면 내용을 잠그고 같은 키와 같은 내용으로만 다시 확인한다", async () => {
    prepare();
    setMockVisitStaff({ enabled: true });
    const sent: Array<{ key: string | null; body: string }> = [];
    server.use(
      http.post(PHONE_PATH, async ({ request }) => {
        sent.push({
          key: request.headers.get("Idempotency-Key"),
          body: await request.clone().text(),
        });
        return sent.length === 1 ? HttpResponse.error() : undefined;
      }),
    );
    const user = userEvent.setup();
    show();
    const dialog = await openConfirm(user);
    await fillConfirm(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "방문 확정" }));
    expect(await within(dialog).findByText(/저장되었는지 아직 확인하지 못했습니다/)).toBeTruthy();
    expect(within(dialog).getByLabelText("시작 시각").matches(":disabled")).toBe(true);
    await afterDoubleClickGuard();
    await user.click(within(dialog).getByRole("button", { name: "결과 다시 확인" }));
    expect(await screen.findByText(/방문을 .*확정했습니다/)).toBeTruthy();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[0]?.key).toBeTruthy();
  });

  it("다시 확인할 때 권한 오류가 와도 저장되지 않았다고 말하지 않는다", async () => {
    prepare();
    setMockVisitStaff({ enabled: true });
    let calls = 0;
    server.use(
      http.post(PHONE_PATH, () => {
        calls += 1;
        return calls === 1 ? HttpResponse.error() : mockErrors.forbidden();
      }),
    );
    const user = userEvent.setup();
    show();
    const dialog = await openConfirm(user);
    await fillConfirm(user, dialog);
    await user.click(within(dialog).getByRole("button", { name: "방문 확정" }));
    await afterDoubleClickGuard();
    await user.click(await within(dialog).findByRole("button", { name: "결과 다시 확인" }));
    await waitFor(() => expect(calls).toBe(2));
    expect(await within(dialog).findByText(/저장되었는지 아직 확인하지 못했습니다/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "결과 다시 확인" })).toBeTruthy();
  });

  it("매물을 건너뛰면 신청 목록에서 빠지고 되돌릴 수 있다", async () => {
    prepare();
    setMockVisitStaff({ enabled: true });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "역삼 오피스텔 건너뛰기" }));
    const dialog = screen.getByRole("dialog", { name: "이번 조율에서 건너뛰기" });
    await user.click(within(dialog).getByRole("button", { name: "건너뛰기" }));
    expect(within(dialog).getByText("건너뛰는 이유를 선택해 주세요.")).toBeTruthy();
    await pick(user, dialog, "건너뛰는 이유", "고객이 보지 않기로 함");
    await afterDoubleClickGuard();
    await user.click(within(dialog).getByRole("button", { name: "건너뛰기" }));
    const restore = await screen.findByRole("button", {
      name: "역삼 오피스텔 건너뛰기 되돌리기",
    });
    // 하나 남은 매물은 건너뛸 수 없다.
    expect(screen.queryByRole("button", { name: "국민대 앞 아파트 건너뛰기" })).toBeNull();
    await user.click(restore);
    expect(await screen.findByRole("button", { name: "국민대 앞 아파트 건너뛰기" })).toBeTruthy();
  });

  it("고객에게 들은 가능 시간을 대신 적는다", async () => {
    prepare({ status: "TIME_COLLECTING", customerTimeSlots: [] });
    setMockVisitStaff({ enabled: true });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "가능 시간 대신 적기" }));
    const dialog = screen.getByRole("dialog", { name: "고객 가능 시간 대신 적기" });
    await pick(user, dialog, "들은 방법", "전화");
    await user.click(within(dialog).getByRole("button", { name: "들은 시각을 지금으로 입력" }));
    change(dialog, "가능한 날짜 1", day(2));
    change(dialog, "시작 시각 1", "14:00");
    change(dialog, "종료 시각 1", "13:00");
    await user.click(within(dialog).getByRole("button", { name: "가능 시간 저장" }));
    expect(within(dialog).getByText("종료 시각은 시작 시각보다 뒤여야 합니다.")).toBeTruthy();
    change(dialog, "종료 시각 1", "16:00");
    await afterDoubleClickGuard();
    await user.click(within(dialog).getByRole("button", { name: "가능 시간 저장" }));
    expect(await screen.findByText("고객 가능 시간을 적었습니다.")).toBeTruthy();
    expect(await screen.findByRole("list", { name: "대신 적은 고객 가능 시간" })).toBeTruthy();
    expect(getMockVisitState().coordinations[0]?.status).toBe("COORDINATABLE");
  });

  it("중개보조원에게는 확정과 건너뛰기를 보이지 않는다", async () => {
    prepare();
    setMockVisitState({ callerRole: "DEPUTY", deputyAssignedIds: [801] });
    setMockVisitStaff({ enabled: true });
    show("DEPUTY");
    expect(await screen.findByRole("heading", { name: "전화로 조율" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /전화로 확정/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /건너뛰기/ })).toBeNull();
    expect(screen.getByRole("button", { name: "가능 시간 대신 적기" })).toBeTruthy();
  });

  it("조회하지 못하면 이 영역에만 오류를 보이고 다시 불러온다", async () => {
    prepare();
    setMockVisitStaff({ enabled: true });
    server.use(
      http.get("/api/visit-coordinations/:id/staff-coordination", () => mockErrors.forbidden(), {
        once: true,
      }),
    );
    const user = userEvent.setup();
    show();
    const heading = await screen.findByRole("heading", { name: "전화로 조율" });
    const section = heading.closest("section") as HTMLElement;
    await user.click(within(section).getByRole("button", { name: "다시 불러오기" }));
    expect(await within(section).findByText("매물별 방문")).toBeTruthy();
  });
});
