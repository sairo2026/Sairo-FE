// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
import { resetMockIdempotency } from "@/mocks/idempotency";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { kstParts } from "../model/time";
import { CoordinationDetailScreen } from "./coordination-detail-screen";
import { CoordinationListScreen } from "./coordination-list-screen";
import { DirectRecordScreen } from "./direct-record-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation,
  usePathname: () => "/coordinations",
  useSearchParams: () => new URLSearchParams(),
}));

const RECORD_PATH = "/api/visit-coordinations/direct-records";
const HOUR_MS = 3_600_000;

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
  resetMockIdempotency();
  navigation.push.mockClear();
});

afterAll(() => stopServer());

type User = ReturnType<typeof userEvent.setup>;

const isoFromNow = (ms: number) => new Date(Date.now() + ms).toISOString();
/** 저장 버튼은 더블 클릭 방지로 300ms 안의 연속 클릭을 무시한다. */
const afterDoubleClickGuard = () => new Promise((resolve) => setTimeout(resolve, 350));

/** 기록 요청의 키와 본문을 모으고 응답은 모의 서버에 맡긴다. */
function captureRecords() {
  const sent: Array<{ key: string | null; body: Record<string, unknown> }> = [];
  server.use(
    http.post(RECORD_PATH, async ({ request }) => {
      sent.push({
        key: request.headers.get("Idempotency-Key"),
        body: (await request.clone().json()) as Record<string, unknown>,
      });
      return undefined;
    }),
  );
  return sent;
}

async function openForm() {
  setMockVisitState({ directRecordEnabled: true });
  const user = userEvent.setup();
  renderOffice(<DirectRecordScreen />, { role: "OWNER" });
  await screen.findByRole("heading", { name: "다녀온 방문 기록" });
  return user;
}

/** 한 시간 전에 시작한 방문으로 매물 하나를 채운다. */
async function pickVisit(user: User) {
  await user.type(screen.getByRole("combobox", { name: "매물 검색" }), "국민대");
  await user.click(await screen.findByRole("option", { name: /국민대 앞 아파트/ }));
  const { date, time } = kstParts(isoFromNow(-HOUR_MS));
  fireEvent.change(screen.getByLabelText("방문 날짜"), { target: { value: date } });
  fireEvent.change(screen.getByLabelText("시작 시각"), { target: { value: time } });
}

function buildRecorded(partial: Partial<MockCoordination> = {}): MockCoordination {
  return buildMockCoordination({
    coordinationId: 901,
    status: "VISIT_COMPLETED",
    customerId: 0,
    customerName: "",
    candidateProperties: [buildMockCandidate({ candidatePropertyId: 9011, propertyId: 501 })],
    scheduleItems: [
      {
        itemId: 9111,
        candidatePropertyId: 9011,
        state: "VALID",
        result: "COMPLETED",
        resultRecordedAt: isoFromNow(-HOUR_MS),
        correctionCount: 0,
        scheduledStartAt: isoFromNow(-2 * HOUR_MS),
        scheduledEndAt: isoFromNow(-HOUR_MS),
      },
    ],
    directRecord: {
      recordedByName: "이중개",
      recordedAt: isoFromNow(-HOUR_MS),
      approverApprovalRecorded: false,
      customerConsentRecorded: false,
      customers: [],
    },
    ...partial,
  });
}

describe("다녀온 방문 기록 진입", () => {
  it("기능이 없는 서버에서는 목록에 단추가 없고 주소로 열어도 양식이 나오지 않는다", async () => {
    renderOffice(<CoordinationListScreen />, { role: "OWNER" });
    await screen.findByText("김수요");
    expect(screen.queryByRole("link", { name: "다녀온 방문 기록" })).toBeNull();
    cleanup();
    renderOffice(<DirectRecordScreen />, { role: "OWNER" });
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "방문 기록하기" })).toBeNull();
  });

  it("기능이 켜지면 목록에 단추와 직접 기록 표시를 보여준다", async () => {
    setMockVisitState({ directRecordEnabled: true, coordinations: [buildRecorded()] });
    renderOffice(<CoordinationListScreen />, { role: "OWNER" });
    const link = await screen.findByRole("link", { name: "다녀온 방문 기록" });
    expect(link.getAttribute("href")).toBe("/coordinations/direct-record");
    expect(screen.getByText("직접 기록")).not.toBeNull();
    expect(screen.getByRole("link", { name: "고객 미지정" })).not.toBeNull();
  });
});

