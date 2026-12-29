// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { getMockCustomerState, resetMockCustomerState } from "@/mocks/handlers/customer";
import {
  buildMockInquiry,
  getMockCustomerActivity,
  resetMockCustomerActivity,
  setMockCustomerActivity,
} from "@/mocks/handlers/customer-activity";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import { resetMockWorkState } from "@/mocks/handlers/work";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { SESSION_CHANNEL_NAME } from "@/shared/session/session-broadcast";
import { renderOffice } from "@/shared/testing/office-render";
import type { RenderOptions } from "@/shared/testing/office-render";
import { CustomerDetailScreen } from "./customer-detail-screen";
import { CustomerListScreen } from "./customer-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/customers/301",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockCustomerState();
  resetMockCustomerActivity();
  resetMockPropertyState();
  resetMockWorkState();
  resetMockWorkFeatures();
});

afterAll(() => stopServer());

function renderDetail(options: RenderOptions = {}) {
  return renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT", ...options });
}

async function openTab(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("tab", { name }));
}

describe("기능이 없는 서버", () => {
  it("고객 상세는 지금 탭과 내용만 보이고 새 조회를 하지 않는다", async () => {
    setMockWorkFeatures(null);
    const paths: string[] = [];
    server.events.on("request:start", ({ request }) => paths.push(new URL(request.url).pathname));
    renderDetail();
    await screen.findByRole("heading", { name: "김수요" });
    await waitFor(() => expect(paths).toContain("/api/work/features"));
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "기본 정보",
      "희망조건",
      "관련 매물",
      "계약",
      "상담 이력",
      "방문·업무",
    ]);
    expect(screen.queryByText("연락 가능 시간")).toBeNull();
    expect(paths.some((path) => /timeline|inquiries|contact-hours/.test(path))).toBe(false);
    server.events.removeAllListeners();
  });

  it("후보 매물은 기존 조회로 찾고 이유를 꾸며 내지 않는다", async () => {
    setMockWorkFeatures(null);
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "희망조건");
    await user.click(screen.getByRole("button", { name: "후보 매물 보기" }));
    expect(await screen.findByRole("link", { name: "국민대 앞 아파트" })).not.toBeNull();
    expect(screen.getByText(/단순 필터로 찾은 결과/)).not.toBeNull();
    expect(screen.queryByText(/맞는 조건/)).toBeNull();
  });
});

describe("전체 이력", () => {
  it("상담·방문·계약·업무를 최근 것부터 쉬운 말로 보여 주고 원본으로 잇는다", async () => {
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "전체 이력");
    const list = await screen.findByRole("list", { name: "지난 기록" });
    const times = [...list.querySelectorAll("time")].map((item) => Date.parse(item.dateTime));
    expect(times.length).toBeGreaterThan(4);
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(within(list).getByText("시간 수집 중 → 확정 완료")).not.toBeNull();
    expect(within(list).getByRole("link", { name: "방문 조율 보기" }).getAttribute("href")).toBe(
      "/coordinations/9",
    );
    expect(within(list).getAllByRole("link", { name: "계약 보기" })).toHaveLength(2);
    expect(list.textContent).not.toMatch(/[A-Z]{4,}/);
  });

  it("종류를 고르면 그 종류만 다시 받는다", async () => {
    const types: Array<string | null> = [];
    server.use(
      http.get("/api/customers/301/timeline", ({ request }) => {
        types.push(new URL(request.url).searchParams.get("types"));
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "전체 이력");
    await screen.findByRole("list", { name: "지난 기록" });
    await user.click(screen.getByRole("button", { name: "방문" }));
    await waitFor(() => expect(types).toEqual([null, "VISIT"]));
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "지난 기록" })).getAllByRole("listitem"),
      ).toHaveLength(1),
    );
    await user.click(screen.getByRole("button", { name: "담당 변경" }));
    expect(await screen.findByText("담당 변경 기록이 없습니다")).not.toBeNull();
  });

  it("더 보기를 누르면 앞 기록에 이어 붙이고, 더 받지 못해도 받은 기록은 남긴다", async () => {
    let failNext = true;
    const page = (cursor: string | null) => ({
      customerId: 301,
      items: [
        {
          kind: "TASK_CREATED",
          at: cursor ? "2026-10-01T09:00:00+09:00" : "2026-11-01T09:00:00+09:00",
          sourceId: cursor ? 1 : 2,
          title: cursor ? "앞선 업무" : "최근 업무",
        },
      ],
      nextCursor: cursor ? null : "next",
      hasNext: cursor === null,
    });
    server.use(
      http.get("/api/customers/301/timeline", ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        if (cursor && failNext) {
          failNext = false;
          return errorResponse(429, "RATE_LIMITED", "제한", { retryAfterSeconds: 1 });
        }
        return HttpResponse.json(page(cursor));
      }),
    );
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "전체 이력");
    await user.click(await screen.findByRole("button", { name: "이전 기록 더 보기" }));
    const retry = await screen.findByRole("button", { name: "다시 불러오기" });
    expect(screen.getByText("최근 업무")).not.toBeNull();
    await user.click(retry);
    expect(await screen.findByText("앞선 업무")).not.toBeNull();
    expect(screen.getByText("최근 업무")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "이전 기록 더 보기" })).toBeNull();
  });

  it("볼 권한이 없으면 이력 대신 권한 안내를 보인다", async () => {
    server.use(http.get("/api/customers/301/timeline", () => mockErrors.forbidden()));
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "전체 이력");
    expect(await screen.findByRole("heading", { name: /권한/ })).not.toBeNull();
    expect(screen.queryByRole("list", { name: "지난 기록" })).toBeNull();
  });

  it("모르는 종류와 상태가 와도 화면이 깨지지 않고 영어 값을 보이지 않는다", async () => {
    server.use(
      http.get("/api/customers/301/timeline", () =>
        HttpResponse.json({
          customerId: 301,
          items: [
            { kind: "SOMETHING_NEW", at: "2026-11-02T09:00:00+09:00" },
            { kind: "CONTRACT_STATUS", at: "2026-11-01T09:00:00+09:00", toStatus: "NEW_STATE" },
          ],
          nextCursor: null,
          hasNext: false,
        }),
      ),
    );
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "전체 이력");
    const list = await screen.findByRole("list", { name: "지난 기록" });
    expect(within(list).getByText("확인 필요")).not.toBeNull();
    expect(list.textContent).not.toMatch(/SOMETHING|NEW_STATE/);
  });
});

