// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, delay } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import {
  buildMockCandidate,
  buildMockCoordination,
  resetMockVisitState,
  setMockVisitState,
} from "@/mocks/handlers/visit";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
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
  window.location.hash = "";
  resetMockVisitState();
  resetMockCustomerState();
  resetMockPropertyState();
});

afterAll(() => stopServer());

const LINK = {
  linkId: 9001,
  issuedAt: "2026-11-10T09:00:00+09:00",
  expiresAt: "2099-11-17T09:00:00+09:00",
  revokedAt: null,
  responseVersion: 1,
};
const SLOT = { startsAt: "2026-11-12T10:00:00+09:00", endsAt: "2026-11-12T14:00:00+09:00" };

function scheduleItem(
  result: "SCHEDULED" | "COMPLETED" | "NO_SHOW" | "CANCELLED",
  state: "VALID" | "RESCHEDULE_REQUIRED" = "VALID",
) {
  return {
    itemId: 11,
    candidatePropertyId: 1,
    sortOrder: 1,
    state,
    result,
    scheduledStartAt: "2020-11-12T10:00:00+09:00",
    scheduledEndAt: "2020-11-12T10:30:00+09:00",
    resultRecordedAt: result === "SCHEDULED" ? null : "2020-11-12T11:00:00+09:00",
    correctionCount: 0,
    travelFeasibleToNext: null,
  };
}

type StatusCase = {
  status: string;
  chip: string;
  title: string;
  /** aria-current 단계의 번호(1부터). null이면 현재 단계 없음 */
  current: number | null;
  stepper: boolean;
  open: string[];
  collapsed: string[];
  extra: Record<string, unknown>;
};

const CASES: StatusCase[] = [
  {
    status: "TIME_COLLECTING",
    chip: "시간 수집 중",
    title: "고객 링크를 발급해 전달해 주세요",
    current: 3,
    stepper: true,
    open: ["고객 가능 시간"],
    collapsed: ["후보 매물", "일정 구성", "방문 신청"],
    extra: { customerLink: LINK },
  },
  {
    status: "COORDINATABLE",
    chip: "조율 가능",
    title: "일정 구성을 저장해 주세요",
    current: 4,
    stepper: true,
    open: ["일정 구성"],
    collapsed: ["후보 매물", "고객 가능 시간", "방문 신청"],
    extra: { customerTimeSlots: [SLOT], customerRespondedAt: "2026-11-10T10:00:00+09:00" },
  },
  {
    status: "FINAL_CONFIRMATION_REQUIRED",
    chip: "신청 준비",
    title: "방문 신청을 내 주세요",
    current: 5,
    stepper: true,
    open: ["일정 구성", "방문 신청"],
    collapsed: ["후보 매물", "고객 가능 시간"],
    extra: { customerTimeSlots: [SLOT] },
  },
  {
    status: "APPLYING",
    chip: "신청 진행",
    title: "승인자의 선택을 기다려 주세요",
    current: 5,
    stepper: true,
    open: ["방문 신청"],
    collapsed: ["후보 매물", "고객 가능 시간", "일정 구성"],
    extra: { customerTimeSlots: [SLOT] },
  },
  {
    status: "RESCHEDULE_REQUIRED",
    chip: "재조율 필요",
    title: "바뀐 방문을 다시 구성해 주세요",
    current: 4,
    stepper: true,
    open: ["일정 구성"],
    collapsed: ["후보 매물", "고객 가능 시간", "방문 신청"],
    extra: {
      customerTimeSlots: [SLOT],
      scheduleItems: [scheduleItem("SCHEDULED", "RESCHEDULE_REQUIRED")],
    },
  },
  {
    status: "VISIT_COMPLETED",
    chip: "방문 완료",
    title: "방문이 끝났습니다",
    current: null,
    stepper: true,
    open: [],
    collapsed: ["후보 매물", "고객 가능 시간", "일정 구성", "방문 신청"],
    extra: { customerTimeSlots: [SLOT], scheduleItems: [scheduleItem("COMPLETED")] },
  },
  {
    status: "VISIT_INCOMPLETE",
    chip: "미방문 종료",
    title: "방문 없이 끝난 조율입니다",
    current: null,
    stepper: true,
    open: [],
    collapsed: ["후보 매물", "고객 가능 시간", "일정 구성", "방문 신청"],
    extra: { customerTimeSlots: [SLOT], scheduleItems: [scheduleItem("NO_SHOW")] },
  },
  {
    status: "CANCELLED",
    chip: "취소",
    title: "취소된 조율입니다",
    current: null,
    stepper: false,
    open: [],
    collapsed: ["후보 매물", "고객 가능 시간", "일정 구성", "방문 신청"],
    extra: {},
  },
];

