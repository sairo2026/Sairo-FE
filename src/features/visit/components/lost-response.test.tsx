// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, delay, http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import {
  buildMockCandidate,
  buildMockCoordination,
  getMockVisitState,
  resetMockVisitState,
  setMockVisitState,
} from "@/mocks/handlers/visit";
import { resetMockVisitFollowState } from "@/mocks/handlers/visit-follow";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { addDays, todayKst } from "../model/time";
import { CoordinationCreateScreen } from "./coordination-create-screen";
import { CoordinationDetailScreen } from "./coordination-detail-screen";

const navigation = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: vi.fn() }),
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
  navigation.push.mockClear();
});

afterAll(() => stopServer());

const UNKNOWN =
  /저장 결과를 확인하지 못했습니다\. 같은 내용을 다시 저장하기 전에 (.+)에서 이미 저장되었는지 먼저 확인해 주세요\./;

/** 서버가 처리했는지 알 수 없는 실패의 대표 사례. 모두 같은 안내가 나와야 한다. */
const LOST_RESPONSES: Array<[string, () => Response]> = [
  ["연결 끊김", () => HttpResponse.error()],
  ["서버 오류 500", () => mockErrors.server()],
  ["서버 응답 불가 503", () => mockErrors.maintenance()],
  ["요청 시간 초과 408", () => errorResponse(408, "TEMPORARY_ERROR", "시간 초과")],
];

function expectNoDeveloperCopy() {
  expect(document.body.textContent).not.toMatch(
    /Failed to fetch|서버에 연결하지 못했습니다|인터넷 연결|점검/,
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 변경 요청의 자동 재시도가 켜진 클라이언트. 각 화면의 mutation이 스스로 재시도를 끄는지 확인하는 데 쓴다. */
function retryingClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, networkMode: "always", refetchOnWindowFocus: false },
      mutations: { retry: 3, retryDelay: 1, networkMode: "always" },
    },
  });
}

