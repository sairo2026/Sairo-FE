// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import { getResponse, http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { customerHandlers, resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { isContactOverdue } from "../model/contact-dates";
import { CustomerDetailScreen } from "./customer-detail-screen";
import { CustomerListScreen } from "./customer-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/customers",
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockCustomerState();
  resetMockWorkFeatures();
});
afterAll(() => stopServer());

type Dates = { lastContactAt: string | null; nextContactOn: string | null };
const PAST: Dates = { lastContactAt: "2025-12-28T23:30:00+09:00", nextContactOn: "2026-01-03" };

/** 기본 모의 응답에 연락일을 붙인다. */
function serveDates(dates: Dates) {
  server.use(
    http.get("/api/customers/301", async ({ request }) => {
      const response = await getResponse(customerHandlers, request);
      return HttpResponse.json({ ...(await response?.json()), ...dates });
    }),
    http.post("/api/customers/slice", async ({ request }) => {
      const response = await getResponse(customerHandlers, request);
      const body = (await response?.json()) as { items: Array<{ customerId: number }> };
      return HttpResponse.json({
        ...body,
        items: body.items.map((item) => ({
          ...item,
          ...(item.customerId === 301 ? dates : { lastContactAt: null, nextContactOn: null }),
        })),
      });
    }),
  );
}
const valueOf = async (label: string) =>
  (await screen.findByText(label)).nextElementSibling?.textContent;

describe("고객의 연락일", () => {
  it("상세에 최근 상담일과 다음 연락일을 보이고 지난 날짜는 글자로도 알린다", async () => {
    setMockWorkFeatures({ contactDates: true });
    serveDates(PAST);
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    expect(await valueOf("최근 상담일")).toBe("2025-12-28");
    expect(await valueOf("다음 연락일")).toBe("2026-01-03 지남");
    expect(screen.getByText(/참여하지 않은 공유 업무의 연락일은 보이지 않아/)).not.toBeNull();
  });

  it("정하지 않은 연락일은 없다고 하고, 대표에게는 공유 업무 안내를 보이지 않는다", async () => {
    setMockWorkFeatures({ contactDates: true });
    serveDates({ lastContactAt: null, nextContactOn: null });
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "OWNER" });
    expect(await valueOf("최근 상담일")).toBe("상담 기록 없음");
    expect(await valueOf("다음 연락일")).toBe("정하지 않음");
    expect(screen.queryByText(/참여하지 않은 공유 업무/)).toBeNull();
  });

  it("목록에는 연락일 칸이 생기고 아무 날짜도 없으면 비운다", async () => {
    setMockWorkFeatures({ contactDates: true });
    serveDates(PAST);
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    const cell = await screen.findByText("2026-01-03 지남");
    const row = cell.closest("tr") as HTMLElement;
    expect(within(row).getByRole("link", { name: "김수요" })).not.toBeNull();
    expect(row.textContent).toContain("최근 2025-12-28");
    expect(screen.getByRole("columnheader", { name: "연락일" })).not.toBeNull();
    expect(screen.queryByText(/상담 기록 없음/)).toBeNull();
  });

  it("연락일을 주지 않는 서버에서는 칸과 항목을 만들지 않는다", async () => {
    setMockWorkFeatures({ contactDates: false });
    renderOffice(<CustomerListScreen />, { role: "AGENT" });
    await screen.findAllByRole("link", { name: "김수요" });
    expect(screen.queryByRole("columnheader", { name: "연락일" })).toBeNull();
    cleanup();
    renderOffice(<CustomerDetailScreen customerId={301} />, { role: "AGENT" });
    await screen.findByRole("heading", { name: "김수요" });
    expect(screen.queryByText("다음 연락일")).toBeNull();
  });

  it("오늘은 지난 날짜가 아니고, 날짜는 서울 기준으로 넘어간다", () => {
    const dates = { nextContactOn: "2027-01-03" };
    expect(isContactOverdue(dates, new Date("2027-01-03T14:59:59Z"))).toBe(false);
    expect(isContactOverdue(dates, new Date("2027-01-03T15:00:00Z"))).toBe(true);
    expect(isContactOverdue({ nextContactOn: null }, new Date())).toBe(false);
  });
});