describe("다음 연락일", () => {
  async function fillDate(user: ReturnType<typeof userEvent.setup>, value: string) {
    await openTab(user, "전체 이력");
    await user.click(await screen.findByRole("button", { name: "다음 연락일 정하기" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/^담당자/) as HTMLSelectElement).value).toBe("2"),
    );
    fireEvent.change(within(dialog).getByLabelText(/^연락할 날짜/), { target: { value } });
    return dialog;
  }

  it("고객 담당자의 업무로 저장하고 할 일에 바로 보인다", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post("/api/tasks", async ({ request }) => {
        bodies.push(await request.clone().json());
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderDetail();
    const dialog = await fillDate(user, "2099-01-05");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText(/다음 연락일을 업무로 저장했습니다/)).not.toBeNull();
    const upcoming = screen.getByRole("list", { name: "다음 연락과 할 일" });
    expect(await within(upcoming).findByText("다음 연락: 김수요")).not.toBeNull();
    expect(bodies).toEqual([
      {
        title: "다음 연락: 김수요",
        assigneeMembershipId: 2,
        dueDate: "2099-01-05",
        dueTime: null,
        relatedCustomerId: 301,
        relatedPropertyId: null,
        memo: null,
      },
    ]);
  });

  it("지난 날짜는 보내지 않고 알려 준다", async () => {
    const user = userEvent.setup();
    renderDetail();
    const dialog = await fillDate(user, "2020-01-05");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(within(dialog).getByText("오늘이나 그 뒤의 날짜를 골라 주세요.")).not.toBeNull();
    expect(
      getMockCustomerState().customers.find((item) => item.customerId === 301)?.tasks,
    ).toHaveLength(1);
  });

  it("응답을 받지 못하면 다시 보내지 않고 저장되었는지 먼저 확인한다", async () => {
    let posts = 0;
    server.use(
      http.post("/api/tasks", () => {
        posts += 1;
        const { customers } = getMockCustomerState();
        const target = customers.find((item) => item.customerId === 301);
        target?.tasks.push({
          taskId: 77,
          title: "다음 연락: 김수요",
          dueDate: "2099-01-05",
          status: "TODO",
        });
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderDetail();
    const dialog = await fillDate(user, "2099-01-05");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await user.click(await within(dialog).findByRole("button", { name: "저장 결과 확인" }));
    expect(await screen.findByText(/다음 연락일을 업무로 저장했습니다/)).not.toBeNull();
    expect(posts).toBe(1);
  });

  it("읽기 전용이면 정할 수 없다", async () => {
    const user = userEvent.setup();
    renderDetail({ isReadOnly: true });
    await openTab(user, "전체 이력");
    await screen.findByRole("list", { name: "지난 기록" });
    expect(screen.queryByRole("button", { name: "다음 연락일 정하기" })).toBeNull();
  });
});

describe("문의별 상태", () => {
  it("문의를 추가하고 상태를 바꾸면 기록에 남는다", async () => {
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "문의");
    expect(await screen.findByText("등록한 문의가 없습니다")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "문의 추가" }));
    let dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^문의 이름/), "정릉 월세");
    await user.selectOptions(within(dialog).getByLabelText(/^희망조건/), "81");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText("문의를 추가했습니다.")).not.toBeNull();
    expect(await screen.findByRole("heading", { name: "정릉 월세" })).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "정릉 월세 상태 바꾸기" }));
    dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^진행 상태/), "CONTACTED");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText("문의를 바꿨습니다.")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "정릉 월세 상태 기록 보기" }));
    expect(await screen.findByText(/문의 접수 → 연락함/)).not.toBeNull();
  });

  it("추가 결과를 모르면 내용을 잠그고 같은 키로 다시 확인해 한 건만 만든다", async () => {
    const requestKeys: Array<string | null> = [];
    let isFirst = true;
    server.use(
      http.post("/api/customers/301/inquiries", ({ request }) => {
        requestKeys.push(request.headers.get("Idempotency-Key"));
        if (!isFirst) return undefined;
        isFirst = false;
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "문의");
    await user.click(await screen.findByRole("button", { name: "문의 추가" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    const check = await within(dialog).findByRole("button", { name: "저장 결과 확인" });
    expect(
      within(dialog)
        .getByLabelText(/^진행 상태/)
        .closest("fieldset")?.disabled,
    ).toBe(true);
    await user.click(check);
    expect(await screen.findByText("문의를 추가했습니다.")).not.toBeNull();
    expect(requestKeys).toHaveLength(2);
    expect(requestKeys[0]).toBeTruthy();
    expect(requestKeys[1]).toBe(requestKeys[0]);
    expect(getMockCustomerActivity().inquiries).toHaveLength(1);
  });

  it("다른 사람이 먼저 바꿨으면 최신 내용을 불러온 뒤에만 다시 저장한다", async () => {
    setMockCustomerActivity({
      inquiries: [buildMockInquiry({ inquiryId: 4, customerId: 301, title: "역삼 전세" })],
    });
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "문의");
    await user.click(await screen.findByRole("button", { name: "역삼 전세 상태 바꾸기" }));
    setMockCustomerActivity({
      inquiries: [
        buildMockInquiry({
          inquiryId: 4,
          customerId: 301,
          title: "역삼 전세",
          status: "VISITED",
          version: 2,
        }),
      ],
    });
    const dialog = await screen.findByRole("dialog");
    const status = within(dialog).getByLabelText(/^진행 상태/) as HTMLSelectElement;
    await user.selectOptions(status, "CONTACTED");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await user.click(await within(dialog).findByRole("button", { name: "최신 내용 불러오기" }));
    await waitFor(() => expect(status.value).toBe("VISITED"));
    await user.selectOptions(status, "CONTRACTED");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText("문의를 바꿨습니다.")).not.toBeNull();
    expect(getMockCustomerActivity().inquiries[0]).toMatchObject({
      status: "CONTRACTED",
      version: 3,
    });
  });

  it("다른 탭에서 계정이 바뀌면 적던 내용을 닫고 비운다", async () => {
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "문의");
    await user.click(await screen.findByRole("button", { name: "문의 추가" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^상태 메모/), "이전 계정 메모");
    const channel = new BroadcastChannel(SESSION_CHANNEL_NAME);
    await act(async () => {
      channel.postMessage({ type: "signed-out", scope: "member", source: "other-tab", at: 1 });
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    channel.close();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByDisplayValue("이전 계정 메모")).toBeNull();
  });
});

describe("연락 가능 시간", () => {
  it("요일을 골라 넣고 저장하면 묶어서 보여 준다", async () => {
    const versions: Array<string | null> = [];
    server.use(
      http.put("/api/customers/301/contact-hours", ({ request }) => {
        versions.push(request.headers.get("If-Match"));
        return undefined;
      }),
    );
    const user = userEvent.setup();
    renderDetail();
    await user.click(await screen.findByRole("button", { name: "연락 가능 시간 적기" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "월" }));
    await user.click(within(dialog).getByRole("button", { name: "화" }));
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(within(dialog).getByText(/아직 들어가지 않았습니다/)).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "시간 넣기" }));
    await user.type(within(dialog).getByLabelText(/^메모/), "문자 먼저");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText("월·화 10:00~18:00")).not.toBeNull();
    expect(screen.getByText("문자 먼저")).not.toBeNull();
    // 처음 저장할 때는 version이 없어 If-Match를 보내지 않는다.
    expect(versions).toEqual([null]);
  });

  it("저장 결과를 모르면 다시 읽어 저장된 것을 확인한다", async () => {
    let puts = 0;
    server.use(
      http.put("/api/customers/301/contact-hours", async ({ request }) => {
        puts += 1;
        const body = (await request.json()) as { windows: []; note: string };
        setMockCustomerActivity({
          hours: { 301: { ...body, updatedAt: "2026-11-10T09:00:00+09:00", version: 1 } },
        });
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderDetail();
    await user.click(await screen.findByRole("button", { name: "연락 가능 시간 적기" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^메모/), "저녁에 전화");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await user.click(await within(dialog).findByRole("button", { name: "저장 결과 확인" }));
    expect(await screen.findByText("연락 가능 시간을 저장했습니다.")).not.toBeNull();
    expect(screen.getByText("저녁에 전화")).not.toBeNull();
    expect(puts).toBe(1);
  });
});

describe("후보 매물의 이유", () => {
  it("맞는 조건과 확인할 조건을 나눠 보인다", async () => {
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "희망조건");
    await user.click(screen.getByRole("button", { name: "후보 매물 보기" }));
    const row = (await screen.findByRole("link", { name: "국민대 앞 아파트" })).closest("li");
    expect(row?.textContent).toContain("맞는 조건: 거래유형");
    expect(row?.textContent).toContain("확인 필요: 입주일");
    expect(screen.getByText(/적합성을 보증하지 않습니다/)).not.toBeNull();
  });

  it("첫 묶음이 비어도 더 살펴볼 매물이 있으면 없다고 하지 않고 이어서 찾는다", async () => {
    server.use(
      http.get("/api/demand-conditions/81/matching-properties", ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.get("cursor") === "next"
            ? {
                items: [{ propertyId: 9, name: "뒤쪽 매물", dealType: "MONTHLY", reasons: [] }],
                hasNext: false,
                nextCursor: null,
              }
            : { items: [], hasNext: true, nextCursor: "next" },
        ),
      ),
    );
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "희망조건");
    await user.click(screen.getByRole("button", { name: "후보 매물 보기" }));
    const more = await screen.findByRole("button", { name: "더 찾기" });
    expect(screen.queryByText("조건에 맞는 후보 매물이 없습니다.")).toBeNull();
    await user.click(more);
    expect(await screen.findByRole("link", { name: "뒤쪽 매물" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "더 찾기" })).toBeNull();
  });
});

