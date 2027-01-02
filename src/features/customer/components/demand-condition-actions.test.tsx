// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import type { CustomerDetail } from "../api/wire";
import { DemandPanel } from "./demand-panel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/customers/1",
}));

let stop: () => void;
beforeAll(() => {
  stop = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stop());

type Condition = CustomerDetail["demandConditions"][number];

function open(partial: Partial<Condition>, canEdit = true) {
  const condition = {
    conditionId: 31,
    dealType: "JEONSE",
    categoryId: null,
    priceMin: null,
    priceMax: null,
    depositMin: null,
    depositMax: null,
    rentMin: null,
    rentMax: null,
    areaMin: null,
    areaMax: null,
    moveInDate: null,
    regions: [],
    version: 7,
    ...partial,
  } satisfies Condition;
  const customer = {
    customerId: 1,
    name: "모의 고객",
    status: "ACTIVE",
    demandConditions: [condition],
  } as unknown as CustomerDetail;
  renderOffice(<DemandPanel customer={customer} canEdit={canEdit} />, { role: "OWNER" });
  return condition;
}

const saved = (condition: Condition) => ({
  ...condition,
  customerId: 1,
  officeId: 12,
  createdAt: "2027-01-02T09:00:00+09:00",
  updatedAt: "2027-01-02T09:00:00+09:00",
});

it("서버가 지원하지 않으면 끝내기와 삭제가 보이지 않는다", () => {
  open({});
  expect(screen.getByRole("button", { name: "희망조건 수정" })).not.toBeNull();
  expect(screen.queryByRole("button", { name: /끝내기|삭제|다시 열기/ })).toBeNull();
});

it("까닭을 골라야 끝낼 수 있고 확인한 버전을 보낸다", async () => {
  const user = userEvent.setup();
  const condition = open({ endSupported: true });
  const sent: unknown[] = [];
  server.use(
    http.post("/api/demand-conditions/31/end", async ({ request }) => {
      sent.push([request.headers.get("If-Match"), await request.json()]);
      return HttpResponse.json(saved(condition));
    }),
  );
  await user.click(screen.getByRole("button", { name: "희망조건 끝내기" }));
  const dialog = within(screen.getByRole("dialog"));
  await user.click(dialog.getByRole("button", { name: "끝내기" }));
  expect(sent).toEqual([]);
  await user.selectOptions(dialog.getByLabelText("끝내는 까닭"), "CONTRACTED");
  await user.click(dialog.getByRole("button", { name: "끝내기" }));
  expect(await screen.findByText(/희망조건을 끝냈습니다/)).not.toBeNull();
  expect(sent).toEqual([["7", { reason: "CONTRACTED" }]]);
});

it("끝낸 조건은 까닭을 보이고 수정·후보 대신 다시 열기만 준다", async () => {
  const user = userEvent.setup();
  const condition = open({ endedAt: "2027-01-02T09:00:00+09:00", endReason: "FAILED" });
  expect(screen.getByText(/계약하지 않음/)).not.toBeNull();
  expect(screen.queryByRole("button", { name: /수정|후보 매물|삭제/ })).toBeNull();
  server.use(
    http.post("/api/demand-conditions/31/reopen", () => HttpResponse.json(saved(condition))),
  );
  await user.click(screen.getByRole("button", { name: "희망조건 다시 열기" }));
  expect(await screen.findByText("희망조건을 다시 열었습니다.")).not.toBeNull();
});

it("삭제는 한 번 더 묻고 그사이 바뀌었으면 삭제했다고 하지 않는다", async () => {
  const user = userEvent.setup();
  open({ endSupported: true });
  let calls = 0;
  server.use(
    http.delete("/api/demand-conditions/31", () => {
      calls += 1;
      return errorResponse(409, "VERSION_CONFLICT", "충돌");
    }),
  );
  await user.click(screen.getByRole("button", { name: "희망조건 삭제" }));
  expect(calls).toBe(0);
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "삭제" }));
  await waitFor(() => expect(calls).toBe(1));
  expect(await screen.findByRole("alert")).not.toBeNull();
  expect(screen.queryByText("희망조건을 삭제했습니다.")).toBeNull();
});

it("수정할 수 없는 사람에게는 어떤 단추도 보이지 않는다", () => {
  open({ endSupported: true, endedAt: "2027-01-02T09:00:00+09:00", endReason: "OTHER" }, false);
  expect(screen.queryByRole("button", { name: /끝내기|삭제|다시 열기|수정/ })).toBeNull();
});
