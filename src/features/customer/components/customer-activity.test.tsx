// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getResponse, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { getMockCustomerState, resetMockCustomerState } from "@/mocks/handlers/customer";
import {
  buildMockInquiry,
  customerActivityHandlers,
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
import { activityKeys } from "../hooks/customer-activity-queries";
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

describe("일부 기능만 켜진 서버", () => {
  it("문의가 꺼져 있으면 문의 등록과 조회만 숨기고 이력은 그대로 보인다", async () => {
    setMockWorkFeatures({ customerTimeline: true, inquiryStatus: false });
    const paths: string[] = [];
    server.events.on("request:start", ({ request }) => paths.push(new URL(request.url).pathname));
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "이력 모아보기");
    expect(await screen.findByRole("list", { name: "활동 기록" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "다음 연락일 정하기" })).not.toBeNull();
    expect(screen.queryByRole("tab", { name: "문의" })).toBeNull();
    expect(screen.queryByRole("button", { name: "문의 추가" })).toBeNull();
    await openTab(user, "상담 이력");
    expect(await screen.findByText("예산을 다시 확인했다.")).not.toBeNull();
    await openTab(user, "기본 정보");
    expect(screen.queryByRole("button", { name: "연락 가능 시간 적기" })).toBeNull();
    expect(paths.some((path) => /inquiries|contact-hours/.test(path))).toBe(false);
    server.events.removeAllListeners();
  });

  it("연락 정보를 받지 않는 서버에는 새 항목을 null로도 보내지 않는다", async () => {
    setMockWorkFeatures({ customerTimeline: true, inquiryStatus: true });
    const bodies: Array<Record<string, unknown>> = [];
    server.events.on("request:start", async ({ request }) => {
      const { pathname } = new URL(request.url);
      if (request.method !== "POST" || !/(inquiries|consultations|tasks)$/.test(pathname)) return;
      bodies.push((await request.clone().json()) as Record<string, unknown>);
    });
    const user = userEvent.setup();
    renderDetail();

    await openTab(user, "문의");
    await user.click(await screen.findByRole("button", { name: "문의 추가" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText(/^방문 방법/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText("문의를 추가했습니다.")).not.toBeNull();

    await openTab(user, "상담 이력");
    await user.click(await screen.findByRole("button", { name: "상담 등록" }));
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText(/^상담 방법/)).toBeNull();
    await user.type(within(dialog).getByLabelText("상담 내용"), "다시 통화했다.");
    await user.click(within(dialog).getByRole("button", { name: "등록" }));
    expect(await screen.findByText("상담 이력을 등록했습니다.")).not.toBeNull();

    await openTab(user, "이력 모아보기");
    await user.click(await screen.findByRole("button", { name: "다음 연락일 정하기" }));
    dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect((within(dialog).getByLabelText(/^담당자/) as HTMLSelectElement).value).toBe("2"),
    );
    fireEvent.change(within(dialog).getByLabelText(/^연락할 날짜/), {
      target: { value: "2099-01-05" },
    });
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText(/다음 연락일을 업무로 저장했습니다/)).not.toBeNull();

    expect(bodies).toHaveLength(3);
    for (const body of bodies) {
      expect(Object.keys(body)).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/visitMethod|contactMethod|taskKind/)]),
      );
    }
    server.events.removeAllListeners();
  });
});

describe("이력 모아보기", () => {
  it("상담·방문·계약·업무를 최근 것부터 쉬운 말로 보여 주고 원본으로 잇는다", async () => {
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "이력 모아보기");
    const list = await screen.findByRole("list", { name: "활동 기록" });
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
    await openTab(user, "이력 모아보기");
    await screen.findByRole("list", { name: "활동 기록" });
    await user.click(screen.getByRole("button", { name: "방문" }));
    await waitFor(() => expect(types).toEqual([null, "VISIT"]));
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "활동 기록" })).getAllByRole("listitem"),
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
    await openTab(user, "이력 모아보기");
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
    await openTab(user, "이력 모아보기");
    expect(await screen.findByRole("heading", { name: /권한/ })).not.toBeNull();
    expect(screen.queryByRole("list", { name: "활동 기록" })).toBeNull();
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
    await openTab(user, "이력 모아보기");
    const list = await screen.findByRole("list", { name: "활동 기록" });
    expect(within(list).getByText("확인 필요")).not.toBeNull();
    expect(list.textContent).not.toMatch(/SOMETHING|NEW_STATE/);
  });
});