describe("매물명·주소로 고객 찾기", () => {
  async function search(keyword: string) {
    const user = userEvent.setup();
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await user.type(await screen.findByRole("searchbox", { name: "고객 검색" }), keyword);
    await user.click(screen.getByRole("button", { name: "검색" }));
    return user;
  }

  it("매물에 연결된 소유자를 역할과 매물과 함께 보인다", async () => {
    await search("국민대 앞");
    const section = await screen.findByRole("region", { name: "매물명·주소로 찾은 고객" });
    expect(within(section).getByRole("link", { name: "김수요" }).getAttribute("href")).toBe(
      "/customers/301",
    );
    expect(within(section).getByText("소유자")).not.toBeNull();
    expect(within(section).getByText(/국민대 앞 아파트 · 서울특별시 성북구/)).not.toBeNull();
  });

  it("시간 안에 다 찾지 못하면 없다고 하지 않고 다시 찾게 한다", async () => {
    let calls = 0;
    server.use(
      http.post("/api/field-search", () => {
        calls += 1;
        return HttpResponse.json({ properties: [], moreProperties: false, incomplete: true });
      }),
    );
    const user = await search("성북구");
    expect(await screen.findByText(/일부만 보여 줍니다/)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "다시 찾기" }));
    await waitFor(() => expect(calls).toBe(2));
  });

  it("이 검색이 없는 서버에서는 목록만 보인다", async () => {
    setMockWorkFeatures(null);
    let calls = 0;
    server.use(
      http.post("/api/field-search", () => {
        calls += 1;
        return undefined;
      }),
    );
    await search("국민대 앞");
    await waitFor(() => expect(calls).toBe(1));
    expect(await screen.findByText(/조건에 맞는 고객이 없습니다/)).not.toBeNull();
    expect(screen.queryByText("매물명·주소로 찾은 고객")).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 찾기" })).toBeNull();
  });
});
