// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { resetMockTransferState, setMockTransferState } from "@/mocks/handlers/work-transfer";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { WorkHistory } from "./work-history";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.events.removeAllListeners();
  resetMockWorkFeatures();
  resetMockTransferState();
});

afterAll(() => stopServer());

function event(id: number, partial: { action?: string; from?: string | null } = {}) {
  const from = partial.from === undefined ? "이중개" : partial.from;
  return {
    id,
    action: partial.action ?? "HANDOVER",
    fromMembershipId: from === null ? null : 2,
    fromName: from,
    toMembershipId: 1,
    toName: "김대표",
    actorMembershipId: 1,
    actorName: "김대표",
    at: "2026-11-10T09:00:00+09:00",
  };
}

it("펼치면 담당이 바뀐 차례를 보이고 이전 이력을 이어 받는다", async () => {
  setMockWorkFeatures({ handoverPreview: true });
  setMockTransferState({
    history: {
      "PROPERTY:7": [
        event(30),
        event(29, { action: "NEW_ACTION", from: null }),
        ...Array.from({ length: 24 }, (_, index) => event(28 - index, { action: "ASSIGN" })),
      ],
    },
  });
  const user = userEvent.setup();
  renderOffice(<WorkHistory targetType="PROPERTY" targetId={7} />, { role: "AGENT" });
  await user.click(await screen.findByRole("button", { name: "담당 변경 이력 보기" }));
  expect(await screen.findByText("업무 인계")).not.toBeNull();
  // 모르는 동작의 내부 이름은 보이지 않는다.
  expect(screen.getByText("담당 변경")).not.toBeNull();
  expect(screen.queryByText(/NEW_ACTION/)).toBeNull();
  expect(screen.getAllByRole("listitem")).toHaveLength(25);
  await user.click(screen.getByRole("button", { name: "이전 이력 더 보기" }));
  await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(26));
});

it("기능이 꺼졌거나 중개보조원이면 보이지 않고 묻지도 않는다", async () => {
  const paths: string[] = [];
  server.events.on("request:start", ({ request }) => {
    paths.push(new URL(request.url).pathname);
  });
  setMockWorkFeatures(null);
  renderOffice(<WorkHistory targetType="TASK" targetId={1} />, { role: "OWNER" });
  await waitFor(() => expect(paths).toContain("/api/work/features"));
  expect(screen.queryByRole("button")).toBeNull();
  cleanup();
  setMockWorkFeatures({ handoverPreview: true });
  renderOffice(<WorkHistory targetType="TASK" targetId={1} />, { role: "DEPUTY" });
  expect(screen.queryByRole("button")).toBeNull();
  expect(paths).not.toContain("/api/work/history");
});
