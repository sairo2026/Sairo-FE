// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { VisitContactRecord } from "@/lib/api/contracts/visit-contact.schema";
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
import {
  getMockVisitFollowState,
  resetMockVisitFollowState,
  setMockVisitFollowState,
} from "@/mocks/handlers/visit-follow";
import { server, startMockServer } from "@/mocks/server";
import { ApiError } from "@/shared/api/client";
import { renderOffice } from "@/shared/testing/office-render";
import { createContactRecord } from "../api/contact-record.api";
import { addDays, todayKst } from "../model/time";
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
  resetMockVisitState();
  resetMockVisitFollowState();
  resetMockCustomerState();
  resetMockPropertyState();
});

afterAll(() => stopServer());

const CONTACT_PATH = "/api/visit-coordinations/:id/contact-records";

function prepare(status = "TIME_COLLECTING") {
  setMockVisitState({
    coordinations: [
      buildMockCoordination({
        coordinationId: 801,
        status: status as "TIME_COLLECTING",
        candidateProperties: [
          buildMockCandidate({ candidatePropertyId: 8011, propertyId: 501 }),
          buildMockCandidate({
            candidatePropertyId: 8012,
            propertyId: 502,
            propertyName: "역삼 오피스텔",
          }),
        ],
      }),
    ],
  });
}

function record(partial: Partial<VisitContactRecord> & { id: number }): VisitContactRecord {
  return {
    coordinationId: 801,
    propertyId: null,
    recordKind: "WALK_IN",
    contactParty: "CUSTOMER",
    contactMethod: "IN_PERSON",
    visitStartsAt: "2026-12-05T14:00:00+09:00",
    outsideApprovedTime: false,
    approverConsentMethod: null,
    approverConsentedAt: null,
    memo: null,
    recordedByMembershipId: 2,
    recordedAt: "2026-12-05T14:30:00+09:00",
    ...partial,
  };
}

function seed(items: VisitContactRecord[]) {
  setMockVisitFollowState({ contactRecords: { 801: items } });
}

/** 지금 기준으로 며칠 뒤(음수면 앞)의 서울 날짜. 검증 범위가 지금을 기준으로 하므로 고정 날짜를 쓰지 않는다. */
function daysFromNow(days: number) {
  return addDays(todayKst(), days);
}

function show(role: "OWNER" | "AGENT" | "DEPUTY" = "OWNER", isReadOnly = false) {
  return renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role, isReadOnly });
}

/** 저장 버튼은 더블 클릭 방지로 300ms 안의 연속 클릭을 무시한다. 같은 버튼을 다시 누르는 시험에서 기다린다. */
const afterDoubleClickGuard = () => new Promise((resolve) => setTimeout(resolve, 350));

async function openForm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "방문 연락 기록 추가" }));
  return screen.getByRole("dialog", { name: "방문 연락 기록 남기기" });
}

async function pick(user: ReturnType<typeof userEvent.setup>, group: string, option: string) {
  const fieldset = screen.getByRole("group", { name: group });
  await user.click(within(fieldset).getByRole("radio", { name: option }));
}

async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await pick(user, "방문 종류", "예약 없는 방문");
  await pick(user, "연락한 상대", "고객");
  await pick(user, "연락 방법", "직접 만남");
  fireEvent.change(screen.getByLabelText("방문 예정 날짜"), {
    target: { value: daysFromNow(2) },
  });
  fireEvent.change(screen.getByLabelText("방문 예정 시각"), { target: { value: "10:30" } });
}

function captureBodies() {
  const bodies: Array<Record<string, unknown>> = [];
  server.use(
    http.post(CONTACT_PATH, async ({ request }) => {
      bodies.push((await request.clone().json()) as Record<string, unknown>);
    }),
  );
  return bodies;
}

