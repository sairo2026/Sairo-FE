import { describe, expect, it } from "vitest";
import { buildMockCandidate, buildMockCoordination } from "@/mocks/handlers/visit";
import {
  DETAIL_STAGES,
  coordinationTasks,
  openDetailStages,
  taskTargetId,
  type RequestCounts,
} from "./coordination-tasks";

const NOW = Date.parse("2026-11-10T09:00:00+09:00");
const LINK = {
  linkId: 1,
  issuedAt: "2026-11-10T09:00:00+09:00",
  expiresAt: "2026-11-17T09:00:00+09:00",
  revokedAt: null,
  responseVersion: 1,
};

function coordination(
  status: string,
  extra: Parameters<typeof buildMockCoordination>[0] | object = {},
) {
  return buildMockCoordination({
    coordinationId: 1,
    status,
    candidateProperties: [buildMockCandidate({ candidatePropertyId: 1, propertyId: 1 })],
    ...extra,
  });
}

function item(result: "SCHEDULED" | "COMPLETED" | "NO_SHOW" | "CANCELLED", state = "VALID") {
  return {
    itemId: Math.floor(Math.random() * 1000),
    candidatePropertyId: 1,
    sortOrder: 1,
    result,
    state,
    scheduledStartAt: "2026-11-12T10:00:00+09:00",
    scheduledEndAt: "2026-11-12T10:30:00+09:00",
    resultRecordedAt: null,
    correctionCount: 0,
    travelFeasibleToNext: null,
    actualVisitedAt: null,
  } as never;
}

