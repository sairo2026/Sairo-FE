// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { buildMockBatch, resetMigrationState } from "@/mocks/handlers/migration";
import { server, startMockServer } from "@/mocks/server";
import { announceSessionChange } from "@/shared/session/session-broadcast";
import { renderOffice } from "@/shared/testing/office-render";
import { PropertyActivationPanel } from "./property-activation-panel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/import/302",
}));

const path = "/api/import-batches/302/property-activation";
const batch = buildMockBatch({ batchId: 302, targetType: "PROPERTY", status: "COMPLETED" }).detail;

type Row = {
  propertyId: number;
  name: string;
  address: string | null;
  managingMembershipId: number | null;
  version: number;
  registrationStage: "ACTIVE" | "DRAFT";
  reason: string | null;
};
type Body = { confirm: boolean; items: { propertyId: number; version: number }[] };

let rows: Row[];
let sent: Body[];
let listFails: boolean;
let respond: (body: Body, attempt: number) => Response | Promise<Response> | null;

function activate(body: Body) {
  return HttpResponse.json({
    confirmed: true,
    items: body.items.map((item) => {
      const row = rows.find((candidate) => candidate.propertyId === item.propertyId) as Row;
      if (row.registrationStage === "ACTIVE")
        return { propertyId: row.propertyId, status: "ALREADY_ACTIVE", version: row.version };
      if (row.version !== item.version)
        return { propertyId: row.propertyId, status: "VERSION_CONFLICT", version: row.version };
      row.registrationStage = "ACTIVE";
      row.reason = null;
      row.version += 1;
      return { propertyId: row.propertyId, status: "ACTIVATED", version: row.version };
    }),
  });
}

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
beforeEach(() => {
  // 두 건은 주소가 없어 건너뛰고 250건이 대상이다. 담당자가 없는 매물이 한 건 섞여 있다.
  rows = Array.from({ length: 252 }, (_, index) => ({
    propertyId: index + 1,
    name: `모의 매물 ${index + 1}`,
    address: index < 2 ? null : `가상길 ${index + 1}`,
    managingMembershipId: index === 2 ? null : 1,
    version: 3,
    registrationStage: "DRAFT",
    reason: index < 2 ? "ADDRESS_REQUIRED" : index === 2 ? "MANAGER_UNAVAILABLE" : "READY",
  }));
  sent = [];
  listFails = false;
  respond = () => null;
  server.use(
    http.get(path, ({ request }) => {
      if (listFails) return HttpResponse.error();
      const params = new URL(request.url).searchParams;
      const page = Number(params.get("page"));
      const size = Number(params.get("size"));
      const active = rows.filter((row) => row.registrationStage === "ACTIVE").length;
      return HttpResponse.json({
        defaultManagingMembershipId: 1,
        activeCount: active,
        draftCount: rows.length - active,
        page,
        size,
        totalElements: rows.length,
        hasNext: (page + 1) * size < rows.length,
        items: rows.slice(page * size, (page + 1) * size),
      });
    }),
    http.post(path, async ({ request }) => {
      const body = (await request.json()) as Body;
      sent.push(body);
      return (await respond(body, sent.length)) ?? activate(body);
    }),
  );
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMigrationState();
});
afterAll(() => stopServer());

async function openPlan() {
  const user = userEvent.setup();
  renderOffice(<PropertyActivationPanel batch={batch} isLocked={false} />, { role: "OWNER" });
  await user.click(await screen.findByRole("button", { name: "전체 252건 대상 확인" }));
  await screen.findByText(/모두 확인했습니다/);
  return user;
}

it("모든 쪽의 대상과 건너뛸 매물을 먼저 알리고 100건씩 나누어 활성 등록한다", async () => {
  const user = await openPlan();
  expect(
    screen.getByText(/매물 252건을 모두 확인했습니다. 대상 250건 · 건너뜀 2건 · 이미 활성 0건/),
  ).not.toBeNull();
  expect(sent).toHaveLength(0);
  expect(screen.getByLabelText("담당자가 없는 1건에 지정할 담당자")).not.toBeNull();
  await user.click(screen.getByRole("button", { name: "대상 250건 활성 등록" }));
  await screen.findByText(
    "최종 결과 · 활성 등록 250건 · 이미 활성 0건 · 처리하지 못함 0건 · 결과 확인 필요 0건 · 남은 매물 0건 · 건너뜀 2건",
  );
  expect(sent.map((body) => body.items.length)).toEqual([100, 100, 50]);
  expect(sent.every((body) => body.confirm)).toBe(true);
  // 담당자가 없는 매물에만 담당자를 보내고 다른 매물의 담당자는 건드리지 않는다.
  expect(sent[0]?.items.slice(0, 2)).toEqual([
    { propertyId: 3, version: 3, managingMembershipId: 1 },
    { propertyId: 4, version: 3 },
  ]);
  expect(screen.queryByRole("button", { name: /다시 시도/ })).toBeNull();
});

