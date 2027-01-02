// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { renderOpsScreen } from "../../home/testing/render-ops-screen";
import { OpsSessionProvider } from "../../model/ops-session";
import { OfficeConsent } from "./office-consent";

const path = "/api/ops/offices/:id/subprocessing-consent";
const lastConsent = {
  recordedAt: "2026-12-31T15:03:00Z",
  noticeVersion: "v1",
  providerListVersion: "list1",
};
const status = {
  officeId: 501,
  currentNoticeVersion: "v2",
  currentProviderListVersion: "list2",
  required: { state: "RECONSENT_REQUIRED", lastConsent, lastWithdrawal: null },
  optional: { state: "NOT_CONSENTED", lastConsent: null, lastWithdrawal: null },
};
let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.useRealTimers();
});
afterAll(() => stop());
function check() {
  fireEvent.click(screen.getByRole("button", { name: "재위탁 동의 상태 조회" }));
}
function open() {
  const view = renderOpsScreen(<OfficeConsent officeId={501} />, ["SUPPORT"]);
  return (officeId: number, operatorId = 1, revoked = false) =>
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <OpsSessionProvider
          value={{ operatorId, name: "검증", roles: revoked ? ["EXEC_VIEW"] : ["SUPPORT"] }}
        >
          <OfficeConsent officeId={officeId} />
        </OpsSessionProvider>
      </QueryClientProvider>,
    );
}
describe("사무소 재위탁 동의 조회", () => {
  it("경영조회는 요청할 수 없다", () => {
    renderOpsScreen(<OfficeConsent officeId={501} />, ["EXEC_VIEW"]);
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("이력 두 버전과 한국 날짜, 목적별 상태를 분리한다", async () => {
    server.use(http.get(path, () => HttpResponse.json(status)));
    open();
    check();
    expect(await screen.findByText(/필수 · 서비스 운영 · 최신 고지 재동의 필요/)).toBeTruthy();
    expect(screen.getByText(/선택 · 고객 이메일 인증 · 미동의/)).toBeTruthy();
    expect(
      screen.getByText(/다음 할 일: .*대표가 .*새 내용을 확인하고 직접 다시 동의/),
    ).toBeTruthy();
    expect(screen.getByText("2027-01-01 00:03 KST")).toBeTruthy();
    expect(screen.getByText(/현재 고지 v2 · 수탁사 목록 list2/)).toBeTruthy();
    expect(screen.getByText(/고지 v1 · 수탁사 목록 list1/)).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    window.dispatchEvent(new Event("pagehide"));
    await screen.findByText(/조회 시간이 만료/);
    expect(screen.queryByText(/현재 고지/)).toBeNull();
  });
  it("현재 동의와 철회를 표시하고 같은 창에서 사무소를 바꾸면 비운다", async () => {
    const lastWithdrawal = { ...lastConsent, recordedAt: "2027-01-01T08:00:00Z" };
    server.use(
      http.get(path, () =>
        HttpResponse.json({
          ...status,
          required: {
            state: "CONSENTED",
            lastConsent: { ...lastConsent, noticeVersion: "v2", providerListVersion: "list2" },
          },
          optional: { state: "WITHDRAWN", lastConsent, lastWithdrawal },
        }),
      ),
    );
    const switchSession = open();
    check();
    await screen.findByText(/서비스 운영 · 동의 완료/);
    expect(screen.getByText(/이메일 인증 · 철회/)).toBeTruthy();
    switchSession(502);
    expect(screen.queryByText(/현재 고지/)).toBeNull();
    switchSession(501);
    expect(screen.queryByText(/현재 고지/)).toBeNull();
  });
  it.each([403, 503, 200])(
    "조회 거절·오류·다른 사무소 응답을 미동의로 표시하지 않는다 (%s)",
    async (code) => {
      server.use(
        http.get(path, () => HttpResponse.json({ ...status, officeId: 502 }, { status: code })),
      );
      open();
      check();
      await screen.findByText(/동의 상태를 조회하지 못했습니다/);
      expect(screen.queryByText(/미동의/)).toBeNull();
    },
  );
  it.each(["계정", "사무소", "권한", "백그라운드"])(
    "%s 변경 직후 늦은 조회가 새 결과를 바꾸지 않는다",
    async (kind) => {
      const gate = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      const returned = Promise.withResolvers<void>();
      let requests = 0;
      server.use(
        http.get(path, async ({ params }) => {
          requests++;
          if (requests === 1) {
            started.resolve();
            await gate.promise;
            returned.resolve();
            return HttpResponse.json(status);
          }
          return HttpResponse.json({
            ...status,
            officeId: Number(params.id),
            currentNoticeVersion: "new",
            required: { state: "WITHDRAWN", lastConsent, lastWithdrawal: lastConsent },
          });
        }),
      );
      const switchSession = open();
      check();
      await started.promise;
      if (kind === "백그라운드") fireEvent(window, new Event("pagehide"));
      else switchSession(kind === "사무소" ? 502 : 501, kind === "계정" ? 2 : 1, kind === "권한");
      try {
        expect(screen.queryByText(/현재 고지/)).toBeNull();
        if (kind !== "권한") {
          check();
          await screen.findByText(/현재 고지 new/);
        }
      } finally {
        gate.resolve();
      }
      await act(async () => {
        await returned.promise;
      });
      expect(screen.queryByText(/현재 고지 v2/)).toBeNull();
      if (kind === "권한") expect(screen.queryByRole("button")).toBeNull();
      else expect(screen.getByText(/서비스 운영 · 철회/)).toBeTruthy();
    },
  );
  it("60초 안에 다시 조회할 때 이전 동의 내역을 즉시 지우며 오류와 철회를 구분한다", async () => {
    let reads = 0;
    server.use(
      http.get(path, () => {
        reads++;
        if (reads === 2) return HttpResponse.json({}, { status: 503 });
        const required =
          reads === 1
            ? { state: "CONSENTED", lastConsent }
            : { state: "WITHDRAWN", lastConsent, lastWithdrawal: lastConsent };
        return HttpResponse.json({ ...status, required });
      }),
    );
    open();
    check();
    await screen.findByText(/서비스 운영 · 동의 완료/);
    check();
    expect(screen.queryByText(/서비스 운영 · 동의 완료/)).toBeNull();
    await screen.findByText(/동의 상태를 조회하지 못했습니다/);
    expect(screen.queryByText(/현재 고지/)).toBeNull();
    check();
    await screen.findByText(/서비스 운영 · 철회/);
    expect(reads).toBe(3);
  });
  it("요청이 60초 걸리면 지연된 응답으로 유효 시간을 연장하지 않는다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const gate = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    server.use(
      http.get(path, async () => {
        started.resolve();
        await gate.promise;
        return HttpResponse.json(status);
      }),
    );
    open();
    check();
    await started.promise;
    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60001);
      });
      expect(screen.getByText(/조회 시간이 만료/)).toBeTruthy();
    } finally {
      gate.resolve();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
    }
    expect(screen.queryByText(/현재 고지/)).toBeNull();
  });
  it("60초 후 다시 조회하기 전까지 이력을 지운다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    server.use(http.get(path, () => HttpResponse.json(status)));
    open();
    check();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.getByText(/현재 고지/)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.queryByText(/현재 고지/)).toBeNull();
    expect(screen.getByText(/조회 시간이 만료/)).toBeTruthy();
  });
});
