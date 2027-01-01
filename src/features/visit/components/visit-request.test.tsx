// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
import {
  buildMockOfficeRequest,
  getMockVisitRequestState,
  resetMockVisitRequestState,
  setMockVisitRequestState,
} from "@/mocks/handlers/visit-request";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { CoordinationDetailScreen } from "./coordination-detail-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/coordinations/801",
}));

function required<T>(item: T | undefined): T {
  if (item === undefined) throw new Error("대상을 찾지 못했습니다.");
  return item;
}

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockVisitState();
  resetMockVisitRequestState();
  resetMockCustomerState();
  resetMockPropertyState();
});

afterAll(() => stopServer());

const SLOT = { startsAt: "2026-11-12T10:00:00+09:00", endsAt: "2026-11-12T14:00:00+09:00" };

function prepare(overrides: Partial<Parameters<typeof buildMockCandidate>[0]> = {}) {
  setMockVisitState({
    coordinations: [
      buildMockCoordination({
        coordinationId: 801,
        status: "FINAL_CONFIRMATION_REQUIRED",
        candidateProperties: [
          buildMockCandidate({
            candidatePropertyId: 8011,
            propertyId: 501,
            applicableSlots: [SLOT],
            ...overrides,
          }),
        ],
      }),
    ],
  });
}

async function openForm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "방문 신청" }));
}

async function pickSlot(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: /2026-11-12 10:00/ }));
}

