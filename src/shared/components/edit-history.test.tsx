// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { EditHistory } from "./edit-history";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.events.removeAllListeners();
  server.resetHandlers();
  resetMockWorkFeatures();
});

afterAll(() => stopServer());

function edit(version: number, changedFields: string[]) {
  return {
    version,
    actorMembershipId: 1,
    editedAt: "2027-01-02T09:00:00+09:00",
    changedFields,
  };
}

it("대표가 펼치면 바뀐 항목과 시각을 보이고 이전 이력을 이어 받는다", async () => {
  setMockWorkFeatures({ listFilters: true });
  const all = [
    edit(30, ["address", "secretColumn", "otherColumn"]),
    ...Array.from({ length: 25 }, (_, index) => edit(29 - index, ["memo"])),
  ];
  server.use(
    http.get("/api/work/edits/PROPERTY/7", ({ request }) => {
      const page = Number(new URL(request.url).searchParams.get("page"));
      return HttpResponse.json({
        items: all.slice(page * 25, (page + 1) * 25),
        page,
        size: 25,
        totalElements: all.length,
      });
    }),
  );
  const user = userEvent.setup();
  renderOffice(<EditHistory targetType="PROPERTY" targetId={7} />, { role: "OWNER" });
  await user.click(await screen.findByRole("button", { name: "수정 이력 보기" }));
  // 모르는 항목의 내부 이름은 보이지 않고 한 번만 적는다.
  expect(await screen.findByText("주소, 그 밖의 항목")).not.toBeNull();
  expect(screen.queryByText(/Column/)).toBeNull();
  expect(screen.getAllByRole("listitem")).toHaveLength(25);
  await user.click(screen.getByRole("button", { name: "이전 이력 더 보기" }));
  await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(26));
  expect(screen.queryByRole("button", { name: "이전 이력 더 보기" })).toBeNull();
});

it("불러오지 못하면 기록이 없다고 하지 않고 다시 불러올 수 있다", async () => {
  setMockWorkFeatures({ listFilters: true });
  let isFailing = true;
  server.use(
    http.get("/api/work/edits/CUSTOMER/3", () =>
      isFailing
        ? HttpResponse.json({ code: "FORBIDDEN", message: "" }, { status: 403 })
        : HttpResponse.json({ items: [], page: 0, size: 25, totalElements: 0 }),
    ),
  );
  const user = userEvent.setup();
  renderOffice(<EditHistory targetType="CUSTOMER" targetId={3} />, { role: "OWNER" });
  await user.click(await screen.findByRole("button", { name: "수정 이력 보기" }));
  expect((await screen.findByRole("alert")).textContent).toContain("대표만");
  expect(screen.queryByText("남아 있는 수정 이력이 없습니다.")).toBeNull();
  isFailing = false;
  await user.click(screen.getByRole("button", { name: "다시 불러오기" }));
  expect(await screen.findByText("남아 있는 수정 이력이 없습니다.")).not.toBeNull();
});

it("이전 서버이거나 직원이면 보이지 않고 묻지도 않는다", async () => {
  const paths: string[] = [];
  server.events.on("request:start", ({ request }) => {
    paths.push(new URL(request.url).pathname);
  });
  setMockWorkFeatures(null);
  renderOffice(<EditHistory targetType="CUSTOMER" targetId={3} />, { role: "OWNER" });
  await waitFor(() => expect(paths).toContain("/api/work/features"));
  expect(screen.queryByRole("button")).toBeNull();
  cleanup();
  setMockWorkFeatures({ listFilters: true });
  renderOffice(<EditHistory targetType="CUSTOMER" targetId={3} />, { role: "AGENT" });
  expect(screen.queryByRole("button")).toBeNull();
  expect(paths.some((path) => path.startsWith("/api/work/edits"))).toBe(false);
});