describe("방문 연락 기록 목록", () => {
  it("최신 기록 먼저 종류·대상·방법·매물·승인 시간 밖 정보와 기록 시각을 보여 준다", async () => {
    prepare();
    seed([
      record({ id: 1, recordKind: "EMERGENCY", contactParty: "APPROVER", contactMethod: "PHONE" }),
      record({
        id: 2,
        recordKind: "PHONE_AGREED",
        contactParty: "BOTH",
        contactMethod: "MESSAGE",
        propertyId: 502,
        outsideApprovedTime: true,
        approverConsentMethod: "PHONE",
        approverConsentedAt: "2026-12-05T13:00:00+09:00",
        memo: "저녁 방문을 허락받았습니다.",
        recordedByName: "이중개",
        recordedAt: "2026-12-06T09:00:00+09:00",
      }),
    ]);
    show();
    const list = await screen.findByRole("list", { name: "방문 연락 기록 목록" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);

    const newest = items[0] as HTMLElement;
    expect(within(newest).getByText("전화로 합의한 방문")).toBeTruthy();
    expect(within(newest).getByText("승인 시간 밖")).toBeTruthy();
    expect(within(newest).getByText(/둘 다 · 문자 메시지/)).toBeTruthy();
    expect(within(newest).getByText("역삼 오피스텔")).toBeTruthy();
    expect(within(newest).getByText("전화 · 2026-12-05 13:00")).toBeTruthy();
    expect(within(newest).getByText("저녁 방문을 허락받았습니다.")).toBeTruthy();
    expect(within(newest).getByText("기록자 이중개 · 기록 2026-12-06 09:00")).toBeTruthy();

    const older = items[1] as HTMLElement;
    expect(within(older).getByText("긴급 방문")).toBeTruthy();
    expect(within(older).queryByText("승인 시간 밖")).toBeNull();
    expect(within(older).getByText(/승인자 · 전화/)).toBeTruthy();
    expect(within(older).getByText("2026-12-05 14:00")).toBeTruthy();
    // 기록자 이름이 없으면 기록 시각만 보인다.
    expect(within(older).getByText("기록 2026-12-05 14:30")).toBeTruthy();
    expect(within(older).queryByText(/기록자/)).toBeNull();
  });

  it("후보에서 빠진 매물과 필드가 비어 있는 기록도 깨지지 않고 보여 준다", async () => {
    prepare();
    seed([
      record({
        id: 3,
        propertyId: 999,
        recordKind: "NEW_KIND",
        outsideApprovedTime: true,
        approverConsentMethod: null,
        approverConsentedAt: null,
      }),
    ]);
    show();
    expect(await screen.findByText("후보에서 빠진 매물")).toBeTruthy();
    expect(screen.getByText("NEW_KIND")).toBeTruthy();
    expect(screen.getByText("동의 정보 없음")).toBeTruthy();
  });

  it("기록이 없으면 빈 상태 문구를 보여 준다", async () => {
    prepare();
    show();
    expect(await screen.findByText("아직 남긴 방문 연락 기록이 없습니다.")).toBeTruthy();
    expect(screen.getByText(/이 기록은 일정을 바꾸지 않고 남기기만 합니다/)).toBeTruthy();
  });

  it("목록을 불러오지 못하면 오류와 다시 불러오기를 보여 주고 다시 시도하면 목록이 나온다", async () => {
    prepare();
    seed([record({ id: 4, memo: "다시 불러온 기록" })]);
    server.use(http.get(CONTACT_PATH, () => mockErrors.server(), { once: true }));
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "다시 불러오기" }));
    expect(await screen.findByText("다시 불러온 기록")).toBeTruthy();
  });

  it("담당 범위 밖이면 권한 안내만 보이고 추가 버튼은 없다", async () => {
    prepare();
    setMockVisitFollowState({ contactForbiddenIds: [801] });
    show("AGENT");
    expect(await screen.findByText(/담당 범위 밖이라 방문 연락 기록을/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "방문 연락 기록 추가" })).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 불러오기" })).toBeNull();
  });

  it("서버가 아직 연락 기록 기능을 열지 않아 404이면 준비 안내만 보이고 추가 버튼은 없다", async () => {
    prepare();
    server.use(http.get(CONTACT_PATH, () => new Response("Not Found", { status: 404 })));
    show();
    expect(await screen.findByText(/방문 연락 기록 기능을 준비하고 있습니다/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "방문 연락 기록 추가" })).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 불러오기" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("취소된 조율에서는 기록을 추가할 수 없고 남긴 기록은 볼 수 있다", async () => {
    prepare("CANCELLED");
    seed([record({ id: 5, memo: "취소 전에 남긴 기록" })]);
    show();
    expect(await screen.findByText("취소 전에 남긴 기록")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "방문 연락 기록 추가" })).toBeNull();
    expect(screen.getByText(/취소된 조율에는 기록을 남길 수 없습니다/)).toBeTruthy();
  });

  it("읽기 전용 상태에서는 추가 버튼이 비활성이다", async () => {
    prepare();
    show("OWNER", true);
    const button = await screen.findByRole("button", { name: "방문 연락 기록 추가" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("중개보조원 화면에도 같은 영역이 있다", async () => {
    prepare();
    setMockVisitState({ callerRole: "DEPUTY", deputyAssignedIds: [801] });
    show("DEPUTY");
    expect(await screen.findByRole("heading", { name: "방문 연락 기록" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "방문 연락 기록 추가" })).toBeTruthy();
  });
});

describe("방문 연락 기록 입력", () => {
  it("대화상자와 입력 칸이 접근 이름을 갖고 안내 문구를 보여 준다", async () => {
    prepare();
    const user = userEvent.setup();
    show();
    const dialog = await openForm(user);
    for (const group of ["방문 종류", "연락한 상대", "연락 방법", "방문 예정 일시"]) {
      expect(within(dialog).getByRole("group", { name: group })).toBeTruthy();
    }
    expect(within(dialog).getByRole("radio", { name: "긴급 방문" })).toBeTruthy();
    expect(within(dialog).getByRole("radio", { name: "전화로 합의한 방문" })).toBeTruthy();
    expect(within(dialog).getByLabelText("방문 예정 날짜")).toBeTruthy();
    expect(within(dialog).getByLabelText("방문 예정 시각")).toBeTruthy();
    expect(within(dialog).getByLabelText("방문할 매물 (선택)")).toBeTruthy();
    expect(within(dialog).getByLabelText("메모 (선택)")).toBeTruthy();
    const checkbox = within(dialog).getByRole("checkbox", {
      name: "승인자가 가능하다고 한 시간 밖입니다",
    });
    expect((checkbox as HTMLInputElement).checked).toBe(false);
    expect(checkbox.getAttribute("aria-describedby")).toBe("contact-record-consent-notice");
    expect(
      within(dialog).getByText(
        "승인자가 거절한 시간대에 방문하려면 승인자에게 동의를 받은 방법과 시각을 남겨야 합니다.",
      ),
    ).toBeTruthy();
    expect(within(dialog).getByText("메모에는 전화번호를 적지 마세요.")).toBeTruthy();
    expect(
      within(dialog).getByText(/지금부터 7일 전 ~ 30일 이내만 입력할 수 있습니다/),
    ).toBeTruthy();
    expect(within(dialog).getByText("이 기록은 일정을 바꾸지 않고 남기기만 합니다.")).toBeTruthy();
    // 종류·대상·방법은 기본값 없이 시작한다.
    expect(within(dialog).queryAllByRole("radio", { checked: true })).toHaveLength(0);
    // 매물 선택에는 이 조율의 후보 매물만 있다.
    const options = within(within(dialog).getByLabelText("방문할 매물 (선택)")).getAllByRole(
      "option",
    );
    expect(options.map((option) => option.textContent)).toEqual([
      "선택 안 함",
      "국민대 앞 아파트",
      "역삼 오피스텔",
    ]);
  });

  it("아무것도 입력하지 않고 저장하면 필수 오류만 보이고 요청은 가지 않는다", async () => {
    prepare();
    const bodies = captureBodies();
    const user = userEvent.setup();
    show();
    const dialog = await openForm(user);
    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));
    expect(within(dialog).getByText("방문 종류를 선택해 주세요.")).toBeTruthy();
    expect(within(dialog).getByText("연락한 상대를 선택해 주세요.")).toBeTruthy();
    expect(within(dialog).getByText("연락 방법을 선택해 주세요.")).toBeTruthy();
    expect(within(dialog).getByText("방문 예정 날짜와 시각을 입력해 주세요.")).toBeTruthy();
    expect(bodies).toHaveLength(0);
  });

  it("방문 예정 일시가 범위를 벗어나면 보내기 전에 막는다", async () => {
    prepare();
    const bodies = captureBodies();
    const user = userEvent.setup();
    show();
    const dialog = await openForm(user);
    await fillRequired(user);
    fireEvent.change(screen.getByLabelText("방문 예정 날짜"), {
      target: { value: daysFromNow(40) },
    });
    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));
    expect(
      within(dialog).getByText("방문 예정 일시는 지금부터 7일 전 ~ 30일 이내로 입력해 주세요."),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("방문 예정 날짜"), {
      target: { value: daysFromNow(-9) },
    });
    await afterDoubleClickGuard();
    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));
    expect(within(dialog).getByText(/7일 전 ~ 30일 이내로 입력해 주세요/)).toBeTruthy();
    expect(bodies).toHaveLength(0);
  });

  it("시간 밖을 체크하면 동의 입력이 나타나고 비워 두면 저장할 수 없다", async () => {
    prepare();
    const bodies = captureBodies();
    const user = userEvent.setup();
    show();
    const dialog = await openForm(user);
    expect(within(dialog).queryByRole("group", { name: "승인자 동의 방법" })).toBeNull();
    await fillRequired(user);
    await user.click(
      within(dialog).getByRole("checkbox", { name: "승인자가 가능하다고 한 시간 밖입니다" }),
    );
    expect(within(dialog).getByRole("group", { name: "승인자 동의 방법" })).toBeTruthy();
    expect(within(dialog).getByLabelText("동의 받은 날짜")).toBeTruthy();
    expect(within(dialog).getByLabelText("동의 받은 시각")).toBeTruthy();

    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));
    expect(within(dialog).getByText("승인자에게 동의를 받은 방법을 선택해 주세요.")).toBeTruthy();
    expect(within(dialog).getByText("동의를 받은 날짜와 시각을 입력해 주세요.")).toBeTruthy();
    expect(bodies).toHaveLength(0);

    // 방법만 고르고 일시를 비우면 일시 쪽만 남는다.
    await pick(user, "승인자 동의 방법", "전화");
    await afterDoubleClickGuard();
    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));
    expect(within(dialog).queryByText("승인자에게 동의를 받은 방법을 선택해 주세요.")).toBeNull();
    expect(within(dialog).getByText("동의를 받은 날짜와 시각을 입력해 주세요.")).toBeTruthy();
    expect(bodies).toHaveLength(0);
  });

  it("동의 받은 일시가 미래이면 막는다", async () => {
    prepare();
    const bodies = captureBodies();
    const user = userEvent.setup();
    show();
    const dialog = await openForm(user);
    await fillRequired(user);
    await user.click(
      within(dialog).getByRole("checkbox", { name: "승인자가 가능하다고 한 시간 밖입니다" }),
    );
    await pick(user, "승인자 동의 방법", "전화");
    fireEvent.change(screen.getByLabelText("동의 받은 날짜"), {
      target: { value: daysFromNow(1) },
    });
    fireEvent.change(screen.getByLabelText("동의 받은 시각"), { target: { value: "09:00" } });
    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));
    expect(within(dialog).getByText("동의 받은 일시는 지금보다 뒤일 수 없습니다.")).toBeTruthy();
    expect(bodies).toHaveLength(0);
  });

  it("시간 밖이 아니면 outsideApprovedTime false만 보내고 저장 뒤 목록과 안내가 갱신된다", async () => {
    prepare();
    const bodies = captureBodies();
    const user = userEvent.setup();
    show();
    const dialog = await openForm(user);
    await fillRequired(user);
    await user.selectOptions(within(dialog).getByLabelText("방문할 매물 (선택)"), "502");
    await user.type(within(dialog).getByLabelText("메모 (선택)"), "  현장에서 바로 안내  ");
    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));

    expect(
      await screen.findByText("방문 연락 기록을 남겼습니다. 일정은 바뀌지 않았습니다."),
    ).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toEqual({
      recordKind: "WALK_IN",
      contactParty: "CUSTOMER",
      contactMethod: "IN_PERSON",
      visitStartsAt: `${daysFromNow(2)}T10:30:00+09:00`,
      outsideApprovedTime: false,
      propertyId: 502,
      memo: "현장에서 바로 안내",
    });
    const list = await screen.findByRole("list", { name: "방문 연락 기록 목록" });
    expect(within(list).getByText("예약 없는 방문")).toBeTruthy();
    expect(within(list).getByText("현장에서 바로 안내")).toBeTruthy();
    expect(within(list).getByText(/기록자 이중개 · 기록 /)).toBeTruthy();
    expect(within(list).queryByText("승인 시간 밖")).toBeNull();
    // 기록은 일정을 바꾸지 않는다.
    expect(getMockVisitState().coordinations[0]?.status).toBe("TIME_COLLECTING");
  });

  it("시간 밖이면 동의 방법과 일시를 함께 보내고 목록에 승인 시간 밖 칩이 붙는다", async () => {
    prepare();
    const bodies = captureBodies();
    const user = userEvent.setup();
    show();
    const dialog = await openForm(user);
    await fillRequired(user);
    await user.click(
      within(dialog).getByRole("checkbox", { name: "승인자가 가능하다고 한 시간 밖입니다" }),
    );
    await pick(user, "승인자 동의 방법", "문자 메시지");
    fireEvent.change(screen.getByLabelText("동의 받은 날짜"), {
      target: { value: daysFromNow(-1) },
    });
    fireEvent.change(screen.getByLabelText("동의 받은 시각"), { target: { value: "18:20" } });
    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));

    const list = await screen.findByRole("list", { name: "방문 연락 기록 목록" });
    expect(within(list).getByText("승인 시간 밖")).toBeTruthy();
    expect(bodies[0]).toMatchObject({
      outsideApprovedTime: true,
      approverConsentMethod: "MESSAGE",
      approverConsentedAt: `${daysFromNow(-1)}T18:20:00+09:00`,
    });
    expect(within(list).getByText(`문자 메시지 · ${daysFromNow(-1)} 18:20`)).toBeTruthy();
  });

  it("체크했다가 해제하면 적어 둔 동의 정보는 본문에 섞이지 않는다", async () => {
    prepare();
    const bodies = captureBodies();
    const user = userEvent.setup();
    show();
    const dialog = await openForm(user);
    await fillRequired(user);
    const checkbox = within(dialog).getByRole("checkbox", {
      name: "승인자가 가능하다고 한 시간 밖입니다",
    });
    await user.click(checkbox);
    await pick(user, "승인자 동의 방법", "전화");
    fireEvent.change(screen.getByLabelText("동의 받은 날짜"), {
      target: { value: daysFromNow(-1) },
    });
    fireEvent.change(screen.getByLabelText("동의 받은 시각"), { target: { value: "09:00" } });
    await user.click(checkbox);
    expect(within(dialog).queryByRole("group", { name: "승인자 동의 방법" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toHaveProperty("outsideApprovedTime", false);
    expect(bodies[0]).not.toHaveProperty("approverConsentMethod");
    expect(bodies[0]).not.toHaveProperty("approverConsentedAt");
  });

  it("메모 글자 수를 세고 300자로 제한한다", async () => {
    prepare();
    const user = userEvent.setup();
    show();
    const dialog = await openForm(user);
    const memo = within(dialog).getByLabelText("메모 (선택)") as HTMLTextAreaElement;
    expect(memo.maxLength).toBe(300);
    expect(within(dialog).getByText("0/300자")).toBeTruthy();
    await user.type(memo, "안내 완료");
    expect(within(dialog).getByText("5/300자")).toBeTruthy();
  });

  it("서버 필드 오류를 해당 입력 아래에 보여 주고 대화상자를 유지한다", async () => {
    prepare();
    server.use(
      http.post(CONTACT_PATH, () =>
        mockErrors.validation([
          { field: "memo", code: "INVALID_VALUE", message: "전화번호" },
          { field: "visitStartsAt", code: "OUT_OF_RANGE", message: "범위" },
          { field: "propertyId", code: "INVALID_VALUE", message: "후보 아님" },
        ]),
      ),
    );
    const user = userEvent.setup();
    show();
    const dialog = await openForm(user);
    await fillRequired(user);
    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));

    const memo = within(dialog).getByLabelText("메모 (선택)");
    expect(await within(dialog).findByText(/메모에 전화번호가 들어 있는 것 같습니다/)).toBeTruthy();
    expect(memo.getAttribute("aria-invalid")).toBe("true");
    expect(
      within(dialog).getByText("방문 예정 일시는 지금부터 7일 전 ~ 30일 이내로 입력해 주세요."),
    ).toBeTruthy();
    expect(within(dialog).getByText(/이 조율의 후보 매물만 고를 수 있습니다/)).toBeTruthy();
    expect(within(dialog).getByText(/입력한 내용을 확인해 주세요/)).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();

    // 고치면 그 칸의 오류만 사라진다.
    await user.type(memo, "a");
    expect(within(dialog).queryByText(/메모에 전화번호가 들어 있는 것 같습니다/)).toBeNull();
    expect(within(dialog).getByText(/이 조율의 후보 매물만 고를 수 있습니다/)).toBeTruthy();
  });

  it("서버가 동의 정보 누락을 알리면 동의 입력 아래에 보여 준다", async () => {
    prepare();
    server.use(
      http.post(CONTACT_PATH, () =>
        mockErrors.validation([
          { field: "approverConsentMethod", code: "REQUIRED", message: "필수" },
          { field: "approverConsentedAt", code: "OUT_OF_RANGE", message: "미래" },
        ]),
      ),
    );
    const user = userEvent.setup();
    show();
    const dialog = await openForm(user);
    await fillRequired(user);
    await user.click(
      within(dialog).getByRole("checkbox", { name: "승인자가 가능하다고 한 시간 밖입니다" }),
    );
    await pick(user, "승인자 동의 방법", "전화");
    fireEvent.change(screen.getByLabelText("동의 받은 날짜"), {
      target: { value: daysFromNow(-1) },
    });
    fireEvent.change(screen.getByLabelText("동의 받은 시각"), { target: { value: "09:00" } });
    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));
    expect(
      await within(dialog).findByText("동의 받은 일시는 지금보다 뒤일 수 없습니다."),
    ).toBeTruthy();
    expect(within(dialog).getByText("승인자에게 동의를 받은 방법을 선택해 주세요.")).toBeTruthy();
  });

  it("취소된 조율이라는 409는 전용 안내를 보이고 상세를 새로 불러온다", async () => {
    prepare();
    let detailReads = 0;
    server.events.on("request:start", ({ request }) => {
      if (request.method === "GET" && new URL(request.url).pathname.endsWith("/801")) {
        detailReads += 1;
      }
    });
    const user = userEvent.setup();
    show();
    const dialog = await openForm(user);
    await fillRequired(user);
    // 화면이 열려 있는 사이 다른 곳에서 조율이 취소된 상황이다.
    setMockVisitState({
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          status: "CANCELLED",
          candidateProperties: [buildMockCandidate({ candidatePropertyId: 8011, propertyId: 501 })],
        }),
      ],
    });
    const before = detailReads;
    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));
    expect(
      await within(dialog).findByText(/취소된 조율에는 기록을 남길 수 없습니다\. 화면을 새로 고쳐/),
    ).toBeTruthy();
    await waitFor(() => expect(detailReads).toBeGreaterThan(before));
    server.events.removeAllListeners();
    await user.click(within(dialog).getByRole("button", { name: "취소" }));
    // 상세가 새로 반영되어 추가 버튼이 사라진다.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "방문 연락 기록 추가" })).toBeNull(),
    );
  });

  it("담당 범위 밖(403)은 기존 권한 안내를 보여 준다", async () => {
    prepare();
    server.use(http.post(CONTACT_PATH, () => mockErrors.forbidden()));
    const user = userEvent.setup();
    show("AGENT");
    const dialog = await openForm(user);
    await fillRequired(user);
    await user.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));
    expect(await within(dialog).findByText(/이 작업을 할 권한이 없습니다/)).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("취소를 누르면 입력 없이 닫히고 다시 열면 비어 있다", async () => {
    prepare();
    const bodies = captureBodies();
    const user = userEvent.setup();
    show();
    let dialog = await openForm(user);
    await pick(user, "방문 종류", "긴급 방문");
    await user.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    dialog = await openForm(user);
    expect(within(dialog).queryAllByRole("radio", { checked: true })).toHaveLength(0);
    expect(bodies).toHaveLength(0);
  });
});

