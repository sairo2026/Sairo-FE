// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import {
  buildMockCandidate,
  buildMockCoordination,
  resetMockVisitState,
  setMockVisitState,
} from "@/mocks/handlers/visit";
import { startMockServer } from "@/mocks/server";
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