describe("방문 조율 생성 응답이 유실됐을 때", () => {
  async function pickBasics(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByRole("combobox", { name: "고객 검색" }), "김수요");
    await user.click((await screen.findAllByRole("option", { name: /김수요/ }))[0] as HTMLElement);
    await user.type(screen.getByRole("combobox", { name: "매물 검색" }), "국민대");
    await user.click(await screen.findByRole("option", { name: /국민대 앞 아파트/ }));
  }

  it.each(LOST_RESPONSES)(
    "%s이면 목록 확인 안내를 한 번만 보이고 자동으로 다시 보내지 않는다",
    async (_name, respond) => {
      let posts = 0;
      server.use(
        http.post("/api/visit-coordinations", () => {
          posts += 1;
          return respond();
        }),
      );
      const user = userEvent.setup();
      renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
      await pickBasics(user);
      await user.click(screen.getByRole("button", { name: "조율 만들기" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toMatch(UNKNOWN);
      expect(alert.textContent).toContain("방문 조율 목록에서");
      await sleep(300);
      expect(posts).toBe(1);
      expect(screen.getAllByText(/저장 결과를 확인하지 못했습니다/)).toHaveLength(1);
      expectNoDeveloperCopy();
      const check = screen.getByRole("link", { name: "목록에서 확인하기 (새 탭)" });
      expect(check.getAttribute("href")).toBe("/coordinations");
      expect(check.getAttribute("target")).toBe("_blank");
      const retry = screen.getByRole("button", { name: "조율 만들기" });
      expect(retry.hasAttribute("disabled")).toBe(true);
      await user.click(retry);
      expect(posts).toBe(1);
      const confirmed = await screen.findByRole("button", { name: /목록에서 저장되지 않은/ });
      expect(confirmed.hasAttribute("disabled")).toBe(true);
      await user.click(check);
      await user.click(confirmed);
      expect(retry.hasAttribute("disabled")).toBe(false);
      expect(posts).toBe(1);
      expect(navigation.push).not.toHaveBeenCalled();
    },
  );

  it("변경 요청의 자동 재시도가 켜진 클라이언트에서도 한 번만 보낸다", async () => {
    let posts = 0;
    server.use(
      http.post("/api/visit-coordinations", () => {
        posts += 1;
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER", queryClient: retryingClient() });
    await pickBasics(user);
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    await screen.findByText(UNKNOWN);
    await sleep(300);
    expect(posts).toBe(1);
  });

  it("응답을 받지 못한 뒤에도 Enter를 누른 채 두는 반복 입력은 받지 않는다", async () => {
    server.use(http.post("/api/visit-coordinations", () => HttpResponse.error()));
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickBasics(user);
    const create = screen.getByRole("button", { name: "조율 만들기" });
    await user.click(create);
    await screen.findByText(UNKNOWN);
    // 반복 keydown은 취소되어 브라우저가 클릭을 만들지 못하고, 처음 누른 입력은 그대로 받는다.
    expect(fireEvent.keyDown(create, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(create, { key: " ", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(create, { key: "Enter", repeat: false })).toBe(true);
  });

  it("진행 중인 조율 안내가 있어도 목록 확인 동작은 새 탭 링크 하나만 보인다", async () => {
    server.use(http.post("/api/visit-coordinations", () => HttpResponse.error()));
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickBasics(user);
    expect(await screen.findByRole("link", { name: "기존 조율 보기" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    await screen.findByText(UNKNOWN);
    expect(screen.queryByRole("link", { name: "기존 조율 보기" })).toBeNull();
    expect(screen.getAllByRole("link", { name: /목록에서 확인하기/ })).toHaveLength(1);
  });

  it("서버가 분명히 거절하면(409) 미확정 안내와 확인 링크를 보이지 않는다", async () => {
    server.use(
      http.post("/api/visit-coordinations", () => errorResponse(409, "SCHEDULE_CONFLICT", "겹침")),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickBasics(user);
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    expect((await screen.findByRole("alert")).textContent).toContain("방문 일정이 겹칩니다");
    expect(screen.queryByText(/저장 결과를 확인하지 못했습니다/)).toBeNull();
    expect(screen.queryByRole("link", { name: /목록에서 확인하기/ })).toBeNull();
  });

  it("목록에서 미저장을 확인한 뒤 다시 눌러 성공하면 조율 상세로 이동한다", async () => {
    server.use(http.post("/api/visit-coordinations", () => HttpResponse.error(), { once: true }));
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickBasics(user);
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    await screen.findByText(UNKNOWN);
    await user.click(screen.getByRole("link", { name: "목록에서 확인하기 (새 탭)" }));
    await user.click(await screen.findByRole("button", { name: /목록에서 저장되지 않은/ }));
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalledTimes(1));
  });

  it("제출 후 고객을 해제해도 제출한 고객으로 결과를 조회한다", async () => {
    const pending = Promise.withResolvers<void>();
    const start = Promise.withResolvers<number>();
    const queries: string[] = [];
    server.use(
      http.post("/api/visit-coordinations", async ({ request }) => {
        const body = (await request.json()) as { customerId: number };
        start.resolve(body.customerId);
        await pending.promise;
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickBasics(user);
    await user.click(screen.getByRole("button", { name: "조율 만들기" }));
    const customerId = await start.promise;
    try {
      await user.click(screen.getByRole("button", { name: /고객 검색 선택 해제/ }));
      server.use(
        http.get("/api/visit-coordinations", ({ request }) => {
          queries.push(new URL(request.url).searchParams.get("customerId") ?? "");
          return HttpResponse.error();
        }),
      );
    } finally {
      pending.resolve();
    }
    await screen.findByText(UNKNOWN);
    await waitFor(() => expect(queries).toContain(String(customerId)));
    expect(queries).not.toContain("0");
    expect(screen.getByRole("button", { name: "조율 만들기" }).hasAttribute("disabled")).toBe(true);
  });

  it("만들기 버튼을 빠르게 두 번 눌러도 요청은 한 번만 나간다", async () => {
    let posts = 0;
    server.use(
      http.post("/api/visit-coordinations", async () => {
        posts += 1;
        await delay(150);
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationCreateScreen />, { role: "OWNER" });
    await pickBasics(user);
    await user.dblClick(screen.getByRole("button", { name: "조율 만들기" }));
    await screen.findByText(UNKNOWN);
    expect(posts).toBe(1);
  });
});

describe("고객 링크 발급·재발급 응답이 유실됐을 때", () => {
  const link = {
    linkId: 9001,
    issuedAt: "2026-11-10T09:00:00+09:00",
    expiresAt: "2099-01-01T00:00:00+09:00",
    revokedAt: null,
    responseVersion: 1,
  };

  function prepare(withLink: boolean) {
    setMockVisitState({
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          status: "COORDINATABLE",
          customerLink: withLink ? { ...link, expiresAt: "2020-01-01T00:00:00+09:00" } : null,
        }),
      ],
    });
  }

  it.each(LOST_RESPONSES)(
    "발급: %s이면 링크 상태 확인 안내를 한 번만 보이고 자동으로 다시 보내지 않는다",
    async (_name, respond) => {
      prepare(false);
      let posts = 0;
      server.use(
        http.post("/api/visit-coordinations/801/customer-link", () => {
          posts += 1;
          return respond();
        }),
      );
      const user = userEvent.setup();
      renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
      await user.click(await screen.findByRole("button", { name: "고객 링크 발급" }));
      const notice = await screen.findByText(/링크 발급 결과를 확인하지 못했습니다/);
      expect(notice.textContent).toContain("주소는 다시 볼 수 없습니다");
      expect(notice.textContent).toContain("‘링크 재발급’을 한 번만");
      await sleep(300);
      expect(posts).toBe(1);
      expect(screen.getAllByText(/링크 발급 결과를 확인하지 못했습니다/)).toHaveLength(1);
      expectNoDeveloperCopy();
    },
  );

  it.each(LOST_RESPONSES)(
    "재발급: %s이면 새 링크를 놓쳤을 수 있다고 알리고 한 번만 보낸다",
    async (_name, respond) => {
      prepare(true);
      let posts = 0;
      server.use(
        http.post("/api/visit-coordinations/801/customer-link/reissue", () => {
          posts += 1;
          return respond();
        }),
      );
      const user = userEvent.setup();
      renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
      await user.click(await screen.findByRole("button", { name: "링크 재발급" }));
      const confirm = await screen.findByRole("dialog");
      await user.click(within(confirm).getByRole("button", { name: "재발급" }));
      const notice = await screen.findByText(/링크 재발급 결과를 확인하지 못했습니다/);
      expect(notice.textContent).toContain("이전 링크는 사용할 수 없고");
      expect(notice.textContent).toContain("새 링크 주소는 다시 볼 수 없습니다");
      await sleep(300);
      expect(posts).toBe(1);
      expect(screen.queryByRole("dialog")).toBeNull();
      expectNoDeveloperCopy();
    },
  );

  it("변경 요청의 자동 재시도가 켜진 클라이언트에서도 발급과 재발급은 한 번만 보낸다", async () => {
    for (const [withLink, path, button] of [
      [false, "/api/visit-coordinations/801/customer-link", "고객 링크 발급"],
      [true, "/api/visit-coordinations/801/customer-link/reissue", "링크 재발급"],
    ] as const) {
      prepare(withLink);
      let posts = 0;
      server.use(
        http.post(path, () => {
          posts += 1;
          return HttpResponse.error();
        }),
      );
      const user = userEvent.setup();
      renderOffice(<CoordinationDetailScreen coordinationId={801} />, {
        role: "OWNER",
        queryClient: retryingClient(),
      });
      await user.click(await screen.findByRole("button", { name: button }));
      if (withLink) {
        await user.click(
          within(await screen.findByRole("dialog")).getByRole("button", { name: "재발급" }),
        );
      }
      await screen.findByText(/링크 (재)?발급 결과를 확인하지 못했습니다/);
      await sleep(300);
      expect(posts).toBe(1);
      cleanup();
      server.resetHandlers();
    }
  });

  it("재발급 확인 창에서 빠르게 두 번 눌러도 요청은 한 번만 나간다", async () => {
    prepare(true);
    let posts = 0;
    server.use(
      http.post("/api/visit-coordinations/801/customer-link/reissue", async () => {
        posts += 1;
        await delay(150);
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "링크 재발급" }));
    const confirm = await screen.findByRole("dialog");
    await user.dblClick(within(confirm).getByRole("button", { name: "재발급" }));
    await screen.findByText(/링크 재발급 결과를 확인하지 못했습니다/);
    expect(posts).toBe(1);
  });

  it("서버가 분명히 거절하면(409) 링크 확인 안내를 보이지 않는다", async () => {
    prepare(false);
    server.use(
      http.post("/api/visit-coordinations/801/customer-link", () =>
        errorResponse(409, "INVALID_TRANSITION", "상태"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "고객 링크 발급" }));
    expect(await screen.findByText(/지금 상태에서는 처리할 수 없습니다/)).not.toBeNull();
    expect(screen.queryByText(/결과를 확인하지 못했습니다/)).toBeNull();
  });
});

describe("승인자 링크 발급·재발급 응답이 유실됐을 때", () => {
  const APPROVER_LINK =
    "/api/properties/:propertyId/access-approvals/:approvalId/approver-property-link";

  // 목 승인의 종료 시각이 고정 날짜라 시계를 고정해 둔다. 타이머는 건드리지 않는다.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-10T09:00:00+09:00"));
  });

  afterEach(() => vi.useRealTimers());

  async function findDelivery() {
    const title = await screen.findByRole("heading", { level: 2, name: "링크 전달" });
    const section = title.closest("section");
    if (!section) throw new Error("링크 전달 구역을 찾지 못했습니다.");
    return section;
  }

  it.each(LOST_RESPONSES)(
    "%s이면 발급 결과 안내를 한 번만 보이고 자동으로 다시 보내지 않는다",
    async (_name, respond) => {
      let posts = 0;
      server.use(
        http.post(APPROVER_LINK, () => {
          posts += 1;
          return respond();
        }),
      );
      const user = userEvent.setup();
      renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
      const delivery = await findDelivery();
      await user.click(
        await within(delivery).findByRole("button", { name: "박점유 승인자 링크 발급" }),
      );
      const notice = await within(delivery).findByText(/링크 발급 결과를 확인하지 못했습니다/);
      expect(notice.textContent).toContain("‘링크 재발급’을 한 번만");
      await sleep(300);
      expect(posts).toBe(1);
      expect(within(delivery).getAllByRole("alert")).toHaveLength(1);
      expectNoDeveloperCopy();
    },
  );
});

describe("승인자 링크 자동 재시도 방지", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-10T09:00:00+09:00"));
  });

  afterEach(() => vi.useRealTimers());

  it("변경 요청의 자동 재시도가 켜진 클라이언트에서도 한 번만 보낸다", async () => {
    let posts = 0;
    server.use(
      http.post(
        "/api/properties/:propertyId/access-approvals/:approvalId/approver-property-link",
        () => {
          posts += 1;
          return HttpResponse.error();
        },
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, {
      role: "OWNER",
      queryClient: retryingClient(),
    });
    const title = await screen.findByRole("heading", { level: 2, name: "링크 전달" });
    const delivery = title.closest("section") as HTMLElement;
    await user.click(
      await within(delivery).findByRole("button", { name: "박점유 승인자 링크 발급" }),
    );
    await within(delivery).findByText(/링크 발급 결과를 확인하지 못했습니다/);
    await sleep(300);
    expect(posts).toBe(1);
  });
});

describe("방문 연락 기록 저장 응답이 유실됐을 때", () => {
  const CONTACT_PATH = "/api/visit-coordinations/:id/contact-records";

  function prepare() {
    setMockVisitState({
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          status: "TIME_COLLECTING",
          candidateProperties: [buildMockCandidate({ candidatePropertyId: 8011, propertyId: 501 })],
        }),
      ],
    });
  }

  async function pick(user: ReturnType<typeof userEvent.setup>, group: string, option: string) {
    const fieldset = screen.getByRole("group", { name: group });
    await user.click(within(fieldset).getByRole("radio", { name: option }));
  }

  async function fillAndSave(
    user: ReturnType<typeof userEvent.setup>,
    mode: "click" | "double" | "none" = "click",
  ) {
    await user.click(await screen.findByRole("button", { name: "방문 연락 기록 추가" }));
    const dialog = screen.getByRole("dialog", { name: "방문 연락 기록 남기기" });
    await pick(user, "방문 종류", "예약 없는 방문");
    await pick(user, "연락한 상대", "고객");
    await pick(user, "연락 방법", "직접 만남");
    fireEvent.change(screen.getByLabelText("방문 예정 날짜"), {
      target: { value: addDays(todayKst(), 2) },
    });
    fireEvent.change(screen.getByLabelText("방문 예정 시각"), { target: { value: "10:30" } });
    const save = within(dialog).getByRole("button", { name: "연락 기록 저장" });
    if (mode === "double") await user.dblClick(save);
    else if (mode === "click") await user.click(save);
    return dialog;
  }

  it.each(LOST_RESPONSES)(
    "%s이면 연락 기록 목록 확인 안내를 한 번만 보이고 자동으로 다시 보내지 않는다",
    async (_name, respond) => {
      prepare();
      let posts = 0;
      server.use(
        http.post(CONTACT_PATH, () => {
          posts += 1;
          return respond();
        }),
      );
      const user = userEvent.setup();
      renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
      const dialog = await fillAndSave(user);
      const alert = await within(dialog).findByRole("alert");
      expect(alert.textContent).toMatch(UNKNOWN);
      expect(alert.textContent).toContain("연락 기록 목록에서");
      const save = within(dialog).getByRole("button", { name: "연락 기록 저장" });
      expect(save.hasAttribute("disabled")).toBe(true);
      await user.click(save);
      await sleep(300);
      expect(posts).toBe(1);
      expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
      expectNoDeveloperCopy();
      await user.click(within(dialog).getByRole("button", { name: "목록에서 확인하기" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      // 닫기만 하고 저장 완료 안내를 띄우지 않는다.
      expect(screen.queryByText(/저장했습니다|남겼습니다/)).toBeNull();
    },
  );

  it("서버가 분명히 거절하면(409) 미확정 안내와 확인 버튼을 보이지 않는다", async () => {
    prepare();
    server.use(
      http.post(CONTACT_PATH, () => errorResponse(409, "INVALID_TRANSITION", "취소된 조율")),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const dialog = await fillAndSave(user);
    expect(await within(dialog).findByRole("alert")).not.toBeNull();
    expect(within(dialog).queryByText(/저장 결과를 확인하지 못했습니다/)).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "목록에서 확인하기" })).toBeNull();
  });

  it("변경 요청의 자동 재시도가 켜진 클라이언트에서도 한 번만 보낸다", async () => {
    prepare();
    let posts = 0;
    server.use(
      http.post(CONTACT_PATH, () => {
        posts += 1;
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, {
      role: "OWNER",
      queryClient: retryingClient(),
    });
    const dialog = await fillAndSave(user);
    await within(dialog).findByText(UNKNOWN);
    await sleep(300);
    expect(posts).toBe(1);
  });

  it("저장 응답을 기다리는 동안에는 창을 닫을 수 없어 다시 열어 같은 기록을 또 보내지 못한다", async () => {
    prepare();
    let posts = 0;
    server.use(
      http.post(CONTACT_PATH, async () => {
        posts += 1;
        await delay(200);
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const dialog = await fillAndSave(user);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "방문 연락 기록 남기기" })).not.toBeNull();
    expect(within(dialog).getByRole("button", { name: "취소" }).hasAttribute("disabled")).toBe(
      true,
    );
    await within(dialog).findByText(UNKNOWN);
    expect(posts).toBe(1);
    // 응답이 끝나면 다시 닫을 수 있다.
    await user.click(within(dialog).getByRole("button", { name: "취소" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("저장을 누른 바로 그 순간 Esc나 취소를 눌러도 창이 닫히지 않아 같은 기록을 또 보내지 못한다", async () => {
    prepare();
    let posts = 0;
    server.use(
      http.post(CONTACT_PATH, async () => {
        posts += 1;
        await delay(200);
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const dialog = await fillAndSave(user, "none");
    // 다음 렌더를 기다리지 않고 같은 순간에 누른다.
    fireEvent.click(within(dialog).getByRole("button", { name: "연락 기록 저장" }));
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog", { name: "방문 연락 기록 남기기" })).not.toBeNull();
    await within(dialog).findByText(UNKNOWN);
    expect(posts).toBe(1);
  });

  it("미확정 안내가 뜬 뒤에는 기록 목록 조회가 끝나지 않아도 목록 확인 버튼으로 창을 닫을 수 있다", async () => {
    prepare();
    server.use(http.post(CONTACT_PATH, () => HttpResponse.error()));
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    await screen.findByRole("button", { name: "방문 연락 기록 추가" });
    // 저장 뒤 목록 조회가 끝나지 않는 상황을 만든다.
    server.use(http.get(CONTACT_PATH, () => delay("infinite")));
    const dialog = await fillAndSave(user);
    await within(dialog).findByText(UNKNOWN);
    const check = within(dialog).getByRole("button", { name: "목록에서 확인하기" });
    expect(check.hasAttribute("disabled")).toBe(false);
    await user.click(check);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      screen.getByRole("button", { name: "방문 연락 기록 추가" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen
        .getByRole("button", { name: "최신 연락 기록을 확인했습니다" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("저장 버튼을 빠르게 두 번 눌러도 요청은 한 번만 나간다", async () => {
    prepare();
    let posts = 0;
    server.use(
      http.post(CONTACT_PATH, async () => {
        posts += 1;
        await delay(150);
        return HttpResponse.error();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const dialog = await fillAndSave(user, "double");
    await within(dialog).findByText(UNKNOWN);
    expect(posts).toBe(1);
    expect(getMockVisitState().coordinations).toHaveLength(1);
  });
});