describe("다녀온 방문 기록", () => {
  it("매물과 시작 시각만으로 기록하고 상세로 이동한다", async () => {
    const sent = captureRecords();
    const user = await openForm();
    expect(
      screen.getByText(/승인자 승인과 고객 동의는 사이로에서 확인하지 않았습니다/),
    ).not.toBeNull();
    await pickVisit(user);
    await user.click(screen.getByRole("button", { name: "방문 기록하기" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/coordinations/8100"));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.key).toBeTruthy();
    expect(sent[0]?.body).toMatchObject({
      customerIds: [],
      managerMembershipId: null,
      acknowledgeOverlaps: false,
    });
    expect(getMockVisitState().coordinations[0]?.directRecord?.customers).toEqual([]);
  });

  it("기록한 뒤 상세로 옮겨 가는 동안에는 다시 보낼 수 없고 기록한 방문으로 갈 수 있다", async () => {
    const sent = captureRecords();
    const user = await openForm();
    await pickVisit(user);
    await user.click(screen.getByRole("button", { name: "방문 기록하기" }));
    // 이동을 흉내 낸 함수는 아무 일도 하지 않으므로 이동이 늦어진 화면과 같다.
    const link = await screen.findByRole("link", { name: "기록한 방문 보기" });
    expect(link.getAttribute("href")).toBe("/coordinations/8100");
    await afterDoubleClickGuard();
    const submit = screen.getByRole<HTMLButtonElement>("button", { name: "방문 기록하기" });
    expect(submit.disabled).toBe(true);
    fireEvent.submit(submit.closest("form") as HTMLFormElement);
    await afterDoubleClickGuard();
    expect(sent).toHaveLength(1);
  });

  it("매물을 고르지 않거나 아직 오지 않은 시각이면 보내지 않는다", async () => {
    const sent = captureRecords();
    const user = await openForm();
    await user.click(screen.getByRole("button", { name: "방문 기록하기" }));
    expect(await screen.findByText("방문한 매물을 1개 이상 선택해 주세요.")).not.toBeNull();
    await pickVisit(user);
    const { date, time } = kstParts(isoFromNow(HOUR_MS));
    fireEvent.change(screen.getByLabelText("방문 날짜"), { target: { value: date } });
    fireEvent.change(screen.getByLabelText("시작 시각"), { target: { value: time } });
    await afterDoubleClickGuard();
    await user.click(screen.getByRole("button", { name: "방문 기록하기" }));
    expect(await screen.findByText(/아직 오지 않은 시각입니다/)).not.toBeNull();
    expect(sent).toHaveLength(0);
  });

  it("확정된 방문과 겹치면 보여 주고, 확인한 뒤에만 새 키로 기록한다", async () => {
    setMockVisitState({
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          status: "CONFIRMED",
          candidateProperties: [buildMockCandidate({ candidatePropertyId: 8011, propertyId: 501 })],
          scheduleItems: [
            {
              itemId: 7500,
              candidatePropertyId: 8011,
              state: "VALID",
              result: "SCHEDULED",
              resultRecordedAt: null,
              correctionCount: 0,
              scheduledStartAt: isoFromNow(-2 * HOUR_MS),
              scheduledEndAt: isoFromNow(HOUR_MS),
            },
          ],
        }),
      ],
    });
    const sent = captureRecords();
    const user = await openForm();
    await pickVisit(user);
    await user.click(screen.getByRole("button", { name: "방문 기록하기" }));
    const dialog = await screen.findByRole("dialog", {
      name: "같은 시간에 확정된 방문이 있습니다",
    });
    expect(within(dialog).getByText(/담당자·매물의 다른 방문과 겹칩니다/)).not.toBeNull();
    expect(
      within(dialog).getByRole("link", { name: "예약한 방문에 결과 적기" }).getAttribute("href"),
    ).toBe("/coordinations/801");
    expect(getMockVisitState().coordinations).toHaveLength(1);
    await user.click(within(dialog).getByRole("button", { name: "확인했고 기록하기" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    expect(sent.map((item) => item.body.acknowledgeOverlaps)).toEqual([false, true]);
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
    expect(getMockVisitState().coordinations).toHaveLength(2);
    // 겹침을 확인하고 기록한 뒤에도 확인창이 남아 한 번 더 보내지 않는다.
    expect(await screen.findByRole("link", { name: "기록한 방문 보기" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "확인했고 기록하기" })).toBeNull();
  });

  it("결과를 모르면 내용을 잠그고 같은 키로만 다시 확인한다", async () => {
    const user = await openForm();
    await pickVisit(user);
    let lostKey: string | null = null;
    server.use(
      http.post(
        RECORD_PATH,
        ({ request }) => {
          lostKey = request.headers.get("Idempotency-Key");
          return HttpResponse.error();
        },
        { once: true },
      ),
    );
    await user.click(screen.getByRole("button", { name: "방문 기록하기" }));
    expect(await screen.findByText(/기록되었는지 확인하지 못했습니다/)).not.toBeNull();
    expect((screen.getByLabelText("시작 시각") as HTMLInputElement).disabled).toBe(true);
    const sent = captureRecords();
    await user.click(screen.getByRole("button", { name: "기록 결과 확인" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
    expect(lostKey).toBeTruthy();
    expect(sent.map((item) => item.key)).toEqual([lostKey]);
  });
});

describe("직접 기록한 방문 상세", () => {
  it("승인과 동의를 확인하지 않은 기록으로 보이고 조율 단계를 끝낸 것처럼 보이지 않는다", async () => {
    setMockVisitState({ directRecordEnabled: true, coordinations: [buildRecorded()] });
    renderOffice(<CoordinationDetailScreen coordinationId={901} />, { role: "OWNER" });
    expect(
      await screen.findByRole("heading", { name: "고객 미지정 방문 기록", level: 1 }),
    ).not.toBeNull();
    expect(screen.getByRole("heading", { name: "직원이 직접 기록한 방문" })).not.toBeNull();
    expect(
      screen.getByText("승인자 승인과 고객 동의는 사이로에서 확인하지 않았습니다."),
    ).not.toBeNull();
    expect(screen.queryByText("지난 단계")).toBeNull();
    expect(screen.queryByText(/확정된 방문/)).toBeNull();
  });

  it("결과 정정에서 취소를 고를 수 없다", async () => {
    setMockVisitState({ directRecordEnabled: true, coordinations: [buildRecorded()] });
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={901} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: /결과 정정/ }));
    const select = within(await screen.findByRole("dialog")).getByLabelText("방문 결과");
    expect(within(select).queryByRole("option", { name: "취소" })).toBeNull();
    expect(within(select).getAllByRole("option").length).toBeGreaterThanOrEqual(2);
  });

  it("고객을 나중에 연결하면 첫 번째 고객이 대표로 보인다", async () => {
    setMockVisitState({ directRecordEnabled: true, coordinations: [buildRecorded()] });
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={901} />, { role: "OWNER" });
    await user.type(await screen.findByRole("combobox", { name: "고객 검색" }), "김수요");
    const options = await screen.findAllByRole("option", { name: /김수요/ });
    await user.click(options[0] as HTMLElement);
    await user.click(screen.getByRole("button", { name: "고른 고객 연결" }));
    expect(
      await screen.findByRole("heading", { name: "김수요 고객 방문 기록", level: 1 }),
    ).not.toBeNull();
    const linked = getMockVisitState().coordinations[0]?.directRecord?.customers;
    expect(linked).toHaveLength(1);
    expect(linked?.[0]?.representative).toBe(true);
  });

  it("읽기만 가능한 상태에서는 고객 연결을 보이지 않는다", async () => {
    setMockVisitState({ directRecordEnabled: true, coordinations: [buildRecorded()] });
    renderOffice(<CoordinationDetailScreen coordinationId={901} />, {
      role: "OWNER",
      isReadOnly: true,
    });
    expect(await screen.findByText("연결한 고객이 없습니다.")).not.toBeNull();
    expect(screen.queryByRole("combobox", { name: "고객 검색" })).toBeNull();
  });
});