describe("방문 연락 기록 모의 서버", () => {
  it("시간 밖인데 동의 정보가 없으면 400 필드 오류(REQUIRED)를 준다", async () => {
    prepare();
    const base = {
      recordKind: "EMERGENCY",
      contactParty: "APPROVER",
      contactMethod: "PHONE",
      visitStartsAt: new Date(Date.now() + 86_400_000).toISOString(),
    } as const;
    const failure = await createContactRecord(801, {
      ...base,
      outsideApprovedTime: true,
    }).catch((caught: unknown) => caught);
    expect(failure).toBeInstanceOf(ApiError);
    const error = failure as ApiError;
    expect(error.status).toBe(400);
    expect(error.code).toBe("INVALID_REQUEST");
    expect(error.fieldErrors?.map((item) => `${item.field}.${item.code}`)).toEqual([
      "approverConsentMethod.REQUIRED",
      "approverConsentedAt.REQUIRED",
    ]);
    // 둘 중 하나만 보내면 없는 쪽만 필수 오류다.
    const half = await createContactRecord(801, {
      ...base,
      outsideApprovedTime: true,
      approverConsentMethod: "PHONE",
    }).catch((caught: unknown) => caught);
    expect((half as ApiError).fieldErrors?.map((item) => item.field)).toEqual([
      "approverConsentedAt",
    ]);
    // 동의 시각이 미래이면 범위 오류다.
    const future = await createContactRecord(801, {
      ...base,
      outsideApprovedTime: true,
      approverConsentMethod: "PHONE",
      approverConsentedAt: new Date(Date.now() + 3_600_000).toISOString(),
    }).catch((caught: unknown) => caught);
    expect((future as ApiError).fieldErrors?.[0]).toMatchObject({
      field: "approverConsentedAt",
      code: "OUT_OF_RANGE",
    });
    expect(getMockVisitFollowState().contactRecords[801] ?? []).toHaveLength(0);
  });

  it("취소된 조율은 409, 후보가 아닌 매물과 전화번호 메모는 400이다", async () => {
    prepare("CANCELLED");
    const valid = {
      recordKind: "WALK_IN",
      contactParty: "CUSTOMER",
      contactMethod: "IN_PERSON",
      visitStartsAt: new Date(Date.now() + 86_400_000).toISOString(),
      outsideApprovedTime: false,
    } as const;
    const cancelled = await createContactRecord(801, valid).catch((caught: unknown) => caught);
    expect((cancelled as ApiError).status).toBe(409);
    expect((cancelled as ApiError).code).toBe("INVALID_TRANSITION");

    prepare();
    const invalid = await createContactRecord(801, {
      ...valid,
      propertyId: 999,
      memo: "연락처 010-1234-5678",
    }).catch((caught: unknown) => caught);
    expect((invalid as ApiError).fieldErrors?.map((item) => `${item.field}.${item.code}`)).toEqual([
      "propertyId.INVALID_VALUE",
      "memo.INVALID_VALUE",
    ]);
  });

  it("목록은 기록 시각이 최신인 것부터, 같으면 id가 큰 것부터 준다", async () => {
    prepare();
    seed([
      record({ id: 1, recordedAt: "2026-12-05T10:00:00+09:00" }),
      record({ id: 3, recordedAt: "2026-12-05T11:00:00+09:00" }),
      record({ id: 2, recordedAt: "2026-12-05T11:00:00+09:00" }),
    ]);
    const response = await fetch("/api/visit-coordinations/801/contact-records");
    const body = (await response.json()) as { items: Array<{ id: number }> };
    expect(body.items.map((item) => item.id)).toEqual([3, 2, 1]);
  });
});