describe("재연락·문자·예정 구분", () => {
  it("서버가 알려 준 종류만 구분하고, 문자는 직원이 적은 기록임을 밝힌다", async () => {
    server.use(
      http.get("/api/customers/301/timeline", () =>
        HttpResponse.json({
          customerId: 301,
          items: [
            { kind: "SOMETHING_NEW", at: "2099-01-05T14:00:00+09:00" },
            {
              kind: "TASK_CREATED",
              at: "2026-11-03T09:00:00+09:00",
              title: "다시 전화",
              taskKind: "RECONTACT",
            },
            {
              kind: "CONSULTATION",
              at: "2026-11-02T09:00:00+09:00",
              toStatus: "FOLLOWUP",
              contactMethod: "SMS",
            },
            { kind: "CONSULTATION", at: "2026-11-01T09:00:00+09:00", toStatus: "FOLLOWUP" },
          ],
          nextCursor: null,
          hasNext: false,
        }),
      ),
    );
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "이력 모아보기");
    const list = await screen.findByRole("list", { name: "활동 기록" });
    const rows = within(list)
      .getAllByRole("listitem")
      .map((row) => row.textContent ?? "");
    expect(rows[0]).toMatch(/^예정기록/);
    expect(rows[1]).toMatch(/^재연락 추가/);
    expect(rows[2]).toMatch(/^문자.*직원이 직접 적은 기록/);
    expect(rows[3]).toMatch(/^상담.*후속상담$/);
    expect(within(list).getAllByText("예정")).toHaveLength(1);
  });

  it("잘린 상담만 더 있다고 알리고 상담 이력의 원문으로 잇는다", async () => {
    const { consultations } = getMockCustomerState();
    const target = consultations.find((item) => item.consultationId === 2);
    if (!target) throw new Error("상담 모의 자료가 없다");
    target.content = `${"가".repeat(200)} 끝부분`;
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "이력 모아보기");
    const open = await screen.findByRole("button", { name: "상담 이력에서 원문 보기" });
    expect(screen.queryByText(/끝부분/)).toBeNull();
    await user.click(open);
    expect(await screen.findByText(/끝부분/)).not.toBeNull();
    const tab = screen.getByRole("tab", { name: "상담 이력" });
    expect(tab.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab);
  });

  it("문의 상태 기록은 서버가 더 있다고 할 때만 더 있다고 알린다", async () => {
    let hasMore: boolean | undefined = true;
    setMockCustomerActivity({
      inquiries: [buildMockInquiry({ inquiryId: 4, customerId: 301, title: "역삼 전세" })],
    });
    server.use(
      http.get("/api/customers/301/inquiries/4/history", () =>
        HttpResponse.json({
          items: [
            { fromStatus: "INQUIRY", toStatus: "CONTACTED", at: "2026-11-10T09:00:00+09:00" },
          ],
          hasMore,
        }),
      ),
    );
    for (const expected of [1, 0]) {
      const user = userEvent.setup();
      renderDetail();
      await openTab(user, "문의");
      await user.click(await screen.findByRole("button", { name: "역삼 전세 상태 기록 보기" }));
      await screen.findByText(/문의 접수 → 연락함/);
      expect(screen.queryAllByText(/더 오래된 기록이 있습니다/)).toHaveLength(expected);
      cleanup();
      hasMore = undefined;
    }
  });

  it("상담 방법을 적고 정정하면 이력에 문자로 보이고 이전 방법이 남는다", async () => {
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "상담 이력");
    await user.click(await screen.findByRole("button", { name: "상담 등록" }));
    let dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^상담 방법/), "PHONE");
    await user.type(within(dialog).getByLabelText("상담 내용"), "입주일을 물었다.");
    await user.click(within(dialog).getByRole("button", { name: "등록" }));
    const row = (await screen.findByText("입주일을 물었다.")).closest("li") as HTMLElement;
    expect(row.textContent).toContain("전화 · 작성 이중개");
    // 방법을 적지 않은 기존 상담에는 아무 방법도 보이지 않는다.
    const old = screen.getByText("예산을 다시 확인했다.").closest("li");
    expect(old?.textContent).toContain("2026-11-01 14:00 · 작성 이중개");

    await user.click(within(row).getByRole("button", { name: "정정" }));
    dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^상담 방법/), "SMS");
    await user.type(within(dialog).getByLabelText(/^정정 사유/), "방법 오입력");
    await user.click(within(dialog).getByRole("button", { name: "정정 저장" }));
    await user.click(
      await within(
        (await screen.findByText(/ · 문자 · 작성/)).closest("li") as HTMLElement,
      ).findByRole("button", { name: "정정됨 1회" }),
    );
    expect(await screen.findByText(/이전 방법: 전화/)).not.toBeNull();
  });
});

