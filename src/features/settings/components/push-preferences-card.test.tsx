// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { PushPreferencesCard } from "./push-preferences-card";

const PATH = "/api/me/push-preferences";
const MANDATORY = ["OFFICE", "SECURITY", "BILLING", "SERVICE"];
let stopServer: () => void;
let saved: Record<string, boolean>;
let sent: unknown[];

beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stopServer());

function serve() {
  saved = { VISIT: true, ASSIGNMENT: true, CONTRACT: true, DATA: false, SUPPORT: true };
  sent = [];
  server.use(
    http.get(PATH, () => HttpResponse.json({ categories: saved, mandatory: MANDATORY })),
    http.put(PATH, async ({ request }) => {
      const body = (await request.json()) as { categories: Record<string, boolean> };
      sent.push(body);
      saved = { ...saved, ...body.categories };
      return HttpResponse.json({ categories: saved, mandatory: MANDATORY });
    }),
  );
}
const toggle = (name: string) => screen.findByRole("switch", { name: `${name} 휴대폰 알림` });

describe("휴대폰 알림 설정", () => {
  it("휴대폰 알림을 보내지 않는 서버에서는 보이지 않는다", async () => {
    let asked = 0;
    server.use(
      http.get(PATH, () => {
        asked += 1;
        return mockErrors.notFound();
      }),
    );
    const { queryClient } = renderOffice(<PushPreferencesCard />, { role: "AGENT" });
    await waitFor(() => expect(asked).toBe(1));
    await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    expect(screen.queryByText("휴대폰 알림")).toBeNull();
  });

  it("바꾼 종류만 보내고 저장된 값을 보인다", async () => {
    serve();
    const user = userEvent.setup();
    renderOffice(<PushPreferencesCard />, { role: "AGENT" });
    expect((await toggle("자료 작업")).getAttribute("aria-checked")).toBe("false");
    await user.click(await toggle("방문"));
    await screen.findByRole("status");
    expect(sent).toEqual([{ categories: { VISIT: false } }]);
    expect((await toggle("방문")).getAttribute("aria-checked")).toBe("false");
    expect((await toggle("계약 일정")).getAttribute("aria-checked")).toBe("true");
  });

  it("선택 알림 모두 끄기는 모든 종류를 한 번에 끄고, 끌 것이 없으면 누를 수 없다", async () => {
    serve();
    const user = userEvent.setup();
    renderOffice(<PushPreferencesCard />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "선택 알림 모두 끄기" }));
    await screen.findByRole("status");
    expect(sent).toEqual([
      {
        categories: {
          VISIT: false,
          ASSIGNMENT: false,
          CONTRACT: false,
          DATA: false,
          SUPPORT: false,
        },
      },
    ]);
    const off = screen.getByRole("button", { name: "선택 알림 모두 끄기" });
    expect(off.hasAttribute("disabled") || off.getAttribute("aria-disabled") === "true").toBe(true);
  });

  it("저장하지 못하면 알리고 서버의 값을 다시 보인다", async () => {
    serve();
    server.use(http.put(PATH, () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<PushPreferencesCard />, { role: "AGENT" });
    await user.click(await toggle("방문"));
    expect(await screen.findByRole("alert")).not.toBeNull();
    expect((await toggle("방문")).getAttribute("aria-checked")).toBe("true");
  });
});
