// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { VisitCoordinationDetailResponseSchema } from "@/lib/api/contracts/visit.schema";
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
import { LISTING_CLOSED_NOTICE } from "./listing-closed";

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

const SLOT = { startsAt: "2026-11-12T10:00:00+09:00", endsAt: "2026-11-12T14:00:00+09:00" };

function candidates(closed: boolean | undefined) {
  return [
    buildMockCandidate({
      candidatePropertyId: 1,
      propertyId: 501,
      propertyName: "계약된 아파트",
      applicableSlots: [SLOT],
      approvalId: 7001,
      ...(closed === undefined ? {} : { listingClosed: closed }),
    }),
    buildMockCandidate({
      candidatePropertyId: 2,
      propertyId: 502,
      propertyName: "열린 상가",
      applicableSlots: [SLOT],
      approvalId: 7002,
    }),
  ];
}

function prepare(
  closed: boolean | undefined,
  overrides: Partial<Parameters<typeof buildMockCoordination>[0]> = {},
) {
  setMockVisitState({
    coordinations: [
      buildMockCoordination({
        coordinationId: 801,
        status: "FINAL_CONFIRMATION_REQUIRED",
        customerRespondedAt: "2026-11-10T10:00:00+09:00",
        customerTimeSlots: [SLOT],
        candidateProperties: candidates(closed),
        ...overrides,
      }),
    ],
  });
}

/** 영역 안에서 매물 이름이 든 목록 항목을 찾는다. */
function itemIn(scope: HTMLElement, name: string) {
  const item = within(scope)
    .getAllByText(name)
    .map((node) => node.closest("li"))
    .find((node): node is HTMLLIElement => node !== null);
  if (!item) throw new Error(`${name} 항목을 찾지 못했습니다.`);
  return within(item);
}

async function openDetail() {
  renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
  await screen.findByRole("heading", { level: 1, name: "김수요 고객 방문 조율" });
}

describe("계약으로 닫힌 매물 표시", () => {
  it("응답 스키마는 listingClosed가 없어도 받아들이고 true·false도 읽는다", () => {
    const base = buildMockCoordination({
      coordinationId: 801,
      candidateProperties: candidates(undefined),
    });
    expect(VisitCoordinationDetailResponseSchema.safeParse(base).success).toBe(true);
    const closed = buildMockCoordination({
      coordinationId: 801,
      candidateProperties: candidates(true),
    });
    const parsed = VisitCoordinationDetailResponseSchema.safeParse(closed);
    expect(parsed.success && parsed.data.candidateProperties[0]?.listingClosed).toBe(true);
    const wrong = {
      ...closed,
      candidateProperties: [{ ...closed.candidateProperties[0], listingClosed: "yes" }],
    };
    expect(VisitCoordinationDetailResponseSchema.safeParse(wrong).success).toBe(false);
  });

  it("후보 매물과 접힌 요약에 계약 완료 칩과 안내를 보여 준다", async () => {
    prepare(true);
    await openDetail();

    const closedRow = within(
      screen.getByRole("button", { name: "계약된 아파트 제거" }).closest("li") as HTMLElement,
    );
    expect(closedRow.getByText("계약 완료")).not.toBeNull();
    expect(closedRow.getByText(LISTING_CLOSED_NOTICE)).not.toBeNull();

    const openRow = within(
      screen.getByRole("button", { name: "열린 상가 제거" }).closest("li") as HTMLElement,
    );
    expect(openRow.queryByText("계약 완료")).toBeNull();
    expect(openRow.queryByText(LISTING_CLOSED_NOTICE)).toBeNull();

    expect(screen.getByText(/2개 · 계약된 아파트 · 계약 완료 1개/)).not.toBeNull();
  });

  it("값이 false이거나 없으면 칩과 안내를 그리지 않는다", async () => {
    for (const closed of [false, undefined]) {
      prepare(closed);
      await openDetail();
      expect(screen.queryByText("계약 완료")).toBeNull();
      expect(screen.queryByText(LISTING_CLOSED_NOTICE)).toBeNull();
      expect(screen.queryByText(/계약 완료 \d+개/)).toBeNull();
      cleanup();
    }
  });

  it("일정 구성의 닫힌 후보 행에도 칩과 안내를 보이고 저장은 막지 않는다", async () => {
    prepare(true, { status: "COORDINATABLE" });
    await openDetail();
    const schedule = screen.getByRole("region", { name: "일정 구성" });
    const closedRow = itemIn(schedule, "계약된 아파트");
    expect(closedRow.getByText("계약 완료")).not.toBeNull();
    expect(closedRow.getByText(LISTING_CLOSED_NOTICE)).not.toBeNull();
    expect(itemIn(schedule, "열린 상가").queryByText("계약 완료")).toBeNull();
    // 일정 저장은 후보 전체를 한 번에 저장하므로 막지 않고, 서버 거절은 기존 오류 문구로 보인다.
    const save = within(schedule).getByRole("button", { name: "일정 저장" });
    expect(save.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("신청 단계에서는 닫힌 후보의 방문 신청 버튼을 막고 열린 후보는 그대로 둔다", async () => {
    prepare(true);
    await openDetail();
    const requests = screen.getByRole("region", { name: "방문 신청" });

    const closed = itemIn(requests, "계약된 아파트");
    expect(closed.getByText("계약 완료")).not.toBeNull();
    expect(closed.getByText(LISTING_CLOSED_NOTICE)).not.toBeNull();
    expect(closed.queryByRole("button", { name: "방문 신청" })).toBeNull();

    const open = itemIn(requests, "열린 상가");
    expect(open.queryByText("계약 완료")).toBeNull();
    const apply = open.getByRole("button", { name: "방문 신청" });
    expect(apply.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("시간 수집 중에는 닫힌 후보도 기존처럼 제거할 수 있다", async () => {
    prepare(true, { status: "TIME_COLLECTING" });
    await openDetail();
    const remove = screen.getByRole("button", { name: "계약된 아파트 제거" });
    expect(remove.getAttribute("aria-disabled")).not.toBe("true");
  });

  it("확정된 일정에 닫힌 매물이 있으면 조율 요약에도 칩과 안내를 보여 준다", async () => {
    prepare(true, {
      status: "CONFIRMED",
      confirmedScheduleVersion: 1,
      scheduleItems: [
        {
          itemId: 11,
          candidatePropertyId: 1,
          state: "VALID",
          result: "SCHEDULED",
          scheduledStartAt: "2099-11-12T10:00:00+09:00",
          scheduledEndAt: "2099-11-12T10:30:00+09:00",
          resultRecordedAt: null,
          correctionCount: 0,
          travelFeasibleToNext: null,
        },
      ],
    });
    await openDetail();
    const summary = screen.getByRole("region", { name: "조율 요약" });
    expect(within(summary).getByText("계약 완료")).not.toBeNull();
    expect(within(summary).getByText(LISTING_CLOSED_NOTICE)).not.toBeNull();
  });
});