describe("방문 신청", () => {
  it("신청 가능 구간을 고르면 희망 시각이 채워지고 제출하면 신청 대기로 보인다", async () => {
    prepare();
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    expect(
      await screen.findByText(
        /겹치는 승인 대기 신청은 함께 존재할 수 있으며 확정 예약이나 점유가 아닙니다/,
      ),
    ).not.toBeNull();
    await openForm(user);
    expect(screen.getByText("고객의 이름과 연락처는 넣지 말아 주세요.")).not.toBeNull();
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    expect(await screen.findByText(/방문 신청을 제출했습니다/)).not.toBeNull();
    const created = getMockVisitRequestState().requests[0];
    expect(created?.requestKind).toBe("NEW");
    expect(created?.requestedStartAt).toBe("2026-11-12T10:00:00+09:00");
    expect(getMockVisitState().coordinations[0]?.status).toBe("APPLYING");
    expect(await screen.findAllByText("신청 대기")).not.toBeNull();
    expect(screen.getByRole("button", { name: "신청 진행 중" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  it("신청 저장이 실패해도 선택한 구간을 잃지 않고 자동 재제출하지 않는다", async () => {
    prepare();
    const submit = vi.fn(() => mockErrors.server());
    server.use(http.post("/api/visit-coordinations/801/visit-requests", submit));
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    await screen.findAllByText(/서버에서 요청을 처리하지 못했습니다/);
    expect(getMockVisitRequestState().requests).toHaveLength(0);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "방문 신청 제출" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
  });

  it("제출 성공 후 목록을 불러오지 못해도 제출 결과를 보여준다", async () => {
    prepare();
    server.use(
      http.get("/api/visit-coordinations/801/visit-requests", () => {
        const { requests } = getMockVisitRequestState();
        return requests.length === 0 ? HttpResponse.json({ items: [] }) : mockErrors.server();
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));

    await screen.findByText(/신청 목록을 불러오지 못했습니다/);
    expect(screen.getByText(/방문 신청을 제출했습니다/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "신청 진행 중" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  it("구간을 고르면 구간 전체가 아니라 일정 구성의 방문 소요시간만큼만 채운다", async () => {
    prepare({ visitDurationMinutes: 30 });
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    expect(await screen.findByText(/방문 신청을 제출했습니다/)).not.toBeNull();
    const created = getMockVisitRequestState().requests[0];
    expect(created?.requestedStartAt).toBe("2026-11-12T10:00:00+09:00");
    expect(created?.requestedEndAt).toBe("2026-11-12T10:30:00+09:00");
    expect(created?.expectedDurationMinutes).toBe(30);
  });

  it("새로고침 뒤에도 서버가 저장한 시작 시각이 구간 안에 있으면 그 시각으로 채운다", async () => {
    prepare({ visitDurationMinutes: 30, suggestedStartAt: "2026-11-12T11:00:00+09:00" });
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    expect(await screen.findByText(/방문 신청을 제출했습니다/)).not.toBeNull();
    const created = getMockVisitRequestState().requests[0];
    expect(created?.requestedStartAt).toBe("2026-11-12T11:00:00+09:00");
    expect(created?.requestedEndAt).toBe("2026-11-12T11:30:00+09:00");
  });

  it("서버가 저장한 시작 시각이 구간 밖이면 구간 시작 시각으로 채운다", async () => {
    prepare({ visitDurationMinutes: 30, suggestedStartAt: "2026-11-12T15:00:00+09:00" });
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    expect(await screen.findByText(/방문 신청을 제출했습니다/)).not.toBeNull();
    expect(getMockVisitRequestState().requests[0]?.requestedStartAt).toBe(
      "2026-11-12T10:00:00+09:00",
    );
  });

  it("구간을 고르지 않으면 제출하지 않고 안내한다", async () => {
    prepare();
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    expect(await screen.findByText("신청할 구간을 선택해 주세요.")).not.toBeNull();
    expect(getMockVisitRequestState().requests).toHaveLength(0);
  });

  it("연락처가 들어간 요청사항은 제출하지 않고 막는다", async () => {
    prepare();
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    const note = screen.getByLabelText(/요청사항/);
    await user.type(note, "010-1234-5678로 연락");
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    expect(await screen.findByText("고객의 연락처는 요청사항에 넣을 수 없습니다.")).not.toBeNull();
    expect(getMockVisitRequestState().requests).toHaveLength(0);
  });

  it("승인자 조건 위반은 위반 규칙을 보여준다", async () => {
    prepare();
    setMockVisitRequestState({ violatedRules: ["MIN_GAP", "MAX_VISITS_PER_DAY"] });
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    expect(await screen.findByText("다른 방문과의 최소 간격을 지키지 못합니다.")).not.toBeNull();
    expect(screen.getByText("하루 최대 방문 횟수를 넘습니다.")).not.toBeNull();
  });

  it("구성원 동시 신청 한도는 현재 건수를 안내한다", async () => {
    prepare();
    setMockVisitRequestState({ quotaScope: "MEMBERSHIP" });
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    expect(await screen.findByText(/신청 한도에 도달했습니다 \(현재 40건\)/)).not.toBeNull();
  });

  it("출입승인별 한도는 매물의 신청 대기 한도 문구만 보여준다", async () => {
    prepare();
    setMockVisitRequestState({ quotaScope: "APPROVAL" });
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    expect(await screen.findByText(/이 매물의 신청 대기 한도에 도달했습니다/)).not.toBeNull();
    expect(screen.queryByText(/현재 \d+건/)).toBeNull();
  });

  it("제출 속도 제한이면 다시 시도할 시간을 안내한다", async () => {
    prepare();
    setMockVisitRequestState({ rateLimited: true });
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    expect(await screen.findByText(/30초/)).not.toBeNull();
  });

  it("서버가 허용 비활성으로 거절하면 허용한 사무소 문의를 안내한다", async () => {
    prepare();
    server.use(
      http.post("/api/visit-coordinations/801/visit-requests", () =>
        errorResponse(403, "APPLY_GRANT_INACTIVE", "허용 없음"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    expect(
      await screen.findByText(/신청 허용이 회수되었거나 만료되어 신청할 수 없습니다/),
    ).not.toBeNull();
  });

  it("같은 후보에 대기 신청이 있으면 중복 안내를 보여준다", async () => {
    prepare();
    server.use(
      http.post("/api/visit-coordinations/801/visit-requests", () =>
        errorResponse(409, "VISIT_REQUEST_DUPLICATE_ACTIVE", "중복"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    expect(await screen.findByText(/신청 대기 중인 신청이 이미 있습니다/)).not.toBeNull();
  });

  it("허용이 회수된 후보는 신청 버튼 대신 안내를 보여준다", async () => {
    prepare({
      crossOffice: true,
      ownerOfficeName: "행복공인중개사",
      grantId: 11,
      grantState: "REVOKED",
    });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    expect(
      await screen.findByText(
        /허용이 회수되었거나 만료되어 신청할 수 없습니다. 허용한 사무소에 문의해 주세요/,
      ),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "방문 신청" })).toBeNull();
  });

  it("신청 가능 구간이 0개이면 이유를 한 줄로 알려준다", async () => {
    prepare({ applicableSlots: [] });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    expect(
      await screen.findByText(/신청 가능 구간 0개: 고객이 가능한 시간을 아직 제출하지 않았습니다/),
    ).not.toBeNull();
  });

  it("이미 확정된 후보 매물에는 새 신청 대신 변경 신청을 안내한다", async () => {
    setMockVisitState({
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          status: "APPLYING",
          candidateProperties: [buildMockCandidate({ candidatePropertyId: 8011, propertyId: 501 })],
          scheduleItems: [
            {
              itemId: 9001,
              candidatePropertyId: 8011,
              scheduledStartAt: "2026-11-12T10:00:00+09:00",
              scheduledEndAt: "2026-11-12T10:30:00+09:00",
              result: "SCHEDULED",
              resultRecordedAt: null,
              correctionCount: 0,
              state: "VALID",
              travelFeasibleToNext: null,
            },
          ],
        }),
      ],
    });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    expect(await screen.findByText(/이미 확정된 방문입니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "방문 신청" })).toBeNull();
  });

  it("중개보조원은 방문 신청을 낼 수 없다", async () => {
    prepare();
    setMockVisitState({ callerRole: "DEPUTY", deputyAssignedIds: [801] });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "DEPUTY" });
    expect(
      await screen.findByText("방문 신청은 대표 또는 권한이 있는 직원만 낼 수 있습니다."),
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: "방문 신청" })).toBeNull();
  });

  it("신청을 받을 수 없는 조율 상태에서는 새 신청 안내만 보인다", async () => {
    setMockVisitState({
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          status: "COORDINATABLE",
          candidateProperties: [
            buildMockCandidate({
              candidatePropertyId: 8011,
              propertyId: 501,
              applicableSlots: [SLOT],
            }),
          ],
        }),
      ],
    });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    expect(
      await screen.findByText("지금 조율 상태에서는 새 신청을 낼 수 없습니다."),
    ).not.toBeNull();
  });

  it("구독이 제한된 상태에서는 신청 버튼이 막힌다", async () => {
    prepare();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, {
      role: "AGENT",
      isReadOnly: true,
    });
    const button = await screen.findByRole("button", { name: "방문 신청" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });

  it("신청 대기 신청을 철회하면 조율 상태가 신청 전으로 돌아온다", async () => {
    prepare();
    setMockVisitState({
      coordinations: getMockVisitState().coordinations.map((item) => ({
        ...item,
        status: "APPLYING",
      })),
    });
    setMockVisitRequestState({ requests: [buildMockOfficeRequest({ requestId: 9501 })] });
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "신청 9501 철회" }));
    await waitFor(() => expect(getMockVisitRequestState().requests[0]?.status).toBe("WITHDRAWN"));
    expect(getMockVisitState().coordinations[0]?.status).toBe("FINAL_CONFIRMATION_REQUIRED");
    expect(await screen.findByText("신청 철회")).not.toBeNull();
  });

  it("같은 화면에서 제출 후 철회하면 승인자 선택을 기다리라는 안내를 숨긴다", async () => {
    prepare();
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    await screen.findByText(/방문 신청을 제출했습니다/);
    const { requestId } = required(getMockVisitRequestState().requests[0]);

    await user.click(await screen.findByRole("button", { name: `신청 ${requestId} 철회` }));

    expect(await screen.findByText("신청 철회")).not.toBeNull();
    expect(screen.queryByText(/승인자가 신청을 비교해 선택할 때까지 기다려 주세요/)).toBeNull();
    expect(await screen.findByRole("button", { name: "방문 신청" })).not.toBeNull();
  });

  it("철회에 성공하고 목록 재조회가 실패해도 철회된 상태를 유지한다", async () => {
    prepare();
    server.use(
      http.get("/api/visit-coordinations/801/visit-requests", () => {
        const { requests } = getMockVisitRequestState();
        return requests[0]?.status === "WITHDRAWN"
          ? mockErrors.server()
          : HttpResponse.json({ items: requests });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await openForm(user);
    await pickSlot(user);
    await user.click(screen.getByRole("button", { name: "방문 신청 제출" }));
    await screen.findByText(/방문 신청을 제출했습니다/);
    const { requestId } = required(getMockVisitRequestState().requests[0]);

    await user.click(screen.getByRole("button", { name: `신청 ${requestId} 철회` }));

    await screen.findByText(/신청 목록을 불러오지 못했습니다/);
    expect(screen.getByText("신청 철회")).not.toBeNull();
    expect(screen.queryByText(/승인자가 신청을 비교해 선택할 때까지 기다려 주세요/)).toBeNull();
    expect(screen.queryByRole("button", { name: `신청 ${requestId} 철회` })).toBeNull();
  });

  it("철회가 버전 충돌이면 안내하고 목록을 다시 받는다", async () => {
    prepare();
    setMockVisitRequestState({ requests: [buildMockOfficeRequest({ requestId: 9501 })] });
    server.use(http.post("/api/visit-requests/9501/withdraw", () => mockErrors.versionConflict(3)));
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "신청 9501 철회" }));
    expect(await screen.findByText(/다른 사용자가 먼저 수정했습니다/)).not.toBeNull();
  });

  it("이미 처리된 신청의 철회는 상태 오류를 안내한다", async () => {
    prepare();
    setMockVisitRequestState({ requests: [buildMockOfficeRequest({ requestId: 9501 })] });
    server.use(
      http.post("/api/visit-requests/9501/withdraw", () =>
        errorResponse(409, "VISIT_REQUEST_INVALID_STATE", "처리됨"),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "신청 9501 철회" }));
    expect(
      await screen.findByText(/이미 처리되었거나 희망 시작 시각이 지난 신청입니다/),
    ).not.toBeNull();
  });

  it("신청 목록 조회가 실패하면 안내를 보여준다", async () => {
    prepare();
    server.use(http.get("/api/visit-coordinations/801/visit-requests", () => mockErrors.server()));
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    expect(await screen.findByText(/신청 목록을 불러오지 못했습니다/)).not.toBeNull();
  });
});