function prepare(testCase: StatusCase) {
  setMockVisitState({
    coordinations: [
      buildMockCoordination({
        coordinationId: 801,
        status: testCase.status,
        candidateProperties: [
          buildMockCandidate({
            candidatePropertyId: 1,
            propertyId: 501,
            propertyName: "정릉 상가",
          }),
        ],
        ...testCase.extra,
      } as Parameters<typeof buildMockCoordination>[0]),
    ],
  });
}

async function renderCase(testCase: StatusCase, role: "OWNER" | "AGENT" | "DEPUTY" = "OWNER") {
  prepare(testCase);
  if (role === "DEPUTY") setMockVisitState({ callerRole: "DEPUTY", deputyAssignedIds: [801] });
  renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role });
  return role === "DEPUTY"
    ? await screen.findByText("방문 조율 상세")
    : await screen.findByRole("heading", { level: 1, name: "김수요 고객 방문 조율" });
}

function stageRow(title: string) {
  const summary = screen
    .getAllByText(title)
    .map((node) => node.closest("summary"))
    .find((node): node is HTMLElement => node !== null);
  return summary?.closest("details") ?? null;
}

describe("확정 외 상태의 방문 조율 상세", () => {
  for (const testCase of CASES) {
    describe(testCase.status, () => {
      it("확정 화면과 같은 헤더, 상태 칩, 진행 단계, 지금 할 일 카드를 쓴다", async () => {
        await renderCase(testCase);
        expect(screen.getAllByText(testCase.chip).length).toBeGreaterThan(0);
        expect(screen.getByText(/담당 이중개 · 방문 가능/)).not.toBeNull();
        expect(screen.getByRole("link", { name: "목록" })).not.toBeNull();
        const todo = screen.getByRole("heading", { name: "지금 할 일" });
        expect(screen.getAllByRole("heading", { name: "지금 할 일" })).toHaveLength(1);
        const card = todo.closest("section");
        expect(card?.className).toContain("border-primary");
        expect(within(card as HTMLElement).getByText(testCase.title)).not.toBeNull();
        const stepper = screen.queryByRole("list", { name: "조율 진행 단계" });
        expect(stepper !== null).toBe(testCase.stepper);
        if (stepper) {
          const items = within(stepper).getAllByRole("listitem");
          expect(items).toHaveLength(5);
          const index = items.findIndex((item) => item.getAttribute("aria-current") === "step");
          expect(index === -1 ? null : index + 1).toBe(testCase.current);
          const done = items.filter((item) => item.textContent?.includes("완료")).length;
          expect(done).toBe(testCase.current === null ? 5 : testCase.current - 1);
        }
      });

      it("조율 요약 옆 칸을 보이고 고객 이름은 고객 상세로 이어진다", async () => {
        await renderCase(testCase);
        expect(screen.getByRole("heading", { name: "조율 요약" })).not.toBeNull();
        const link = screen.getByRole("link", { name: "김수요" });
        expect(link.getAttribute("href")).toBe("/customers/301");
      });

      it("지금 할 일 행의 #앵커는 모두 화면에 있는 구역을 가리킨다", async () => {
        await renderCase(testCase);
        const card = screen.getByRole("heading", { name: "지금 할 일" }).closest("section");
        const anchors = within(card as HTMLElement)
          .queryAllByRole("link")
          .map((link) => link.getAttribute("href") ?? "");
        for (const href of anchors) {
          expect(href.startsWith("#"), href).toBe(true);
          expect(document.getElementById(href.slice(1)), `${href} 대상`).not.toBeNull();
        }
      });

      it("펼친 단계는 카드로, 나머지 단계는 접힌 행으로 요약만 보인다", async () => {
        await renderCase(testCase);
        for (const title of testCase.collapsed) {
          const row = stageRow(title);
          expect(row, `${title} 행`).not.toBeNull();
          expect(row?.open).toBe(false);
        }
        for (const title of testCase.open) {
          expect(
            screen.getAllByText(title).filter((node) => node.closest("summary") !== null),
            `${title}은 접힌 행이 아니어야 합니다`,
          ).toHaveLength(0);
          expect(screen.getByRole("heading", { name: title })).not.toBeNull();
        }
      });
    });
  }
});

function taskCard() {
  return screen.getByRole("heading", { name: "지금 할 일" }).closest("section") as HTMLElement;
}