describe("다음 연락일", () => {
  async function fillDate(user: ReturnType<typeof userEvent.setup>, value: string) {
    await openTab(user, "이력 모아보기");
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
        taskKind: "RECONTACT",
      },
    ]);
    expect(
      await within(await screen.findByRole("list", { name: "활동 기록" })).findByText(
        "재연락 추가",
      ),
    ).not.toBeNull();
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

  it("응답을 받지 못하면 다시 보내지 않고, 같은 제목과 날짜의 업무가 있어도 저장했다고 하지 않는다", async () => {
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
    const similar = await within(dialog).findByRole("list", { name: "비슷한 업무" });
    expect(similar.textContent).toBe("2099-01-05 · 다음 연락: 김수요");
    expect(within(dialog).getByText(/다른 사람이 만든 것인지는 알 수 없으니/)).not.toBeNull();
    expect(screen.queryByText(/업무로 저장했습니다/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "이 업무로 두기" }));
    expect(await screen.findByText(/다시 저장하지 않았습니다/)).not.toBeNull();
    expect(screen.queryByText(/업무로 저장했습니다/)).toBeNull();
    expect(posts).toBe(1);
  });

  it("저장되지 않았으면 사용자가 다시 입력해 저장할 때만 한 번 더 보낸다", async () => {
    let posts = 0;
    server.use(
      http.post("/api/tasks", () => {
        posts += 1;
        return posts === 1 ? HttpResponse.error() : undefined;
      }),
    );
    const user = userEvent.setup();
    renderDetail();
    const dialog = await fillDate(user, "2099-01-05");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await user.click(await within(dialog).findByRole("button", { name: "저장 결과 확인" }));
    expect(
      await within(dialog).findByText(/아직 이 고객의 할 일에 보이지 않습니다/),
    ).not.toBeNull();
    expect(within(dialog).queryByRole("button", { name: "이 업무로 두기" })).toBeNull();
    expect(posts).toBe(1);
    await user.click(within(dialog).getByRole("button", { name: "다시 입력" }));
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText(/다음 연락일을 업무로 저장했습니다/)).not.toBeNull();
    expect(posts).toBe(2);
  });

  it("읽기 전용이면 정할 수 없다", async () => {
    const user = userEvent.setup();
    renderDetail({ isReadOnly: true });
    await openTab(user, "이력 모아보기");
    await screen.findByRole("list", { name: "활동 기록" });
    expect(screen.queryByRole("button", { name: "다음 연락일 정하기" })).toBeNull();
  });
});