describe("확정 방문 변경과 재승인", () => {
  function confirmed(alternatives: boolean, travelCheck = "PASSED") {
    setMockVisitState({
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          status: "RESCHEDULE_REQUIRED",
          candidateProperties: [
            buildMockCandidate({
              candidatePropertyId: 8013,
              propertyId: 503,
              propertyName: "첫 번째 매물",
            }),
            buildMockCandidate({
              candidatePropertyId: 8011,
              propertyId: 501,
              propertyName: "가운데 매물",
              applicableSlots: [SLOT],
            }),
            buildMockCandidate({
              candidatePropertyId: 8012,
              propertyId: 502,
              propertyName: "마지막 매물",
            }),
          ],
          scheduleItems: [
            {
              itemId: 5003,
              candidatePropertyId: 8013,
              result: "SCHEDULED",
              state: "VALID",
              scheduledStartAt: "2026-11-13T09:00:00+09:00",
              scheduledEndAt: "2026-11-13T09:30:00+09:00",
              resultRecordedAt: null,
              correctionCount: 0,
              travelFeasibleToNext: true,
            },
            {
              itemId: 5001,
              candidatePropertyId: 8011,
              result: "SCHEDULED",
              state: "RESCHEDULE_REQUIRED",
              scheduledStartAt: "2026-11-13T10:00:00+09:00",
              scheduledEndAt: "2026-11-13T10:30:00+09:00",
              resultRecordedAt: null,
              correctionCount: 0,
              travelFeasibleToNext: false,
            },
            {
              itemId: 5002,
              candidatePropertyId: 8012,
              result: "SCHEDULED",
              state: "VALID",
              scheduledStartAt: "2026-11-13T11:00:00+09:00",
              scheduledEndAt: "2026-11-13T11:30:00+09:00",
              resultRecordedAt: null,
              correctionCount: 0,
              travelFeasibleToNext: true,
            },
          ],
          alternatives: alternatives
            ? [
                {
                  scheduleItemId: 5001,
                  candidatePropertyId: 8011,
                  startAt: "2026-11-12T10:00:00+09:00",
                  endAt: "2026-11-12T10:30:00+09:00",
                  checks: {
                    customer: "PASSED",
                    broker: "PASSED",
                    approverCondition: "PASSED",
                    confirmedVisits: "PASSED",
                    travel: travelCheck,
                  },
                },
              ]
            : [],
        }),
      ],
    });
  }

  function startAhead(...itemIds: number[]) {
    const coordination = required(getMockVisitState().coordinations[0]);
    setMockVisitState({
      coordinations: [
        {
          ...coordination,
          scheduleItems: coordination.scheduleItems?.map((item) => {
            const order = itemIds.indexOf(item.itemId);
            if (order < 0) return item;
            const start = Date.now() + 86_400_000 + order * 3_600_000;
            return {
              ...item,
              scheduledStartAt: new Date(start).toISOString(),
              scheduledEndAt: new Date(start + 1_800_000).toISOString(),
            };
          }),
        },
      ],
    });
  }

  it("영향받는 방문과 고정되는 방문을 구분해 보여준다", async () => {
    confirmed(true);
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    expect(await screen.findByText("변경 필요")).not.toBeNull();
    expect(screen.getAllByText("영향 없이 고정")).toHaveLength(2);
    expect(screen.getByText("다음 방문까지 이동이 어렵습니다.")).not.toBeNull();
    expect(screen.getByText(/재승인을 받기 전에는 기존 확정이 유지/)).not.toBeNull();
  });

  it("변경안의 점검 결과는 영문 값 대신 통과로 보여준다", async () => {
    confirmed(true);
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    expect(await screen.findByText(/고객 통과 · 중개사 통과/)).not.toBeNull();
    expect(screen.queryByText(/PASSED/)).toBeNull();
  });

  it("다른 날짜의 검증된 변경안을 확인하고 선택할 때의 방문 순서를 읽는다", async () => {
    confirmed(true);
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    const section = await screen.findByRole("region", { name: "확정 방문 변경과 재승인" });
    expect(within(section).queryByRole("heading", { name: "다른 날짜" })).not.toBeNull();
    expect(within(section).queryByRole("heading", { name: "같은 날짜의 다른 시간" })).toBeNull();
    const review = within(section).getByText("방문 순서 검토");
    await user.click(review);
    expect(review.closest("details")?.open).toBe(true);
    expect(
      await within(section).findByText(/선택 시 · 가운데 매물 → 첫 번째 매물 → 마지막 매물/),
    ).not.toBeNull();
    expect(getMockVisitRequestState().requests).toHaveLength(0);
  });

  it("이동 검증이 통과하지 않은 시간은 순서 제안과 재승인 요청에서 제외한다", async () => {
    confirmed(true, "FAILED");
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    const section = await screen.findByRole("region", { name: "확정 방문 변경과 재승인" });
    expect(
      within(section)
        .getByRole("button", { name: /이 변경안으로 재승인 요청/ })
        .hasAttribute("disabled"),
    ).toBe(true);
    await user.click(within(section).getByText("방문 순서 검토"));
    expect(within(section).queryByText(/선택 시 ·/)).toBeNull();
  });

  it("다음 방문의 변경 구간을 조회하고 없으면 변경 신청을 열지 않는다", async () => {
    confirmed(false);
    const requestedItem = vi.fn();
    server.use(
      http.get("/api/visit-coordinations/801", ({ request }) => {
        const itemId = new URL(request.url).searchParams.get("changeScheduleItemId");
        if (itemId) requestedItem(itemId);
        return HttpResponse.json(required(getMockVisitState().coordinations[0]));
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    const section = await screen.findByRole("region", { name: "확정 방문 변경과 재승인" });
    await user.click(within(section).getByRole("button", { name: "마지막 매물 변경 구간 확인" }));
    const lastVisit = required(
      within(section).getByText("마지막 매물", { exact: true }).closest("li") ?? undefined,
    );
    expect(
      await within(lastVisit).findByText("지금 신청할 수 있는 구간이 없습니다."),
    ).not.toBeNull();
    expect(requestedItem).toHaveBeenCalledWith("5002");
    expect(within(lastVisit).queryByRole("button", { name: "변경 신청 제출" })).toBeNull();
    expect(within(section).queryByRole("button", { name: /이 방문 제외/ })).toBeNull();
    expect(getMockVisitRequestState().requests).toHaveLength(0);
  });

  it("명시적으로 저장할 때만 가운데 방문을 취소하고 양옆 확정 방문은 유지한다", async () => {
    confirmed(false);
    startAhead(5001);
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    const section = await screen.findByRole("region", { name: "확정 방문 변경과 재승인" });
    const exclude = within(section).getByRole("button", { name: "가운데 매물 이 방문 제외" });
    const results = () =>
      getMockVisitState().coordinations[0]?.scheduleItems?.map((item) => item.result);
    await user.click(exclude);
    const dialog = () => within(screen.getByRole("dialog", { name: "가운데 매물 방문 제외" }));
    expect(dialog().getAllByRole("option", { name: /^취소$/ })).toHaveLength(1);
    await user.click(dialog().getByRole("button", { name: "이 방문 취소 저장" }));
    expect(await dialog().findByText("취소 사유를 선택해 주세요.")).not.toBeNull();
    await user.click(dialog().getByRole("button", { name: /^취소$/ }));
    expect(results()).toEqual(["SCHEDULED", "SCHEDULED", "SCHEDULED"]);
    await user.click(exclude);
    await user.selectOptions(dialog().getByLabelText("취소 사유"), "CUSTOMER_REASON");
    await user.click(dialog().getByRole("button", { name: "이 방문 취소 저장" }));
    await waitFor(() => expect(results()).toEqual(["SCHEDULED", "CANCELLED", "SCHEDULED"]));
  });

  it("변경이 필요한 방문이 여러 건이면 버튼 이름에 매물명을 넣어 구분한다", async () => {
    confirmed(true);
    const coordination = required(getMockVisitState().coordinations[0]);
    const alternative = required(coordination.alternatives[0]);
    setMockVisitState({
      coordinations: [
        {
          ...coordination,
          scheduleItems: coordination.scheduleItems?.map((item) =>
            item.itemId === 5002 ? { ...item, state: "RESCHEDULE_REQUIRED" } : item,
          ),
          alternatives: [
            alternative,
            {
              ...alternative,
              scheduleItemId: 5002,
              candidatePropertyId: 8012,
              startAt: "2026-11-12T11:00:00+09:00",
              endAt: "2026-11-12T11:30:00+09:00",
            },
          ],
        },
      ],
    });
    startAhead(5001, 5002);
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    const section = await screen.findByRole("region", { name: "확정 방문 변경과 재승인" });
    for (const name of ["가운데 매물", "마지막 매물"]) {
      expect(within(section).getByRole("button", { name: `${name} 이 방문 제외` })).not.toBeNull();
      expect(
        within(section).getByRole("button", { name: `${name} 이 변경안으로 재승인 요청` }),
      ).not.toBeNull();
    }
    expect(within(section).getAllByRole("button", { name: /이 방문 제외/ })).toHaveLength(2);
  });

  it("방문 제외 저장이 버전 충돌로 실패하면 최신 일정을 다시 불러와 변경 안내를 보여준다", async () => {
    confirmed(false);
    startAhead(5001);
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    const section = await screen.findByRole("region", { name: "확정 방문 변경과 재승인" });
    const selectedVersion = required(getMockVisitState().coordinations[0]).version;
    await user.click(within(section).getByRole("button", { name: "가운데 매물 이 방문 제외" }));
    const dialog = () => within(screen.getByRole("dialog", { name: "가운데 매물 방문 제외" }));
    const changedNotice = /방문 일정이 바뀌었거나 예정 시각이 지났습니다/;
    expect(dialog().queryByText(changedNotice)).toBeNull();
    const coordination = required(getMockVisitState().coordinations[0]);
    setMockVisitState({ coordinations: [{ ...coordination, version: selectedVersion + 1 }] });
    const sentVersions: Array<string | null> = [];
    server.use(
      http.patch("/api/visit-schedule-items/5001/result", ({ request }) => {
        sentVersions.push(request.headers.get("If-Match"));
        return mockErrors.versionConflict(selectedVersion + 1);
      }),
    );
    await user.selectOptions(dialog().getByLabelText("취소 사유"), "CUSTOMER_REASON");
    await user.click(dialog().getByRole("button", { name: "이 방문 취소 저장" }));
    expect(await dialog().findByText(changedNotice)).not.toBeNull();
    expect(sentVersions).toEqual([String(selectedVersion)]);
    expect(
      dialog().getByRole("button", { name: "이 방문 취소 저장" }).hasAttribute("disabled"),
    ).toBe(true);
    const results = getMockVisitState().coordinations[0]?.scheduleItems?.map((item) => item.result);
    expect(results).toEqual(["SCHEDULED", "SCHEDULED", "SCHEDULED"]);
  });

  it("다음 방문의 변경 구간을 다시 확인하지 못하면 제출을 막고 다시 확인할 수 있게 한다", async () => {
    confirmed(true);
    const coordination = required(getMockVisitState().coordinations[0]);
    const alternative = required(coordination.alternatives[0]);
    setMockVisitState({
      coordinations: [
        {
          ...coordination,
          candidateProperties: coordination.candidateProperties.map((candidate) =>
            candidate.candidatePropertyId === 8012
              ? { ...candidate, applicableSlots: [SLOT] }
              : candidate,
          ),
          alternatives: [
            alternative,
            {
              ...alternative,
              startAt: "2026-11-13T14:00:00+09:00",
              endAt: "2026-11-13T14:30:00+09:00",
            },
          ],
        },
      ],
    });
    let failing = false;
    server.use(
      http.get("/api/visit-coordinations/801", ({ request }) => {
        if (failing && new URL(request.url).searchParams.has("changeScheduleItemId")) {
          return mockErrors.server();
        }
      }),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    const section = await screen.findByRole("region", { name: "확정 방문 변경과 재승인" });
    expect(within(section).getByRole("heading", { name: "같은 날짜의 다른 시간" })).not.toBeNull();
    expect(within(section).getByRole("heading", { name: "다른 날짜" })).not.toBeNull();
    const lastVisit = within(
      required(
        within(section).getByText("마지막 매물", { exact: true }).closest("li") ?? undefined,
      ),
    );
    const check = within(section).getByRole("button", { name: "마지막 매물 변경 구간 확인" });
    await user.click(check);
    const submit = () => lastVisit.getByRole("button", { name: "변경 신청 제출" });
    await waitFor(() => expect(submit().hasAttribute("disabled")).toBe(false));
    await user.click(lastVisit.getByRole("button", { name: "취소" }));
    failing = true;
    await user.click(check);
    const retry = await lastVisit.findByRole("button", { name: "변경 구간 다시 확인" });
    expect(lastVisit.getByText("현재 구간을 확인하지 못했습니다.")).not.toBeNull();
    expect(submit().hasAttribute("disabled")).toBe(true);
    failing = false;
    await user.click(retry);
    await waitFor(() => expect(submit().hasAttribute("disabled")).toBe(false));
    expect(lastVisit.queryByRole("button", { name: "변경 구간 다시 확인" })).toBeNull();
    expect(getMockVisitRequestState().requests).toHaveLength(0);
  });

  it("부소장에게 방문 순서나 취소 변경 검토 동작을 제공하지 않는다", async () => {
    confirmed(true);
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "DEPUTY" });
    const section = await screen.findByRole("region", { name: "확정 방문 변경과 재승인" });
    expect(within(section).queryByText("방문 순서 검토")).toBeNull();
    expect(within(section).queryByRole("button", { name: /이 방문 제외/ })).toBeNull();
    expect(
      within(section).queryByRole("button", { name: "마지막 매물 변경 구간 확인" }),
    ).toBeNull();
  });

  it("가운데 방문을 변경 신청해도 재승인 전에는 세 방문의 기존 시각을 표시한다", async () => {
    confirmed(true);
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    const section = await screen.findByRole("region", { name: "확정 방문 변경과 재승인" });
    const visitRow = (name: string) =>
      required(within(section).getByText(name, { exact: true }).closest("li") ?? undefined);
    const middle = within(visitRow("가운데 매물"));
    await user.click(middle.getByRole("button", { name: /이 변경안으로 재승인 요청/ }));
    expect(await middle.findByText(/변경 신청을 올렸습니다/)).not.toBeNull();
    expect(visitRow("첫 번째 매물").textContent).toContain("2026-11-13 09:00");
    expect(visitRow("가운데 매물").textContent).toContain("2026-11-13 10:00");
    expect(visitRow("마지막 매물").textContent).toContain("2026-11-13 11:00");
    const created = getMockVisitRequestState().requests[0];
    expect(created?.requestKind).toBe("CHANGE");
    expect(created?.replacesScheduleItemId).toBe(5001);
    expect(getMockVisitState().coordinations[0]?.status).toBe("RESCHEDULE_REQUIRED");
    expect(getMockVisitRequestState().notices[0]?.noticeType).toBe("REAPPROVAL_REQUESTED");
  });

  it("변경 신청은 확정 일정을 옮기지 않으므로 홈 캘린더는 다시 받지 않고 홈 요약만 다시 받는다", async () => {
    confirmed(true);
    const user = userEvent.setup();
    const { queryClient } = renderOffice(<CoordinationDetailScreen coordinationId={801} />, {
      role: "AGENT",
    });
    const calendar = ["home", "calendar", "2026-11-13"];
    queryClient.setQueryData(["home", "summary"], { todayScheduledVisits: [] });
    queryClient.setQueryData(calendar, { pages: [], pageParams: [] });
    queryClient.setQueryData(["home", "overview", false], { items: [] });
    const section = await screen.findByRole("region", { name: "확정 방문 변경과 재승인" });
    const middle = within(
      required(
        within(section).getByText("가운데 매물", { exact: true }).closest("li") ?? undefined,
      ),
    );
    await user.click(middle.getByRole("button", { name: /이 변경안으로 재승인 요청/ }));
    expect(await middle.findByText(/변경 신청을 올렸습니다/)).not.toBeNull();
    await waitFor(() =>
      expect(queryClient.getQueryState(["home", "summary"])?.isInvalidated).toBe(true),
    );
    expect(queryClient.getQueryState(["home", "overview", false])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(calendar)?.isInvalidated).toBe(false);
  });

  it("대안이 없으면 방문 제외 안내를 보여준다", async () => {
    confirmed(false);
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    expect(
      await screen.findByText(/대안이 없어 변경이 필요하다는 알림을 보냈습니다/),
    ).not.toBeNull();
  });

  it("직접 고른 구간으로 변경 신청을 낼 수 있다", async () => {
    confirmed(false);
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    const section = await screen.findByRole("region", { name: "확정 방문 변경과 재승인" });
    const middle = required(
      within(section).getByText("가운데 매물", { exact: true }).closest("li") ?? undefined,
    );
    await user.click(within(middle).getByRole("button", { name: "직접 구간 골라 변경 신청" }));
    await user.click(await screen.findByRole("button", { name: /2026-11-12 10:00/ }));
    await user.click(screen.getByRole("button", { name: "변경 신청 제출" }));
    expect(await screen.findByText(/변경 신청을 올렸습니다/)).not.toBeNull();
  });

  it("변경 신청이 승인자 조건에 맞지 않으면 사유를 보여준다", async () => {
    confirmed(true);
    server.use(
      http.post("/api/visit-schedule-items/5001/change-requests", () =>
        errorResponse(422, "APPROVER_CONDITION_VIOLATED", "위반", {
          violatedRules: ["WINDOW_MISMATCH"],
        }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: /이 변경안으로 재승인 요청/ }));
    expect(await screen.findByText("승인자가 허용한 시간대가 아닙니다.")).not.toBeNull();
  });

  it("중개보조원은 변경 신청 버튼을 보지 못한다", async () => {
    confirmed(true);
    setMockVisitState({ callerRole: "DEPUTY", deputyAssignedIds: [801] });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "DEPUTY" });
    await screen.findByText("변경 필요");
    expect(screen.queryByRole("button", { name: "직접 구간 골라 변경 신청" })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: /이 변경안으로 재승인 요청/ })
        .getAttribute("aria-disabled"),
    ).toBe("true");
  });
});