it("429를 받으면 남은 요청을 보내지 않고 남은 건수를 알린 뒤 그 매물만 이어서 처리한다", async () => {
  const user = await openPlan();
  respond = (_body, attempt) =>
    attempt === 2
      ? HttpResponse.json(
          { code: "RATE_LIMITED", message: "요청 제한", retryable: true, traceId: "t" },
          { status: 429 },
        )
      : null;
  await user.click(screen.getByRole("button", { name: "대상 250건 활성 등록" }));
  await screen.findByText(/활성 등록 100건 .* 남은 매물 150건/);
  expect(sent).toHaveLength(2);
  expect(screen.getByText(/요청이 많아 남은 매물의 처리를 멈췄습니다/)).not.toBeNull();
  await user.click(screen.getByRole("button", { name: "끝나지 않은 150건만 다시 시도" }));
  await screen.findByText(/활성 등록 250건 .* 남은 매물 0건 · 건너뜀 2건/);
  const retried = sent.slice(2).flatMap((body) => body.items.map((item) => item.propertyId));
  expect(retried).toHaveLength(150);
  expect(Math.min(...retried)).toBe(103);
});

it("일부가 실패하면 이유를 남기고 최신 버전으로 실패한 매물만 다시 보낸다", async () => {
  const user = await openPlan();
  const conflict = rows[9] as Row;
  conflict.version = 7;
  await user.click(screen.getByRole("button", { name: "대상 250건 활성 등록" }));
  await screen.findByText(/활성 등록 249건 · 이미 활성 0건 · 처리하지 못함 1건/);
  expect(screen.getByText(/다른 사용자가 수정했습니다/)).not.toBeNull();
  await user.click(screen.getByRole("button", { name: "끝나지 않은 1건만 다시 시도" }));
  await screen.findByText(/활성 등록 250건 · 이미 활성 0건 · 처리하지 못함 0건/);
  expect(sent.at(-1)?.items).toEqual([{ propertyId: 10, version: 7 }]);
});

it("응답이 끊기면 실패라고 하지 않고, 목록을 다시 읽지 못해도 결과를 남긴다", async () => {
  const user = await openPlan();
  respond = (body, attempt) => {
    if (attempt !== 2) return null;
    // 서버는 저장했지만 응답이 오지 않은 경우다.
    activate(body);
    listFails = true;
    return HttpResponse.error();
  };
  await user.click(screen.getByRole("button", { name: "대상 250건 활성 등록" }));
  await screen.findByText(
    /활성 등록 100건 · 이미 활성 0건 · 처리하지 못함 0건 · 결과 확인 필요 100건 · 남은 매물 50건/,
  );
  await screen.findByText(/매물 상태를 확인하지 못했습니다/);
  expect(screen.getByText(/결과 확인 필요 100건/)).not.toBeNull();
  // 목록을 읽지 못하는 동안의 재시도는 아무것도 보내지 않고 앞의 결과를 지키며, 회복되면 남은 매물만 보낸다.
  await user.click(screen.getByRole("button", { name: "끝나지 않은 150건만 다시 시도" }));
  await screen.findByText(/앞의 결과는 그대로입니다/);
  expect(sent).toHaveLength(2);
  expect(screen.getByText(/결과 확인 필요 100건/)).not.toBeNull();
  listFails = false;
  await user.click(screen.getByRole("button", { name: "끝나지 않은 150건만 다시 시도" }));
  await screen.findByText(/활성 등록 150건 · 이미 활성 100건 .* 남은 매물 0건/);
  expect(sent.at(-1)?.items).toHaveLength(50);
});

it("처리하는 사이 계정이 바뀌면 남은 매물을 보내지 않고 결과를 비운다", async () => {
  const user = await openPlan();
  const release = Promise.withResolvers<void>();
  respond = async (body) => {
    await release.promise;
    return activate(body);
  };
  await user.click(screen.getByRole("button", { name: "대상 250건 활성 등록" }));
  await waitFor(() => expect(sent).toHaveLength(1));
  act(() => announceSessionChange({ type: "signed-in", scope: "member" }));
  await act(async () => release.resolve());
  await screen.findByRole("button", { name: /건 대상 확인/ });
  expect(sent).toHaveLength(1);
  const section = screen.getByRole("region", { name: "임시저장 매물 전체 활성 등록" });
  expect(within(section).queryByText(/최종 결과/)).toBeNull();
});
