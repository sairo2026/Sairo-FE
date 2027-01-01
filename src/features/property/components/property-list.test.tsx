// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import {
  buildMockProperty,
  getMockPropertyState,
  resetMockPropertyState,
  setMockPropertyState,
} from "@/mocks/handlers/property";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { forgetConfirmedSessionPrincipalInTab } from "@/shared/session/session-principal";
import { renderOffice } from "@/shared/testing/office-render";
import type { PropertyCountParams } from "../api/property.api";
import { PROPERTY_LIST_DEFAULTS, PropertyListScreen } from "./property-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/properties",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockPropertyState();
  resetMockWorkFeatures();
});

afterAll(() => stopServer());

function captureSliceCriteria() {
  const requests: (PropertyCountParams & { sort?: string })[] = [];
  server.use(
    http.post("/api/properties/slice", async ({ request }) => {
      expect(new URL(request.url).search).toBe("");
      const { criteria } = (await request.json()) as { criteria: (typeof requests)[number] };
      requests.push(criteria);
      return HttpResponse.json({ items: [], page: 0, size: 25, hasNext: false });
    }),
  );
  return requests;
}

describe("매물 목록", () => {
  it("불러오는 동안 로딩을 보여주고 매물 행을 표시한다", async () => {
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    const row = (await screen.findByRole("link", { name: "국민대 앞 아파트" })).closest("tr");
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement);
    expect(cells.getByText("월세")).not.toBeNull();
    expect(cells.getByText("2,000만원 / 90만원")).not.toBeNull();
    expect(cells.getByText("활성")).not.toBeNull();
    expect(cells.getByText("김소유")).not.toBeNull();
    expect(cells.getByText("아파트")).not.toBeNull();
    expect(cells.getByText("이중개")).not.toBeNull();
    const draftRow = screen.getByRole("link", { name: "정릉 상가" }).closest("tr");
    expect(within(draftRow as HTMLElement).getByText("임시저장")).not.toBeNull();
  });

  it("매물이 없으면 빈 목록 안내를 보여준다", async () => {
    setMockPropertyState({ properties: [] });
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    expect(await screen.findByText(/등록된 매물이 없습니다/)).not.toBeNull();
  });

  it("건수를 세는 동안에도 매물 목록을 표시하고 1만 건 상한으로 센 건수를 보여준다", async () => {
    let requests = 0;
    let resolveCount!: () => void;
    const pendingCount = new Promise<void>((resolve) => {
      resolveCount = resolve;
    });
    server.use(
      http.post("/api/properties/count", async ({ request }) => {
        expect(new URL(request.url).search).toBe("");
        expect(await request.json()).toEqual({ criteria: {}, limit: 10_000 });
        requests++;
        await pendingCount;
        return HttpResponse.json({ totalElements: 2, capped: false });
      }),
    );
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    const row = await screen.findByRole("link", { name: "국민대 앞 아파트" });
    try {
      await waitFor(() => expect(requests).toBe(1));
      expect(screen.getByRole("link", { name: "국민대 앞 아파트" })).toBe(row);
      expect(screen.queryByText(/^총 /)).toBeNull();
    } finally {
      resolveCount();
    }
    expect(await screen.findByText("총 2건")).not.toBeNull();
  });

  it("상한을 넘는 검색 결과는 1만 건 이상으로 보여주고 요청할 때만 정확히 센다", async () => {
    const limits: Array<number | undefined> = [];
    const jobRequests: unknown[] = [];
    server.use(
      http.post("/api/properties/count", async ({ request }) => {
        const { limit } = (await request.json()) as { limit?: number };
        limits.push(limit);
        return HttpResponse.json({ totalElements: limit, capped: true, cappedAt: limit });
      }),
      http.post("/api/properties/count-jobs", async ({ request }) => {
        jobRequests.push(await request.json());
        return HttpResponse.json(
          { jobId: "job-p1", status: "RUNNING", elapsedMs: 0, pollAfterMs: 500 },
          { status: 202 },
        );
      }),
      http.get("/api/properties/count-jobs/job-p1", () =>
        HttpResponse.json({
          jobId: "job-p1",
          status: "SUCCEEDED",
          totalElements: 23_456,
          countedAt: "2026-12-15T20:31:07+09:00",
          elapsedMs: 900,
        }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    expect(await screen.findByText("10,000건 이상")).toBeTruthy();
    expect(limits).toEqual([10_000]);
    expect(jobRequests).toEqual([]);
    await user.click(screen.getByRole("button", { name: "정확한 건수 보기" }));
    expect(await screen.findByText("총 23,456건", {}, { timeout: 4_000 })).toBeTruthy();
    expect(limits).toEqual([10_000]);
    expect(jobRequests).toEqual([{ criteria: {} }]);
  });

  it("정렬을 고르면 정렬 기준을 서버에 보낸다", async () => {
    const requests = captureSliceCriteria();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByText(/등록된 매물이 없습니다/);
    await user.selectOptions(screen.getByLabelText("정렬"), "name,asc");
    await waitFor(() => expect(requests.at(-1)?.sort).toBe("name,asc"));
  });

  it("하한이 상한보다 크면 조회하지 않고 안내한다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByText("정릉 상가");
    await user.selectOptions(screen.getByLabelText("거래유형"), "SALE");
    await user.type(screen.getByLabelText("매매가 하한(만원)"), "100");
    await user.type(screen.getByLabelText("매매가 상한(만원)"), "1");
    await user.click(screen.getByRole("button", { name: "조건 적용" }));
    expect(await screen.findByText(/하한이 상한보다 클 수 없습니다/)).not.toBeNull();
  });

  it("조회가 실패하면 목록 안에 오류와 다시 시도 버튼을 보여준다", async () => {
    server.use(http.post("/api/properties/slice", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    expect(await screen.findByText(/서버에서 요청을 처리하지 못했습니다/)).not.toBeNull();
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("link", { name: "국민대 앞 아파트" })).not.toBeNull();
  });

  it("권한이 없으면 권한 없음 화면을 보여준다", async () => {
    server.use(http.post("/api/properties/slice", () => mockErrors.forbidden()));
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    expect(await screen.findByText("접근 권한이 없습니다")).not.toBeNull();
  });

  it("요청이 많으면 대기 안내를 보여준다", async () => {
    server.use(http.post("/api/properties/slice", () => mockErrors.rateLimited(30)));
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    expect(await screen.findByText("요청이 너무 많습니다")).not.toBeNull();
  });

  it("거래유형을 고르면 해당 거래 제안이 있는 매물만 다시 조회한다", async () => {
    const requests = captureSliceCriteria();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByText(/등록된 매물이 없습니다/);
    await user.selectOptions(screen.getByLabelText("거래유형"), "SALE");
    await waitFor(() => expect(requests.at(-1)?.dealType).toBe("SALE"));
  });

  it("거래 상태로 거르고 중개 가능한 거래만 볼 때는 끝난 거래를 고를 수 없다", async () => {
    setMockWorkFeatures({ listFilters: true });
    const requests = captureSliceCriteria();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await user.selectOptions(await screen.findByLabelText("거래 상태"), "COMPLETED");
    await waitFor(() => expect(requests.at(-1)?.dealStatus).toBe("COMPLETED"));
    await user.click(screen.getByRole("switch", { name: "중개 가능한 거래만" }));
    await waitFor(() => expect(requests.at(-1)?.searchScope).toBe("AVAILABLE"));
    expect(requests.at(-1)?.dealStatus).toBeUndefined();
    const options = within(screen.getByLabelText("거래 상태")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["전체", "거래 가능", "협의 중"]);
  });

  it("되살린 거래 상태 조건은 기능이 확인된 서버에만 보낸다", async () => {
    setMockWorkFeatures({ listFilters: true });
    const requests = captureSliceCriteria();
    renderOffice(
      <PropertyListScreen restored={{ ...PROPERTY_LIST_DEFAULTS, dealStatus: "COMPLETED" }} />,
      { role: "OWNER" },
    );
    await waitFor(() => expect(requests.at(-1)?.dealStatus).toBe("COMPLETED"));
  });

  it("기능을 확인하는 동안 다른 조건을 바꿔도 되살린 거래 상태가 목록과 선택 칸에 함께 남는다", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get("/api/work/features", async () => {
        await held;
        return HttpResponse.json({ listFilters: true });
      }),
    );
    const requests = captureSliceCriteria();
    const user = userEvent.setup();
    renderOffice(
      <PropertyListScreen restored={{ ...PROPERTY_LIST_DEFAULTS, dealStatus: "COMPLETED" }} />,
      { role: "OWNER" },
    );
    await screen.findByText(/매물이 없습니다/);
    await user.selectOptions(screen.getByLabelText("거래유형"), "SALE");
    await waitFor(() => expect(requests.at(-1)?.dealType).toBe("SALE"));
    expect(requests.every((criteria) => criteria.dealStatus === undefined)).toBe(true);
    release();
    expect(((await screen.findByLabelText("거래 상태")) as HTMLSelectElement).value).toBe(
      "COMPLETED",
    );
    await waitFor(() =>
      expect(requests.at(-1)).toMatchObject({ dealType: "SALE", dealStatus: "COMPLETED" }),
    );
  });

  it.each([
    ["기능이 없는 이전 서버", () => mockErrors.notFound()],
    ["기능을 확인하지 못한 서버", () => mockErrors.server()],
  ])("%s에는 되살린 거래 상태 조건을 어디에도 쓰지 않는다", async (_name, answer) => {
    let asked = 0;
    server.use(
      http.get("/api/work/features", () => {
        asked += 1;
        return answer();
      }),
    );
    const requests: PropertyCountParams[] = [];
    server.use(
      http.post("/api/properties/slice", async ({ request }) => {
        const body = (await request.clone().json()) as { criteria: PropertyCountParams };
        requests.push(body.criteria);
      }),
    );
    renderOffice(
      <PropertyListScreen
        restored={{ ...PROPERTY_LIST_DEFAULTS, dealStatus: "COMPLETED", keyword: "국민대" }}
      />,
      { role: "OWNER" },
    );
    await waitFor(() => expect(asked).toBeGreaterThan(0));
    await waitFor(() => expect(requests.at(-1)?.keyword).toBe("국민대"));
    const clear = await screen.findByRole("button", { name: "거래 상태 조건 지우기" });
    expect(screen.queryByLabelText("거래 상태")).toBeNull();
    // 고른 범위보다 넓게 보이는 동안에는 조건 전체에 하는 작업을 시작할 수 없다.
    const activateAll = await screen.findByRole("button", { name: "임시저장 전체 활성 등록" });
    await screen.findByRole("link", { name: "국민대 앞 아파트" });
    expect(activateAll).toHaveProperty("disabled", true);
    await userEvent.click(clear);
    await waitFor(() => expect(activateAll).toHaveProperty("disabled", false));
    expect(screen.queryByRole("button", { name: "거래 상태 조건 지우기" })).toBeNull();
    expect(requests.every((criteria) => criteria.dealStatus === undefined)).toBe(true);
  });

  it("면적 범위만 입력하면 면적 종류를 고르라고 안내한다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "국민대 앞 아파트" });
    await user.type(screen.getByLabelText("면적 하한(㎡)"), "50");
    await user.click(screen.getByRole("button", { name: "조건 적용" }));
    expect(
      await screen.findByText("면적 범위를 쓰려면 면적 종류를 먼저 선택해 주세요."),
    ).not.toBeNull();
  });

  it("즉시 반영 조건은 적용 전 검색어나 면적 범위를 전송하지 않는다", async () => {
    const requests = captureSliceCriteria();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByText(/등록된 매물이 없습니다/);
    // 두 글자부터는 자동으로 찾으므로, 아직 적용하지 않은 검색어는 한 글자다.
    await user.type(screen.getByRole("searchbox"), "검");
    await user.type(screen.getByLabelText("면적 하한(㎡)"), "50");
    await user.selectOptions(screen.getByLabelText("거래유형"), "SALE");
    await waitFor(() => expect(requests.at(-1)?.dealType).toBe("SALE"));
    expect(requests.at(-1)?.keyword).toBeUndefined();
    expect(requests.at(-1)?.areaMin).toBeUndefined();
    expect(screen.getByRole("searchbox")).toHaveProperty("value", "검");
    expect(screen.getByLabelText("면적 하한(㎡)")).toHaveProperty("value", "50");
  });

  it("수동 중개 검색에 지역과 입주 조건을 보내고 보관 목록에는 보내지 않는다", async () => {
    const requests = captureSliceCriteria();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByText(/등록된 매물이 없습니다/);
    expect(requests.at(-1)?.searchScope).toBeUndefined();
    expect(screen.queryByLabelText("입주 조건")).toBeNull();

    await user.click(screen.getByRole("switch", { name: "중개 가능한 거래만" }));
    await user.type(screen.getByLabelText("지역"), "서울특별시   강남구");
    await user.selectOptions(screen.getByLabelText("입주 조건"), "NEGOTIABLE");
    await user.click(screen.getByRole("button", { name: "조건 적용" }));
    await waitFor(() => {
      const params = requests.at(-1);
      expect(params).toMatchObject({
        searchScope: "AVAILABLE",
        region: "서울특별시 강남구",
        moveInType: "NEGOTIABLE",
      });
      expect(params?.moveInBy).toBeUndefined();
    });

    await user.click(screen.getByRole("switch", { name: "보관된 매물만 보기" }));
    await waitFor(() => {
      const params = requests.at(-1);
      expect(params?.archived).toBe(true);
      expect(params?.searchScope).toBeUndefined();
      expect(params?.region).toBeUndefined();
      expect(params?.moveInType).toBeUndefined();
    });
  });

  it("면적 검색은 소수 둘째 자리까지 유지하고 비워 둔 상한을 0으로 보내지 않는다", async () => {
    const requests = captureSliceCriteria();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByText(/등록된 매물이 없습니다/);
    await user.selectOptions(screen.getByLabelText("면적 종류"), "EXCLUSIVE");
    const low = screen.getByLabelText("면적 하한(㎡)");
    await user.type(low, "71.257");
    await user.click(screen.getByRole("button", { name: "조건 적용" }));
    expect(await screen.findByText(/면적 범위는 0부터/)).not.toBeNull();
    expect(requests.at(-1)?.areaMin).toBeUndefined();
    await user.clear(low);
    await user.type(low, "71.25");
    await user.click(screen.getByRole("button", { name: "조건 적용" }));
    await waitFor(() => expect(requests.at(-1)?.areaMin).toBe(71.25));
    expect(requests.at(-1)?.areaMax).toBeUndefined();
  });

  it("공용면적 조건을 기존 범위와 함께 서버에 전달한다", async () => {
    const requests = captureSliceCriteria();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByText(/등록된 매물이 없습니다/);
    await user.selectOptions(screen.getByLabelText("면적 종류"), "COMMON");
    await user.type(screen.getByLabelText("면적 하한(㎡)"), "10");
    await user.type(screen.getByLabelText("면적 상한(㎡)"), "15");
    await user.click(screen.getByRole("button", { name: "조건 적용" }));
    await waitFor(() => {
      expect(requests.at(-1)).toMatchObject({ areaType: "COMMON", areaMin: 10, areaMax: 15 });
    });
  });

  it("거래유형을 고르기 전에는 가격 입력이 막히고 안내가 보인다", async () => {
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "국민대 앞 아파트" });
    expect(screen.getByLabelText("가격 하한(만원)").hasAttribute("disabled")).toBe(true);
    expect(screen.getByLabelText("가격 상한(만원)").hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("가격은 거래유형을 먼저 선택하면 입력할 수 있습니다.")).not.toBeNull();
  });

  it("월세를 고르면 월세 금액 기준이라는 라벨과 안내로 바뀌고 입력할 수 있다", async () => {
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByRole("link", { name: "국민대 앞 아파트" });
    await user.selectOptions(screen.getByLabelText("거래유형"), "MONTHLY");
    const min = screen.getByLabelText("월세 하한(만원)");
    expect(min.hasAttribute("disabled")).toBe(false);
    expect(screen.getByLabelText("월세 상한(만원)")).not.toBeNull();
    expect(screen.getByText("월세 매물은 보증금이 아닌 월세 금액으로 찾습니다.")).not.toBeNull();
    await user.type(min, "50");
    await user.selectOptions(screen.getByLabelText("거래유형"), "");
    expect((screen.getByLabelText("가격 하한(만원)") as HTMLInputElement).value).toBe("");
  });

  it("서버가 면적 종류 누락을 검증 오류로 알려도 오류 문구를 보여준다", async () => {
    server.use(
      http.post("/api/properties/slice", () =>
        errorResponse(400, "INVALID_REQUEST", "입력값을 확인해 주세요."),
      ),
    );
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    expect(await screen.findByText("매물 목록을 불러오지 못했습니다.")).not.toBeNull();
  });

  it("검색어와 보관 보기를 조회 조건으로 보낸다", async () => {
    const requests = captureSliceCriteria();
    const user = userEvent.setup();
    renderOffice(<PropertyListScreen />, { role: "OWNER" });
    await screen.findByText(/등록된 매물이 없습니다/);
    await user.type(screen.getByRole("searchbox"), "정릉");
    await user.click(screen.getByRole("button", { name: "검색" }));
    await waitFor(() => expect(requests.at(-1)?.keyword).toBe("정릉"));
    await user.click(screen.getByRole("switch", { name: "보관된 매물만 보기" }));
    await waitFor(() => expect(requests.at(-1)).toMatchObject({ keyword: "정릉", archived: true }));
    expect(await screen.findByText("보관된 매물이 없습니다.")).not.toBeNull();
  });

  describe("임시저장 매물 일괄 활성 등록", () => {
    const draft = (propertyId: number, name: string, over = {}) =>
      buildMockProperty({ propertyId, name, registrationStage: "DRAFT", ...over });
    const none = { managingMembershipId: null, managingMemberName: null };

    function capturePatches() {
      const sent: Array<{ id: number; body: unknown; version: string | null }> = [];
      server.use(
        http.patch("/api/properties/:propertyId", async ({ params, request }) => {
          sent.push({
            id: Number(params.propertyId),
            body: await request.clone().json(),
            version: request.headers.get("If-Match"),
          });
          return undefined;
        }),
      );
      return sent;
    }

    async function openDialog(user: ReturnType<typeof userEvent.setup>) {
      renderOffice(<PropertyListScreen />, { role: "OWNER" });
      const button = await screen.findByRole("button", { name: "활성 등록" });
      await screen.findByLabelText("담당자 없음 선택");
      expect(button.getAttribute("aria-disabled")).toBe("true");
      await user.click(screen.getByLabelText("전체 선택"));
      await user.click(screen.getByRole("button", { name: "활성 등록" }));
      return screen.findByRole("dialog", {
        name: /임시저장 매물 \d건을 활성 등록하시겠습니까|활성 등록할 수 있는 매물이 없습니다/,
      });
    }

    async function pickManager(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
      const field = await within(dialog).findByLabelText(/담당자 지정이 필요한 \d건의 담당자/);
      await user.selectOptions(field, "이중개");
    }

    it("담당자가 없는 매물에만 고른 담당자를 넣고 주소가 없는 매물은 보내지 않는다", async () => {
      setMockPropertyState({
        properties: [
          buildMockProperty({ propertyId: 600, name: "이미 활성" }),
          draft(601, "담당자 없음", { ...none, version: 3 }),
          draft(602, "담당자 있음", { version: 5 }),
          draft(604, "나간 담당자", { managingMembershipId: 999, managingMemberName: "나간직원" }),
          draft(603, "주소 없음", { ...none, address: null }),
        ],
      });
      const sent = capturePatches();
      const user = userEvent.setup();
      const dialog = await openDialog(user);
      expect(within(dialog).getByText(/주소가 없는 1건은 등록하지 않습니다/)).not.toBeNull();
      await pickManager(user, dialog);
      await user.click(within(dialog).getByRole("button", { name: "활성 등록" }));
      const notice = await screen.findByRole("dialog", { name: "매물 3건을 활성 등록했습니다." });
      expect(sent.map(({ id }) => id).sort()).toEqual([601, 602, 604]);
      expect(sent.find(({ id }) => id === 604)?.body).toEqual({
        registrationStage: "ACTIVE",
        managingMembershipId: 2,
      });
      expect(sent.find(({ id }) => id === 601)).toMatchObject({
        body: { registrationStage: "ACTIVE", managingMembershipId: 2 },
      });
      expect(sent.find(({ id }) => id === 601)?.version).toContain("3");
      expect(sent.find(({ id }) => id === 602)?.body).toEqual({ registrationStage: "ACTIVE" });
      const failed = within(within(notice).getByRole("list", { name: "처리하지 못한 매물" }));
      expect(failed.getByText("주소 없음")).not.toBeNull();
      expect(failed.getByText(/주소가 없습니다/)).not.toBeNull();
      await user.click(within(notice).getByRole("button", { name: "확인" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const stages = getMockPropertyState().properties.map((item) => item.registrationStage);
      expect(stages.filter((stage) => stage === "ACTIVE")).toHaveLength(4);
      expect((screen.getByLabelText("주소 없음 선택") as HTMLInputElement).checked).toBe(true);
    });

    it("한 건이 실패해도 나머지는 등록하고 실패한 매물과 이유를 알린다", async () => {
      setMockPropertyState({
        properties: [
          draft(600, "먼저 수정된 매물", { version: 1 }),
          draft(601, "담당자 없음", none),
          draft(602, "먼저 수정된 매물 2"),
        ],
      });
      const sent = capturePatches();
      const user = userEvent.setup();
      const dialog = await openDialog(user);
      await pickManager(user, dialog);
      setMockPropertyState({
        properties: getMockPropertyState().properties.map((item) =>
          item.propertyId === 601 ? item : { ...item, version: 9 },
        ),
      });
      await user.click(within(dialog).getByRole("button", { name: "활성 등록" }));
      const notice = await screen.findByRole("dialog", { name: "매물 1건을 활성 등록했습니다." });
      // 앞과 뒤가 모두 실패해도 가운데 매물은 등록된다.
      expect(sent).toHaveLength(3);
      expect(within(notice).getByText("먼저 수정된 매물")).not.toBeNull();
      expect(within(notice).getAllByText(/다른 사용자가 먼저 수정했습니다/)).toHaveLength(2);
    });

    it("저장된 뒤 응답이 끊기면 다시 읽어 확인하고, 확인하지 못하면 실패로 알리지 않는다", async () => {
      setMockPropertyState({
        properties: [draft(601, "담당자 없음", none), draft(602, "알 수 없는 매물", none)],
      });
      server.use(
        http.patch("/api/properties/:propertyId", ({ params }) => {
          if (params.propertyId === "601") {
            setMockPropertyState({
              properties: getMockPropertyState().properties.map((item) =>
                item.propertyId === 601
                  ? { ...item, registrationStage: "ACTIVE", version: 2 }
                  : item,
              ),
            });
          }
          return HttpResponse.error();
        }),
      );
      const user = userEvent.setup();
      const dialog = await openDialog(user);
      await pickManager(user, dialog);
      await user.click(within(dialog).getByRole("button", { name: "활성 등록" }));
      const notice = await screen.findByRole("dialog", { name: "매물 1건을 활성 등록했습니다." });
      const unknown = within(notice).getByRole("list", { name: "결과를 확인하지 못한 매물" });
      expect(within(unknown).getByText("알 수 없는 매물")).not.toBeNull();
      expect(within(unknown).queryByText("담당자 없음")).toBeNull();
      expect(within(notice).queryByRole("list", { name: "처리하지 못한 매물" })).toBeNull();
    });

    it("등록 뒤 목록을 다시 읽지 못해도 결과를 유지하고 같은 대상을 다시 열지 않는다", async () => {
      setMockPropertyState({ properties: [draft(601, "담당자 없음", none)] });
      const sent = capturePatches();
      const user = userEvent.setup();
      const dialog = await openDialog(user);
      await pickManager(user, dialog);
      let limited = true;
      server.use(
        http.post("/api/properties/slice", () =>
          limited ? errorResponse(429, "RATE_LIMITED", "요청이 많습니다.") : undefined,
        ),
      );
      await user.dblClick(within(dialog).getByRole("button", { name: "활성 등록" }));
      const notice = await screen.findByRole("dialog", { name: "매물 1건을 활성 등록했습니다." });
      await waitFor(() => expect(screen.queryByLabelText("전체 선택")).toBeNull());
      expect(notice.isConnected).toBe(true);
      expect(within(notice).getByRole("button", { name: "확인" })).not.toBeNull();
      limited = false;
      await user.click(within(notice).getByRole("button", { name: "확인" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(sent).toHaveLength(1);
    });

    it("주소가 있는 매물이 없으면 매물 이름을 알려 주고 등록을 막는다", async () => {
      setMockPropertyState({
        properties: [draft(601, "담당자 없음", { ...none, address: "  " })],
      });
      const sent = capturePatches();
      const user = userEvent.setup();
      const dialog = await openDialog(user);
      const list = within(dialog).getByRole("list", { name: "주소가 없는 매물" });
      expect(within(list).getByText("담당자 없음")).not.toBeNull();
      await user.click(within(dialog).getByRole("button", { name: "활성 등록" }));
      expect(sent).toHaveLength(0);
    });

    it("처리하는 사이 로그인이 바뀌면 남은 매물을 보내지 않는다", async () => {
      setMockPropertyState({
        properties: [draft(601, "담당자 없음", none), draft(602, "두 번째", none)],
      });
      const sent: number[] = [];
      server.use(
        http.patch("/api/properties/:propertyId", ({ params }) => {
          sent.push(Number(params.propertyId));
          forgetConfirmedSessionPrincipalInTab("member");
          return undefined;
        }),
      );
      const user = userEvent.setup();
      const dialog = await openDialog(user);
      await pickManager(user, dialog);
      await user.click(within(dialog).getByRole("button", { name: "활성 등록" }));
      await waitFor(() => expect(sent).toHaveLength(1));
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(sent).toHaveLength(1);
      expect(screen.queryByText(/활성 등록했습니다/)).toBeNull();
    });
  });

  describe("여러 매물 보관", () => {
    it("선택한 매물이 없으면 보관 버튼을 막고, 전체 선택하면 모두 고른다", async () => {
      const user = userEvent.setup();
      renderOffice(<PropertyListScreen />, { role: "OWNER" });
      await screen.findByRole("link", { name: "국민대 앞 아파트" });
      const archive = screen.getByRole("button", { name: "보관" });
      expect(archive.getAttribute("aria-disabled")).toBe("true");
      await user.click(screen.getByLabelText("전체 선택"));
      expect((screen.getByLabelText("국민대 앞 아파트 선택") as HTMLInputElement).checked).toBe(
        true,
      );
      expect((screen.getByLabelText("정릉 상가 선택") as HTMLInputElement).checked).toBe(true);
      expect(screen.getByRole("button", { name: "보관" }).getAttribute("aria-disabled")).toBeNull();
      await user.click(screen.getByLabelText("전체 선택"));
      expect((screen.getByLabelText("정릉 상가 선택") as HTMLInputElement).checked).toBe(false);
    });

    it("전체 선택은 그때의 조건에 묶이므로 조건을 바꾸면 비운다", async () => {
      const user = userEvent.setup();
      renderOffice(<PropertyListScreen />, { role: "OWNER" });
      await screen.findByRole("option", { name: "이중개" });
      await user.click(await screen.findByLabelText("전체 선택"));
      expect(await screen.findByLabelText("국민대 앞 아파트 선택")).toHaveProperty("checked", true);
      await user.selectOptions(screen.getByLabelText("담당자"), "이중개");
      await user.selectOptions(screen.getByLabelText("담당자"), "");
      expect(await screen.findByLabelText("국민대 앞 아파트 선택")).toHaveProperty(
        "checked",
        false,
      );
      expect(screen.getByLabelText("전체 선택")).toHaveProperty("checked", false);
      expect(screen.getByRole("button", { name: "보관" }).getAttribute("aria-disabled")).toBe(
        "true",
      );
    });

    it("선택한 매물을 보관하고 완료 안내를 보여준다", async () => {
      const user = userEvent.setup();
      renderOffice(<PropertyListScreen />, { role: "OWNER" });
      await screen.findByRole("link", { name: "국민대 앞 아파트" });
      await user.click(screen.getByLabelText("국민대 앞 아파트 선택"));
      await user.click(screen.getByRole("button", { name: "보관" }));
      const confirm = await screen.findByRole("dialog", {
        name: "선택한 매물 1건을 보관하시겠습니까?",
      });
      await user.click(within(confirm).getByRole("button", { name: "보관" }));
      const notice = await screen.findByRole("dialog", { name: "매물 보관이 완료되었습니다." });
      expect(
        getMockPropertyState().properties.find((item) => item.propertyId === 501)?.deletedAt,
      ).toBeTruthy();
      await user.click(within(notice).getByRole("button", { name: "확인" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.queryByRole("link", { name: "국민대 앞 아파트" })).toBeNull();
    });

    it("보관 뒤 목록을 다시 읽지 못해 오류 화면으로 바뀌어도 처리 결과를 보여준다", async () => {
      const user = userEvent.setup();
      renderOffice(<PropertyListScreen />, { role: "OWNER" });
      await screen.findByRole("link", { name: "국민대 앞 아파트" });
      await user.click(screen.getByLabelText("국민대 앞 아파트 선택"));
      await user.click(screen.getByRole("button", { name: "보관" }));
      const confirm = await screen.findByRole("dialog");
      server.use(
        http.post("/api/properties/slice", () =>
          errorResponse(429, "RATE_LIMITED", "많음", { retryAfterSeconds: 30 }),
        ),
      );
      await user.click(within(confirm).getByRole("button", { name: "보관" }));
      await waitFor(() => expect(screen.queryByRole("table", { hidden: true })).toBeNull());
      // 목록이 사라진 뒤에 다시 찾아 결과 창이 남아 있는지 확인한다.
      const notice = await screen.findByRole("dialog", { name: "매물 보관이 완료되었습니다." });
      await user.click(within(notice).getByRole("button", { name: "확인" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it.each([
      ["보관", "국민대 앞 아파트 선택", "DELETE"],
      ["활성 등록", "담당자 없음 선택", "PATCH"],
    ])(
      "%s 확인 창을 연 뒤 목록 조회가 거부되면 새로 시작하지 못한다",
      async (name, row, method) => {
        const state = getMockPropertyState();
        const first = state.properties.find((item) => item.propertyId === 501);
        if (!first) throw new Error("시험 매물이 없습니다");
        setMockPropertyState({
          properties: [
            first,
            { ...first, propertyId: 601, name: "담당자 없음", registrationStage: "DRAFT" },
          ],
        });
        const sent: string[] = [];
        const record = ({ request }: { request: Request }) => {
          if (request.method === method) sent.push(request.url);
        };
        server.events.on("request:start", record);
        const user = userEvent.setup();
        const { queryClient } = renderOffice(<PropertyListScreen />, { role: "OWNER" });
        await user.click(await screen.findByLabelText(row));
        await user.click(screen.getByRole("button", { name }));
        const dialog = await screen.findByRole("dialog");
        const submit = within(dialog).getByRole("button", { name });
        await waitFor(() => expect(submit.getAttribute("aria-disabled")).not.toBe("true"));
        server.use(
          http.post("/api/properties/slice", () => errorResponse(403, "FORBIDDEN", "권한 없음")),
        );
        await act(() => queryClient.invalidateQueries());
        expect(await within(dialog).findByText(/지금은 처리할 수 없습니다/)).not.toBeNull();
        expect(submit.getAttribute("aria-disabled")).toBe("true");
        await user.click(submit);
        await user.click(within(dialog).getByRole("button", { name: "취소" }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        expect(sent).toHaveLength(0);
        server.events.removeListener("request:start", record);
      },
    );

    it("보관하는 사이 계정이 바뀌면 남은 매물을 보내지 않고 창을 닫는다", async () => {
      const first = getMockPropertyState().properties.find((item) => item.propertyId === 501);
      if (!first) throw new Error("시험 매물이 없습니다");
      setMockPropertyState({ properties: [first, { ...first, propertyId: 601, name: "둘째" }] });
      const sent: string[] = [];
      server.use(
        http.delete("/api/properties/:id", ({ request }) => {
          sent.push(request.url);
          forgetConfirmedSessionPrincipalInTab("member");
          return undefined;
        }),
      );
      const user = userEvent.setup();
      renderOffice(<PropertyListScreen />, { role: "OWNER" });
      await screen.findByLabelText("둘째 선택");
      await user.click(screen.getByLabelText("전체 선택"));
      await user.click(screen.getByRole("button", { name: "보관" }));
      const dialog = await screen.findByRole("dialog", {
        name: "선택한 매물 2건을 보관하시겠습니까?",
      });
      await user.click(within(dialog).getByRole("button", { name: "보관" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(sent).toHaveLength(1);
    });

    it("보관 버튼을 연달아 눌러도 한 번만 보낸다", async () => {
      const sent: string[] = [];
      server.use(
        http.delete("/api/properties/:id", ({ request }) => {
          sent.push(request.url);
          return undefined;
        }),
      );
      const user = userEvent.setup();
      renderOffice(<PropertyListScreen />, { role: "OWNER" });
      await user.click(await screen.findByLabelText("국민대 앞 아파트 선택"));
      await user.click(screen.getByRole("button", { name: "보관" }));
      const dialog = await screen.findByRole("dialog");
      await user.dblClick(within(dialog).getByRole("button", { name: "보관" }));
      await screen.findByRole("dialog", { name: "매물 보관이 완료되었습니다." });
      expect(sent).toHaveLength(1);
    });

    it("보관할 수 없는 매물은 건마다 이유를 알려 주고 나머지는 보관한다", async () => {
      const state = getMockPropertyState();
      setMockPropertyState({
        properties: [
          ...state.properties,
          buildMockProperty({
            propertyId: 503,
            name: "방문 조율 중인 매물",
            activeCoordinations: [
              { coordinationId: 1, status: "APPLYING", customerName: "김손님" },
            ],
          }),
          buildMockProperty({
            propertyId: 504,
            name: "계약 중인 매물",
            contracts: [
              {
                contractId: 2,
                dealType: "MONTHLY",
                contractStatus: "SIGNED",
                signedDate: "2026-11-01",
                leaseStartDate: "2026-12-01",
                leaseEndDate: "2027-11-30",
              },
            ],
          }),
        ],
      });
      const user = userEvent.setup();
      renderOffice(<PropertyListScreen />, { role: "OWNER" });
      await screen.findByRole("link", { name: "국민대 앞 아파트" });
      await user.click(screen.getByLabelText("전체 선택"));
      await user.click(screen.getByRole("button", { name: "보관" }));
      await user.click(
        within(await screen.findByRole("dialog")).getByRole("button", { name: "보관" }),
      );
      const notice = await screen.findByRole("dialog", {
        name: "매물 처리 결과를 확인해 주세요.",
      });
      const failed = within(within(notice).getByRole("list", { name: "처리하지 못한 매물" }));
      expect(failed.getByText("방문 조율 중인 매물")).not.toBeNull();
      expect(failed.getByText(/진행 중인 방문 조율이나 다른 사무소의 예정된 방문/)).not.toBeNull();
      expect(failed.getByText("계약 중인 매물")).not.toBeNull();
      expect(failed.getByText(/진행 중인 계약이 있어 보관할 수 없습니다/)).not.toBeNull();
      expect(within(notice).getByText(/2건은 처리하지 못했습니다/)).not.toBeNull();
      await user.click(within(notice).getByRole("button", { name: "확인" }));
      expect(await screen.findByRole("link", { name: "방문 조율 중인 매물" })).not.toBeNull();
      expect((screen.getByLabelText("방문 조율 중인 매물 선택") as HTMLInputElement).checked).toBe(
        true,
      );
    });

    it("일괄 보관에서 다른 사무소의 후속 404를 삭제 성공으로 표시하지 않는다", async () => {
      setMockPropertyState({
        properties: [
          buildMockProperty({ propertyId: 501, name: "활성 매물", registrationStage: "ACTIVE" }),
          buildMockProperty({
            propertyId: 502,
            name: "참조가 남은 임시저장 매물",
            registrationStage: "DRAFT",
            contracts: [
              {
                contractId: 8,
                dealType: "MONTHLY",
                contractStatus: "TERMINATED",
                signedDate: "2026-09-15",
                leaseStartDate: null,
                leaseEndDate: null,
              },
            ],
          }),
        ],
      });
      server.use(http.get("/api/properties/502", () => mockErrors.notFound()));
      const user = userEvent.setup();
      renderOffice(<PropertyListScreen />, { role: "OWNER" });
      await screen.findByRole("link", { name: "참조가 남은 임시저장 매물" });

      await user.click(screen.getByLabelText("전체 선택"));
      await user.click(screen.getByRole("button", { name: "보관" }));
      const confirm = screen.getByRole("dialog", { name: "선택한 매물 2건을 보관하시겠습니까?" });
      await user.click(within(confirm).getByRole("button", { name: "보관" }));

      const notice = await screen.findByRole("dialog", { name: "매물 처리 결과를 확인해 주세요." });
      expect(within(notice).getByText(/보관된 매물만 보기/)).not.toBeNull();
      expect(screen.queryByText("매물 보관·삭제가 완료되었습니다.")).toBeNull();
      const archived = getMockPropertyState().properties;
      expect(archived).toHaveLength(2);
      expect(archived.every((property) => Boolean(property.deletedAt))).toBe(true);
    });

    it("결제가 지연된 읽기 전용 상태에서는 선택과 보관을 막는다", async () => {
      renderOffice(<PropertyListScreen />, { role: "OWNER", isReadOnly: true });
      await screen.findByRole("link", { name: "국민대 앞 아파트" });
      expect((screen.getByLabelText("전체 선택") as HTMLInputElement).disabled).toBe(true);
      expect((screen.getByLabelText("국민대 앞 아파트 선택") as HTMLInputElement).disabled).toBe(
        true,
      );
    });

    it.each([false, true])(
      "필터 칸은 같은 줄의 드롭다운과 같은 42px 높이를 쓴다(읽기 전용 %s)",
      async (isReadOnly) => {
        renderOffice(<PropertyListScreen />, { role: "OWNER", isReadOnly });
        await screen.findByRole("link", { name: "국민대 앞 아파트" });
        expect(screen.getByLabelText("면적 종류").className).toContain("h-[42px]");
        for (const name of ["면적 하한(㎡)", "면적 상한(㎡)"]) {
          expect(screen.getByLabelText(name).parentElement?.className).toContain("h-[42px]");
        }
        const priceInputs = screen.getAllByLabelText(/(가격|보증금|월세).* (하한|상한)\(만원\)/);
        expect(priceInputs.length).toBe(2);
        for (const input of priceInputs) {
          expect(input.parentElement?.className).toContain("h-[42px]");
        }
      },
    );

    it("보관된 매물 보기에서는 선택 열을 보여주지 않는다", async () => {
      const user = userEvent.setup();
      renderOffice(<PropertyListScreen />, { role: "OWNER" });
      await screen.findByRole("link", { name: "국민대 앞 아파트" });
      await user.click(screen.getByRole("switch", { name: "보관된 매물만 보기" }));
      await screen.findByText("보관된 매물이 없습니다.");
      expect(screen.queryByLabelText("전체 선택")).toBeNull();
    });
  });
});