describe("지금 할 일 행 이동", () => {
  it("접힌 단계로 가는 행을 누르면 그 행이 펼쳐진다", async () => {
    await renderCase(CASES[0] as StatusCase);
    const row = stageRow("일정 구성");
    expect(row?.open).toBe(false);
    fireEvent.click(within(taskCard()).getByRole("link", { name: /일정 구성/ }));
    expect(stageRow("일정 구성")?.open).toBe(true);
    expect(stageRow("후보 매물")?.open).toBe(false);
  });

  it("같은 행을 직접 닫은 뒤 다시 눌러도 해시가 그대로여도 다시 펼친다", async () => {
    await renderCase(CASES[0] as StatusCase);
    const link = within(taskCard()).getByRole("link", { name: /일정 구성/ });
    expect(link.getAttribute("href")).toBe("#stage-schedule");
    fireEvent.click(link);
    const row = stageRow("일정 구성") as HTMLDetailsElement;
    expect(row.open).toBe(true);
    row.open = false;
    fireEvent.click(link);
    expect(row.open).toBe(true);
  });

  it("주소의 #stage-* 해시가 바뀌면 접힌 행을 펼친다", async () => {
    await renderCase(CASES[1] as StatusCase);
    expect(stageRow("후보 매물")?.open).toBe(false);
    window.location.hash = "#stage-candidates";
    await waitFor(() => expect(stageRow("후보 매물")?.open).toBe(true));
  });

  it("처음부터 해시가 붙어 있으면 그 접힌 행을 펼친 채로 보인다", async () => {
    window.location.hash = "#stage-customer-time";
    await renderCase(CASES[1] as StatusCase);
    await waitFor(() => expect(stageRow("고객 가능 시간")?.open).toBe(true));
  });

  it("행 링크는 키보드로도 닿는 일반 링크이고 요약은 그대로 열고 닫는다", async () => {
    await renderCase(CASES[0] as StatusCase);
    const link = within(taskCard()).getByRole("link", { name: /일정 구성/ });
    expect(link.tabIndex).toBeGreaterThanOrEqual(0);
    const summary = stageRow("후보 매물")?.querySelector("summary") as HTMLElement;
    expect(summary).not.toBeNull();
    fireEvent.click(summary);
    expect(stageRow("후보 매물")?.open).toBe(true);
  });

  it("방문 결과 카드가 없으면 결과 행은 링크가 아니고, 있으면 그 카드로 이어진다", async () => {
    const noCard = {
      ...(CASES[4] as StatusCase),
      extra: {
        customerTimeSlots: [SLOT],
        scheduleItems: [
          {
            ...scheduleItem("SCHEDULED", "RESCHEDULE_REQUIRED"),
            scheduledStartAt: null,
            scheduledEndAt: null,
          },
        ],
      },
    };
    await renderCase(noCard);
    expect(within(taskCard()).queryByRole("link", { name: /영향받은 방문 확인/ })).toBeNull();
    expect(within(taskCard()).getByText("영향받은 방문 확인")).not.toBeNull();
    cleanup();
    await renderCase(CASES[4] as StatusCase);
    const link = within(taskCard()).getByRole("link", { name: /영향받은 방문 확인/ });
    expect(link.getAttribute("href")).toBe("#stage-results");
    expect(document.getElementById("stage-results")).not.toBeNull();
  });
});

describe("신청 목록을 읽는 동안의 지금 할 일 칩", () => {
  it("불러오는 중에는 확인 중으로 보이고 대기 없음·선택 대기를 사실처럼 보이지 않는다", async () => {
    server.use(http.get("/api/visit-coordinations/:id/visit-requests", () => delay("infinite")));
    await renderCase(CASES[3] as StatusCase);
    const card = taskCard();
    expect(within(card).getAllByText("확인 중")).toHaveLength(2);
    expect(within(card).queryByText("대기 없음")).toBeNull();
    expect(within(card).queryByText("선택 대기")).toBeNull();
  });

  it("신청 준비에서도 불러오는 중에는 신청 전·신청 뒤 칩을 쓰지 않는다", async () => {
    server.use(http.get("/api/visit-coordinations/:id/visit-requests", () => delay("infinite")));
    await renderCase(CASES[2] as StatusCase);
    const card = taskCard();
    expect(within(card).getAllByText("확인 중")).toHaveLength(2);
    expect(within(card).queryByText("신청 전")).toBeNull();
    expect(within(card).queryByText("신청 뒤")).toBeNull();
  });

  it("불러오지 못하면 확인 필요로 보이고 건수 칩을 만들지 않는다", async () => {
    server.use(http.get("/api/visit-coordinations/:id/visit-requests", () => mockErrors.server()));
    await renderCase(CASES[3] as StatusCase);
    await waitFor(() => expect(within(taskCard()).getAllByText("확인 필요")).toHaveLength(2));
    expect(within(taskCard()).queryByText("대기 없음")).toBeNull();
    expect(within(taskCard()).queryByText("선택 대기")).toBeNull();
  });

  it("불러온 뒤에는 건수로 정한 칩을 보인다", async () => {
    await renderCase(CASES[3] as StatusCase);
    await waitFor(() => expect(within(taskCard()).getByText("대기 없음")).not.toBeNull());
    expect(within(taskCard()).getByText("선택 대기")).not.toBeNull();
    expect(within(taskCard()).queryByText("확인 중")).toBeNull();
  });
});