describe("문의별 상태", () => {
  it("끝낸 희망조건은 새 문의에 고를 수 없고 이미 연결한 문의에는 그대로 남는다", async () => {
    const [customer] = getMockCustomerState().customers;
    for (const item of customer?.demandConditions ?? [])
      Object.assign(item, { endedAt: "2026-11-20T09:00:00+09:00" });
    setMockCustomerActivity({
      inquiries: [
        buildMockInquiry({
          inquiryId: 900,
          customerId: customer?.customerId ?? 0,
          title: "정릉 월세",
          demandConditionId: 81,
        }),
      ],
    });
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "문의");
    await user.click(await screen.findByRole("button", { name: "문의 추가" }));
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText(/^희망조건/)).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "닫기" }));
    await user.click(screen.getByRole("button", { name: "정릉 월세 상태 바꾸기" }));
    dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByLabelText(/^희망조건/) as HTMLSelectElement;
    expect(field.value).toBe("81");
  });

  it("문의를 추가하고 상태를 바꾸면 기록에 남는다", async () => {
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "문의");
    expect(await screen.findByText("등록한 문의가 없습니다")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "문의 추가" }));
    let dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^문의 이름/), "정릉 월세");
    await user.selectOptions(within(dialog).getByLabelText(/^희망조건/), "81");
    await user.selectOptions(within(dialog).getByLabelText(/^방문 방법/), "OCCUPANT_PRESENT");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText("문의를 추가했습니다.")).not.toBeNull();
    expect(await screen.findByRole("heading", { name: "정릉 월세" })).not.toBeNull();
    expect(screen.getByText("방문 방법: 거주자가 있을 때 방문")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "정릉 월세 상태 바꾸기" }));
    dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^진행 상태/), "CONTACTED");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await screen.findByText("문의를 바꿨습니다.")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "정릉 월세 상태 기록 보기" }));
    expect(await screen.findByText(/문의 접수 → 연락함/)).not.toBeNull();
  });

  it("서버에 저장된 뒤 응답만 잃어도 같은 키로 다시 확인해 한 건만 만든다", async () => {
    const requestKeys: Array<string | null> = [];
    let isFirst = true;
    server.use(
      http.post("/api/customers/301/inquiries", async ({ request }) => {
        requestKeys.push(request.headers.get("Idempotency-Key"));
        if (!isFirst) return undefined;
        isFirst = false;
        const saved = await getResponse(customerActivityHandlers, request.clone());
        expect(saved?.status).toBe(201);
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
    expect(getMockCustomerActivity().inquiries).toHaveLength(1);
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

describe("문의 건수", () => {
  it("등록할 수 있는 건수를 넘으면 저장되지 않은 까닭과 할 일을 알린다", async () => {
    setMockCustomerActivity({
      inquiries: Array.from({ length: 100 }, (_, index) =>
        buildMockInquiry({ inquiryId: index + 1, customerId: 301, title: `문의 ${index + 1}` }),
      ),
    });
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "문의");
    await user.click(await screen.findByRole("button", { name: "문의 추가" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    expect(await within(dialog).findByText(/100건까지라 저장되지 않았습니다/)).not.toBeNull();
    expect(within(dialog).getByRole("button", { name: "저장" })).not.toBeNull();
    expect(getMockCustomerActivity().inquiries).toHaveLength(100);
  });

  it("다 보여 주지 못한 문의가 있으면 더 있다고 알린다", async () => {
    server.use(
      http.get("/api/customers/301/inquiries", () =>
        HttpResponse.json({
          customerId: 301,
          items: [buildMockInquiry({ inquiryId: 4, customerId: 301, title: "역삼 전세" })],
          hasMore: true,
        }),
      ),
    );
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "문의");
    expect(await screen.findByText(/더 오래된 문의가 있지만/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "이전 문의 더 보기" })).toBeNull();
  });

  it("이어 읽을 수 있으면 이전 문의를 더 보고, 거기 있는 문의도 다시 읽어 확인한다", async () => {
    const recent = buildMockInquiry({ inquiryId: 5, customerId: 301, title: "최근 문의" });
    const old = buildMockInquiry({ inquiryId: 4, customerId: 301, title: "오래된 문의" });
    setMockCustomerActivity({ inquiries: [recent, old] });
    const cursors: Array<string | null> = [];
    server.use(
      http.get("/api/customers/301/inquiries", ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        cursors.push(cursor);
        return HttpResponse.json(
          cursor === "next"
            ? { customerId: 301, items: [recent, old], hasMore: false, nextCursor: null }
            : { customerId: 301, items: [recent], hasMore: true, nextCursor: "next" },
        );
      }),
      http.patch("/api/customers/301/inquiries/4", () => HttpResponse.error()),
    );
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "문의");
    const more = await screen.findByRole("button", { name: "이전 문의 더 보기" });
    expect(screen.queryByText(/더 오래된 문의가 있지만/)).toBeNull();
    await user.click(more);
    const edit = await screen.findByRole("button", { name: "오래된 문의 상태 바꾸기" });
    expect(screen.getAllByRole("heading", { name: "최근 문의" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "이전 문의 더 보기" })).toBeNull();
    expect(cursors).toEqual([null, "next"]);
    await user.click(edit);
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^진행 상태/), "CONTACTED");
    await user.click(within(dialog).getByRole("button", { name: "저장" }));
    await user.click(await within(dialog).findByRole("button", { name: "저장 결과 확인" }));
    expect(await within(dialog).findByText(/아직 저장되지 않았습니다/)).not.toBeNull();
    expect(cursors).toEqual([null, "next", null, "next"]);
  });
});

describe("문의 권한 회수", () => {
  it.each([
    ["역삼 전세 상태 바꾸기", /메모/],
    ["문의 추가", /메모/],
  ])(
    "%s 창은 잠시 실패한 재조회로는 남고, 권한이 거두어지면 닫혀 다시 열리지 않는다",
    async (name, field) => {
      setMockCustomerActivity({
        inquiries: [buildMockInquiry({ inquiryId: 4, customerId: 301, title: "역삼 전세" })],
      });
      let answer: () => Response | undefined = () => undefined;
      server.use(http.get("/api/customers/301/inquiries", () => answer()));
      const user = userEvent.setup();
      const { queryClient } = renderDetail();
      await openTab(user, "문의");
      await screen.findByRole("button", { name: "역삼 전세 상태 바꾸기" });
      await user.click(screen.getByRole("button", { name }));
      const note = within(await screen.findByRole("dialog")).getByLabelText(field);
      await user.clear(note);
      await user.type(note, "잔금일 협의");
      const refresh = () =>
        act(() => queryClient.invalidateQueries({ queryKey: activityKeys.inquiries(301) }));
      answer = () => mockErrors.server();
      await refresh();
      expect(screen.getByDisplayValue("잔금일 협의")).toBe(note);
      answer = () => mockErrors.forbidden();
      await refresh();
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.queryByRole("button", { name: "문의 추가" })).toBeNull();
      answer = () => undefined;
      await refresh();
      expect(await screen.findByRole("button", { name: "문의 추가" })).not.toBeNull();
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );
});

describe("연락 가능 시간", () => {
  it("적는 중에 다시 불러오기가 잠시 실패해도 적던 내용이 남고, 권한이 거두어지면 닫는다", async () => {
    const user = userEvent.setup();
    const { queryClient } = renderDetail();
    await user.click(await screen.findByRole("button", { name: "연락 가능 시간 적기" }));
    const note = within(await screen.findByRole("dialog")).getByLabelText(/^메모/);
    await user.type(note, "저녁에 전화");
    const refresh = () =>
      act(() => queryClient.invalidateQueries({ queryKey: ["customer", "contact-hours"] }));
    server.use(http.get("/api/customers/301/contact-hours", () => mockErrors.server()));
    await refresh();
    expect(await screen.findByText(/마지막으로 불러온 것이라/)).not.toBeNull();
    expect(screen.getByDisplayValue("저녁에 전화")).toBe(note);
    server.use(http.get("/api/customers/301/contact-hours", () => mockErrors.forbidden()));
    await refresh();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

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

  it("다시 찾다가 권한이 거두어지면 앞서 받은 후보를 바로 숨기고, 잠시 실패면 남긴다", async () => {
    const user = userEvent.setup();
    const { queryClient } = renderDetail();
    await openTab(user, "희망조건");
    await user.click(screen.getByRole("button", { name: "후보 매물 보기" }));
    await screen.findByRole("link", { name: "국민대 앞 아파트" });
    const refresh = () =>
      act(() => queryClient.invalidateQueries({ queryKey: ["customer", "candidates"] }));
    const url = "/api/demand-conditions/81/matching-properties";
    server.use(http.get(url, () => mockErrors.server()));
    await refresh();
    expect(await screen.findByText(/마지막으로 불러온 것이라/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "국민대 앞 아파트" })).not.toBeNull();
    server.use(http.get(url, () => mockErrors.forbidden()));
    await refresh();
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "국민대 앞 아파트" })).toBeNull(),
    );
    expect(screen.getByRole("button", { name: "후보 다시 불러오기" })).not.toBeNull();
  });

  it("고객 담당자가 아니라 맞는 이유를 받지 못하면 지금까지의 후보를 보인다", async () => {
    server.use(
      http.get("/api/demand-conditions/81/matching-properties", () => mockErrors.notFound()),
    );
    const user = userEvent.setup();
    renderDetail();
    await openTab(user, "희망조건");
    await user.click(screen.getByRole("button", { name: "후보 매물 보기" }));
    expect(await screen.findByRole("link", { name: "국민대 앞 아파트" })).not.toBeNull();
    expect(screen.queryByText(/맞는 조건:/)).toBeNull();
    expect(screen.queryByRole("button", { name: /추천에서 빼기/ })).toBeNull();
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

describe("추천에서 빼기", () => {
  async function openCandidates(options: RenderOptions = {}) {
    const user = userEvent.setup();
    renderDetail(options);
    await openTab(user, "희망조건");
    await user.click(screen.getByRole("button", { name: "후보 매물 보기" }));
    await screen.findByText(/적합성을 보증하지 않습니다/);
    return user;
  }

  const excludedPage = (restoredAt: string | null) => ({
    items: [
      {
        propertyId: 501,
        propertyName: "국민대 앞 아파트",
        reason: null,
        excludedAt: "2026-11-09T09:00:00+09:00",
        excludedByName: "이중개",
        restoredAt,
        restoredByName: restoredAt ? "김대표" : null,
      },
    ],
    size: 25,
    hasNext: false,
    nextCursor: null,
  });

  it("뺀 기록의 다음 쪽은 서버가 준 cursor를 그대로 보내 이어서 받는다", async () => {
    const asked: string[] = [];
    server.use(
      http.get("/api/demand-conditions/81/excluded-properties", ({ request }) => {
        const { search, searchParams } = new URL(request.url);
        asked.push(search);
        const [first] = excludedPage(null).items;
        return HttpResponse.json(
          searchParams.has("cursor")
            ? {
                ...excludedPage(null),
                items: [{ ...first, propertyId: 502, propertyName: "둘째" }],
              }
            : { ...excludedPage(null), hasNext: true, nextCursor: "1.A.id.D.0.57" },
        );
      }),
    );
    const user = await openCandidates();
    await user.click(screen.getByRole("button", { name: "뺀 후보 보기" }));
    await user.click(await screen.findByRole("button", { name: "뺀 후보 더 보기" }));
    const list = await screen.findByRole("list", { name: "뺀 후보" });
    expect(await within(list).findByRole("link", { name: "둘째" })).not.toBeNull();
    expect(within(list).getByRole("link", { name: "국민대 앞 아파트" })).not.toBeNull();
    expect(asked).toEqual(["?size=25", "?size=25&cursor=1.A.id.D.0.57"]);
    expect(screen.queryByRole("button", { name: "뺀 후보 더 보기" })).toBeNull();
  });

  it("사유를 골라 빼고, 누가 언제 뺐는지 보고 되돌린다", async () => {
    const user = await openCandidates();
    await user.click(screen.getByRole("button", { name: "국민대 앞 아파트 추천에서 빼기" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText(/^빼는 이유/), "CUSTOMER_DECLINED");
    await user.click(within(dialog).getByRole("button", { name: "빼기" }));
    // 후보가 모두 빠져도 뺀 기록이 있으면 되돌릴 길을 남긴다.
    expect(await screen.findByText("조건에 맞는 후보 매물이 없습니다.")).not.toBeNull();
    await user.click(await screen.findByRole("button", { name: "뺀 후보 보기" }));
    const list = await screen.findByRole("list", { name: "뺀 후보" });
    expect(list.textContent).toContain(
      "2026-11-10 09:00 · 이중개 · 추천에서 뺌 · 고객이 원하지 않음",
    );
    await user.click(within(list).getByRole("button", { name: "국민대 앞 아파트 되돌리기" }));
    expect(await screen.findByText(/추천으로 되돌렸습니다/)).not.toBeNull();
    expect(
      await screen.findByRole("button", { name: "국민대 앞 아파트 추천에서 빼기" }),
    ).not.toBeNull();
    expect(screen.getByRole("list", { name: "뺀 후보" }).textContent).toContain("김대표 · 되돌림");
    expect(screen.queryByRole("button", { name: "국민대 앞 아파트 되돌리기" })).toBeNull();
  });

  it("사유를 고르지 않아도 뺄 수 있다", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.put("/api/demand-conditions/81/excluded-properties/501", async ({ request }) => {
        bodies.push(await request.clone().json());
        return undefined;
      }),
    );
    const user = await openCandidates();
    await user.click(screen.getByRole("button", { name: "국민대 앞 아파트 추천에서 빼기" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "빼기" }),
    );
    expect(await screen.findByText(/추천에서 뺐습니다/)).not.toBeNull();
    expect(bodies).toEqual([{ reason: null }]);
  });

  it("빼기의 응답을 잃으면 다시 보내지 않고 뺀 기록을 읽어 확인한다", async () => {
    let puts = 0;
    let isRecorded = false;
    server.use(
      http.put("/api/demand-conditions/81/excluded-properties/501", () => {
        puts += 1;
        return HttpResponse.error();
      }),
      http.get("/api/demand-conditions/81/excluded-properties", () =>
        HttpResponse.json(
          isRecorded
            ? excludedPage(null)
            : { items: [], size: 25, hasNext: false, nextCursor: null },
        ),
      ),
    );
    const user = await openCandidates();
    await user.click(screen.getByRole("button", { name: "국민대 앞 아파트 추천에서 빼기" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "빼기" }));
    expect(await within(dialog).findByText(/뺀 기록에 이 매물이 아직 없습니다/)).not.toBeNull();
    expect(puts).toBe(1);
    isRecorded = true;
    await user.click(within(dialog).getByRole("button", { name: "빼기" }));
    expect(await screen.findByText(/추천에서 뺐습니다/)).not.toBeNull();
    expect(puts).toBe(2);
  });

  it("빼기의 응답을 잃으면 뒤쪽 기록까지 읽고, 읽지 못하면 빠지지 않았다고 하지 않는다", async () => {
    let isBroken = true;
    const other = excludedPage(null).items.map((item) => ({ ...item, propertyId: 9 }));
    server.use(
      http.put("/api/demand-conditions/81/excluded-properties/501", () => HttpResponse.error()),
      http.get("/api/demand-conditions/81/excluded-properties", ({ request }) => {
        if (!new URL(request.url).searchParams.has("cursor")) {
          return HttpResponse.json({ items: other, size: 25, hasNext: true, nextCursor: "next" });
        }
        return isBroken ? mockErrors.forbidden() : HttpResponse.json(excludedPage(null));
      }),
    );
    const user = await openCandidates();
    await user.click(screen.getByRole("button", { name: "국민대 앞 아파트 추천에서 빼기" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "빼기" }));
    expect(await within(dialog).findByText(/빠졌는지 확인하지 못했습니다/)).not.toBeNull();
    isBroken = false;
    await user.click(within(dialog).getByRole("button", { name: "빼기" }));
    expect(await screen.findByText(/추천에서 뺐습니다/)).not.toBeNull();
  });

  it("기록이 너무 많거나 다음 쪽을 알 수 없으면 빠지지 않았다고 단정하지 않는다", async () => {
    let gets = 0;
    let nextCursor: string | null = "next";
    server.use(
      http.put("/api/demand-conditions/81/excluded-properties/501", () => HttpResponse.error()),
      http.get("/api/demand-conditions/81/excluded-properties", () => {
        gets += 1;
        return HttpResponse.json({ items: [], size: 25, hasNext: true, nextCursor });
      }),
    );
    const user = await openCandidates();
    await user.click(screen.getByRole("button", { name: "국민대 앞 아파트 추천에서 빼기" }));
    const dialog = await screen.findByRole("dialog");
    const exclude = within(dialog).getByRole("button", { name: "빼기" });
    await user.click(exclude);
    expect(await within(dialog).findByText(/빠졌는지 확인하지 못했습니다/)).not.toBeNull();
    expect(gets).toBe(8);
    nextCursor = null;
    await user.click(exclude);
    await waitFor(() => expect(gets).toBe(9));
    expect(await within(dialog).findByText(/빠졌는지 확인하지 못했습니다/)).not.toBeNull();
  });

  it("되돌리기의 응답을 잃으면 되돌린 기록을 읽었을 때만 되돌렸다고 한다", async () => {
    let deletes = 0;
    server.use(
      http.delete("/api/demand-conditions/81/excluded-properties/501", () => {
        deletes += 1;
        return HttpResponse.error();
      }),
      http.get("/api/demand-conditions/81/excluded-properties", () =>
        HttpResponse.json(excludedPage(deletes > 1 ? "2026-11-10T09:00:00+09:00" : null)),
      ),
    );
    const user = await openCandidates();
    await user.click(screen.getByRole("button", { name: "뺀 후보 보기" }));
    await user.click(await screen.findByRole("button", { name: "국민대 앞 아파트 되돌리기" }));
    expect(await screen.findByText(/되돌려졌는지 확인하지 못해/)).not.toBeNull();
    expect(deletes).toBe(1);
    await user.click(screen.getByRole("button", { name: "국민대 앞 아파트 되돌리기" }));
    expect(await screen.findByText(/추천으로 되돌렸습니다/)).not.toBeNull();
    expect(deletes).toBe(2);
  });

  it("뺀 후보를 다시 불러오다 권한이 거두어지면 앞서 받은 기록을 바로 숨긴다", async () => {
    const url = "/api/demand-conditions/81/excluded-properties";
    server.use(http.get(url, () => HttpResponse.json(excludedPage(null))));
    const user = userEvent.setup();
    const { queryClient } = renderDetail();
    await openTab(user, "희망조건");
    await user.click(screen.getByRole("button", { name: "후보 매물 보기" }));
    await user.click(await screen.findByRole("button", { name: "뺀 후보 보기" }));
    await screen.findByRole("list", { name: "뺀 후보" });
    server.use(http.get(url, () => mockErrors.forbidden()));
    await act(() => queryClient.invalidateQueries({ queryKey: ["customer", "candidates", 81] }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "뺀 후보" })).toBeNull());
    expect(screen.queryByRole("button", { name: "국민대 앞 아파트 되돌리기" })).toBeNull();
    expect(screen.getByRole("button", { name: "다시 불러오기" })).not.toBeNull();
    // 뺀 기록만 막힌 것이므로 후보는 그대로 보인다.
    expect(screen.getByRole("link", { name: "국민대 앞 아파트" })).not.toBeNull();
  });

  it("빼기가 없는 서버와 읽기 전용에서는 빼기를 보이지 않는다", async () => {
    setMockWorkFeatures({ recommendationReasons: true, matchExclusion: false });
    await openCandidates();
    expect(screen.getByRole("link", { name: "국민대 앞 아파트" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: /추천에서 빼기/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "뺀 후보 보기" })).toBeNull();
    cleanup();
    resetMockWorkFeatures();
    await openCandidates({ isReadOnly: true });
    expect(await screen.findByRole("button", { name: "뺀 후보 보기" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: /추천에서 빼기/ })).toBeNull();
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

  it("보여 줄 고객이 없어도 맞는 매물이 더 있으면 더 있다고 알린다", async () => {
    server.use(
      http.post("/api/field-search", () =>
        HttpResponse.json({
          properties: [{ propertyId: 9, name: "성북 빌라", people: [] }],
          moreProperties: true,
          incomplete: false,
        }),
      ),
    );
    await search("성북구");
    expect(await screen.findByText(/맞는 매물이 더 있습니다/)).not.toBeNull();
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
    expect(await screen.findByText(/조건에 맞는 고객이 없습니다/)).not.toBeNull();
    expect(calls).toBe(0);
    expect(screen.queryByText("매물명·주소로 찾은 고객")).toBeNull();
    expect(screen.queryByRole("button", { name: "다시 찾기" })).toBeNull();
  });
});