describe("상태별 지금 할 일", () => {
  it("확정 상태는 전달 기록에 따라 따로 그리므로 만들지 않는다", () => {
    expect(coordinationTasks(coordination("CONFIRMED"), "loading", NOW)).toBeNull();
    expect(coordinationTasks(coordination("UNKNOWN"), "loading", NOW)).toBeNull();
  });

  it("시간 수집 중에는 고객 링크 상태를 칩으로 보인다", () => {
    const none = coordinationTasks(coordination("TIME_COLLECTING"), "loading", NOW);
    expect(none?.title).toBe("고객 링크를 발급해 전달해 주세요");
    expect(none?.description).toContain("고객 링크를 발급해");
    expect(none?.rows.map((row) => row.chip.label)).toEqual([
      "발급 전",
      "제출 대기",
      "제출 뒤 가능",
    ]);
    const live = coordinationTasks(
      coordination("TIME_COLLECTING", { customerLink: LINK }),
      "loading",
      NOW,
    );
    expect(live?.rows[0]?.chip).toEqual({ label: "사용 가능", group: "success" });
    const expired = coordinationTasks(
      coordination("TIME_COLLECTING", {
        customerLink: { ...LINK, expiresAt: "2026-11-09T09:00:00+09:00" },
      }),
      "loading",
      NOW,
    );
    expect(expired?.rows[0]?.chip).toEqual({ label: "만료됨", group: "warning" });
  });

  it("조율 가능에는 제출된 구간 수와 저장 전 일정 구성이 나온다", () => {
    const tasks = coordinationTasks(
      coordination("COORDINATABLE", {
        customerTimeSlots: [
          { startsAt: "2026-11-12T10:00:00+09:00", endsAt: "2026-11-12T14:00:00+09:00" },
          { startsAt: "2026-11-13T10:00:00+09:00", endsAt: "2026-11-13T14:00:00+09:00" },
        ],
      }),
      "loading",
      NOW,
    );
    expect(tasks?.title).toBe("일정 구성을 저장해 주세요");
    expect(tasks?.rows.map((row) => row.chip.label)).toEqual([
      "2구간 제출됨",
      "저장 전",
      "저장 뒤 가능",
    ]);
    expect(tasks?.rows[1]?.target).toBe("schedule");
  });

  it("신청·확정 대기는 신청 건수와 확정 건수를 칩으로 보이고 일부 확정이면 남은 매물 문구를 쓴다", () => {
    const counts: RequestCounts = { pending: 2, confirmed: 1 };
    const fresh = coordinationTasks(
      coordination("FINAL_CONFIRMATION_REQUIRED"),
      { pending: 0, confirmed: 0 },
      NOW,
    );
    expect(fresh?.title).toBe("방문 신청을 내 주세요");
    expect(fresh?.rows[1]?.chip).toEqual({ label: "신청 전", group: "warning" });
    const partial = coordinationTasks(
      coordination("FINAL_CONFIRMATION_REQUIRED", { scheduleItems: [item("SCHEDULED")] }),
      counts,
      NOW,
    );
    expect(partial?.title).toBe("남은 매물의 방문 신청을 내 주세요");
    expect(partial?.rows[1]?.chip).toEqual({ label: "대기 2건", group: "progress" });
    expect(partial?.rows[2]?.chip).toEqual({ label: "1건 확정", group: "success" });
  });

  it("신청 진행에는 대기 건수와 승인자 선택 여부가 나온다", () => {
    const waiting = coordinationTasks(coordination("APPLYING"), { pending: 3, confirmed: 0 }, NOW);
    expect(waiting?.rows.map((row) => row.chip.label)).toEqual(["대기 3건", "선택 대기"]);
    const none = coordinationTasks(coordination("APPLYING"), { pending: 0, confirmed: 1 }, NOW);
    expect(none?.rows.map((row) => row.chip.label)).toEqual(["대기 없음", "1건 확정"]);
  });

  it("신청 목록을 읽는 중이거나 실패하면 건수에 따른 칩 대신 중립 표시를 쓴다", () => {
    for (const status of ["FINAL_CONFIRMATION_REQUIRED", "APPLYING"]) {
      const loading = coordinationTasks(coordination(status), "loading", NOW);
      const failed = coordinationTasks(coordination(status), "error", NOW);
      const countRows = (loading?.rows ?? []).filter((row) => row.key !== "schedule");
      expect(countRows).toHaveLength(2);
      for (const row of countRows) expect(row.chip).toEqual({ label: "확인 중", group: "neutral" });
      for (const row of (failed?.rows ?? []).filter((entry) => entry.key !== "schedule"))
        expect(row.chip).toEqual({ label: "확인 필요", group: "warning" });
      const labels = [...(loading?.rows ?? []), ...(failed?.rows ?? [])].map(
        (row) => row.chip.label,
      );
      for (const fact of ["대기 없음", "선택 대기", "신청 전", "신청 뒤"])
        expect(labels).not.toContain(fact);
    }
  });

  it("신청 건수와 상관없는 상태의 칩은 읽는 중에도 그대로다", () => {
    const loading = coordinationTasks(coordination("COORDINATABLE"), "loading", NOW);
    expect(loading?.rows.map((row) => row.chip.label)).toEqual([
      "0구간 제출됨",
      "저장 전",
      "저장 뒤 가능",
    ]);
  });

  it("행이 가리키는 구역 id를 정한다", () => {
    expect(taskTargetId("requests")).toBe("stage-requests");
    expect(taskTargetId("results")).toBe("stage-results");
    expect(taskTargetId("lifecycle")).toBe("lifecycle");
  });

  it("재조율 필요에는 영향받은 방문 수를 센다", () => {
    const tasks = coordinationTasks(
      coordination("RESCHEDULE_REQUIRED", {
        scheduleItems: [
          item("SCHEDULED", "RESCHEDULE_REQUIRED"),
          item("SCHEDULED", "VALID"),
          item("COMPLETED", "RESCHEDULE_REQUIRED"),
        ],
      }),
      "loading",
      NOW,
    );
    expect(tasks?.title).toBe("바뀐 방문을 다시 구성해 주세요");
    expect(tasks?.rows[0]?.chip).toEqual({ label: "재조율 필요 1건", group: "warning" });
    expect(tasks?.rows[1]?.target).toBe("schedule");
  });

  it("끝난 조율은 결과 건수 또는 복제 안내만 보인다", () => {
    const completed = coordinationTasks(
      coordination("VISIT_COMPLETED", { scheduleItems: [item("COMPLETED"), item("COMPLETED")] }),
      "loading",
      NOW,
    );
    expect(completed?.rows[0]?.chip).toEqual({ label: "방문 완료 2건", group: "success" });
    const incomplete = coordinationTasks(
      coordination("VISIT_INCOMPLETE", { scheduleItems: [item("NO_SHOW"), item("CANCELLED")] }),
      "loading",
      NOW,
    );
    expect(incomplete?.rows[0]?.chip).toEqual({ label: "불참 1건 · 취소 1건", group: "neutral" });
    const cancelled = coordinationTasks(coordination("CANCELLED"), "loading", NOW);
    expect(cancelled?.title).toBe("취소된 조율입니다");
    expect(cancelled?.rows[0]).toMatchObject({ label: "새 기간으로 복제", target: "lifecycle" });
  });
});

describe("펼쳐 두는 단계", () => {
  it("상태에 따라서만 정해지고 나머지는 접힌 행이 된다", () => {
    expect(openDetailStages("TIME_COLLECTING")).toEqual(["customer-time"]);
    expect(openDetailStages("COORDINATABLE")).toEqual(["schedule"]);
    expect(openDetailStages("RESCHEDULE_REQUIRED")).toEqual(["schedule"]);
    expect(openDetailStages("FINAL_CONFIRMATION_REQUIRED")).toEqual(["schedule", "requests"]);
    expect(openDetailStages("APPLYING")).toEqual(["requests"]);
    for (const status of ["CONFIRMED", "VISIT_COMPLETED", "VISIT_INCOMPLETE", "CANCELLED"]) {
      expect(openDetailStages(status)).toEqual([]);
    }
  });

  it("펼친 단계는 모두 네 단계 안에 있다", () => {
    for (const status of [
      "TIME_COLLECTING",
      "COORDINATABLE",
      "FINAL_CONFIRMATION_REQUIRED",
      "APPLYING",
    ]) {
      for (const key of openDetailStages(status)) expect(DETAIL_STAGES).toContain(key);
    }
  });
});