describe("조율 요약과 보조원 고지 기록 접근성", () => {
  it("조율 요약의 고객 이름은 링크 색으로 보인다", async () => {
    await renderCase(CASES[1] as StatusCase);
    const link = screen.getByRole("link", { name: "김수요" });
    expect(link.className).toContain("text-primary");
  });

  it("보조원 고지 기록 버튼은 aria-controls로 기록 패널을 가리킨다", async () => {
    await renderCase(CASES[5] as StatusCase);
    const toggle = screen.getByRole("button", { name: "보조원 고지 기록" });
    const panelId = toggle.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    expect(document.getElementById(panelId as string)).not.toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(
      screen.getByRole("button", { name: "보조원 고지 기록 닫기" }).getAttribute("aria-controls"),
    ).toBe(panelId);
    expect(
      screen.getByRole("button", { name: "보조원 고지 기록 닫기" }).getAttribute("aria-expanded"),
    ).toBe("true");
  });
});

describe("확정 외 상태에서도 기존 기능이 남아 있다", () => {
  it("시간 수집 중에는 고객 링크 발급과 후보 관리, 담당자 변경, 취소·철회 접수가 있다", async () => {
    await renderCase(CASES[0] as StatusCase);
    expect(screen.getByRole("button", { name: "링크 재발급" })).not.toBeNull();
    const candidates = stageRow("후보 매물");
    expect(candidates).not.toBeNull();
    expect(
      within(candidates as HTMLElement).getByRole("button", { name: "후보 추가" }),
    ).not.toBeNull();
    expect(screen.getByRole("heading", { name: "담당자 변경" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "조율 전체 취소" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "출입승인 철회 접수" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "재조율 필요로 전환" })).toBeNull();
  });

  it("조율 가능에서는 일정 구성 카드에서 충돌 확인과 일정 저장을 한다", async () => {
    await renderCase(CASES[1] as StatusCase);
    expect(screen.getByRole("button", { name: "충돌 확인" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "일정 저장" })).not.toBeNull();
  });

  it("신청 준비에서는 일정 저장과 방문 신청 영역이 함께 펼쳐진다", async () => {
    await renderCase(CASES[2] as StatusCase);
    expect(screen.getByRole("button", { name: "일정 저장" })).not.toBeNull();
    expect(screen.getByRole("heading", { name: "방문 신청" })).not.toBeNull();
  });

  it("재조율 필요에서는 확정 방문 카드와 일정 다시 저장이 보이고 전환 버튼은 없다", async () => {
    await renderCase(CASES[4] as StatusCase);
    expect(screen.getByRole("heading", { name: /확정된 방문/ })).not.toBeNull();
    expect(screen.getAllByText("재조율 필요").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "일정 저장" })).not.toBeNull();
    expect(screen.getByText(/재조율이 필요한 상태입니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "재조율 필요로 전환" })).toBeNull();
    expect(screen.getByRole("button", { name: "조율 전체 취소" })).not.toBeNull();
  });

  it("변경과 재승인 카드는 재조율 필요에는 있고 끝난 조율에는 없다", async () => {
    await renderCase(CASES[4] as StatusCase);
    expect(screen.getByRole("heading", { name: "확정 방문 변경과 재승인" })).not.toBeNull();
    cleanup();
    await renderCase(CASES[5] as StatusCase);
    expect(screen.queryByRole("heading", { name: "확정 방문 변경과 재승인" })).toBeNull();
  });

  it("취소된 조율에는 새 기간으로 복제 버튼이 있고 취소·철회 접수는 없다", async () => {
    await renderCase(CASES[7] as StatusCase);
    expect(screen.getByRole("button", { name: "새 기간으로 복제" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "조율 전체 취소" })).toBeNull();
    expect(screen.queryByRole("button", { name: "출입승인 철회 접수" })).toBeNull();
  });

  it("방문이 끝난 조율에는 결과 정정 버튼이 남고 조율 관리 카드는 없다", async () => {
    await renderCase(CASES[5] as StatusCase);
    expect(screen.getByRole("button", { name: "결과 정정" })).not.toBeNull();
    expect(screen.queryByRole("heading", { name: "조율 관리" })).toBeNull();
  });

  it("중개보조원은 기존 화면 그대로 보고 지금 할 일·조율 요약·조율 관리를 보지 못한다", async () => {
    await renderCase(CASES[1] as StatusCase, "DEPUTY");
    expect(screen.queryByRole("heading", { name: "지금 할 일" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "조율 요약" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "조율 관리" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "담당자 변경" })).toBeNull();
    expect(screen.getByRole("heading", { name: "후보 매물" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "일정 저장" })).not.toBeNull();
  });
});
