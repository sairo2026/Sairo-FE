// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { mockPropertyListItems } from "@/mocks/handlers/property";
import type { EntityChoice } from "@/shared/components/ui/entity-combobox";
import { ENTITY_SEARCH_LIMIT } from "@/shared/hooks/use-entity-search";
import { PropertyCombobox, propertyChoice } from "./property-combobox";
import type { PropertyCandidate } from "./property-combobox";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
});

afterAll(() => stopServer());

type SliceBody = { criteria: { keyword?: string }; size: number };

/** 매물 150건을 서버에 두고 키워드(이름·주소)로 걸러 돌려준다. */
function usePropertyServer() {
  const template = mockPropertyListItems()[0] as PropertyCandidate;
  const all = Array.from({ length: 150 }, (_, index) => ({
    ...template,
    propertyId: 7000 + index + 1,
    name: `찾기매물 ${String(index + 1).padStart(3, "0")}`,
    address: `서울 성북구 정릉로 ${index + 1}`,
    addressDetail: null,
    ownerNames: ["소유자비공개"],
    occupantNames: ["점유자비공개"],
  }));
  const seen: Array<{ keyword: string | undefined; size: number; search: string }> = [];
  server.use(
    http.post("/api/properties/slice", async ({ request }) => {
      const body = (await request.clone().json()) as SliceBody;
      seen.push({
        keyword: body.criteria.keyword,
        size: body.size,
        search: new URL(request.url).search,
      });
      const keyword = body.criteria.keyword ?? "";
      const matched = all.filter(
        (item) => item.name.includes(keyword) || (item.address ?? "").includes(keyword),
      );
      const items = matched.slice(0, body.size);
      return HttpResponse.json({
        items,
        page: 0,
        size: body.size,
        hasNext: matched.length > items.length,
      });
    }),
  );
  return seen;
}

function Harness({ onSelect }: { onSelect?: (property: PropertyCandidate) => void }) {
  const [value, setValue] = useState<EntityChoice | null>(null);
  return (
    <PropertyCombobox
      label="매물 선택"
      value={value}
      required
      emptyGuide="매물 관리에서 먼저 등록해 주세요."
      onSelect={(item) => {
        setValue(propertyChoice(item));
        onSelect?.(item);
      }}
      onClear={() => setValue(null)}
    />
  );
}

const input = () => screen.getByRole("combobox", { name: /매물 선택/ });

describe("매물 입력 중 검색", () => {
  it("열 때 목록을 받아 오지 않고 두 글자부터 본문으로만 한 번 묻는다", async () => {
    const seen = usePropertyServer();
    const user = userEvent.setup();
    render(<Harness />);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(seen).toHaveLength(0);
    await user.type(input(), "찾기");
    await screen.findByRole("listbox", { name: "매물 후보" });
    expect(seen).toEqual([{ keyword: "찾기", size: ENTITY_SEARCH_LIMIT, search: "" }]);
  });

  it("101번째 이후 매물도 이름이나 주소로 찾아 고르며 소유자·점유자 이름은 보이지 않는다", async () => {
    usePropertyServer();
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<Harness onSelect={onSelect} />);
    await user.type(input(), "정릉로 149");
    const listbox = await screen.findByRole("listbox", { name: "매물 후보" });
    const options = within(listbox).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "찾기매물 149서울 성북구 정릉로 149",
    ]);
    expect(document.body.textContent).not.toContain("소유자비공개");
    expect(document.body.textContent).not.toContain("점유자비공개");
    await user.click(options[0] as HTMLElement);
    expect(onSelect.mock.calls[0]?.[0]).toMatchObject({ propertyId: 7149 });
    expect(screen.getByText("찾기매물 149", { selector: "p span.font-semibold" }).textContent).toBe(
      "찾기매물 149",
    );
  });

  it("후보가 한도를 넘으면 더 있음을 알리고 없는 이름이면 등록 경로를 안내한다", async () => {
    usePropertyServer();
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(input(), "찾기매물");
    await screen.findByRole("listbox", { name: "매물 후보" });
    expect(screen.getAllByRole("option")).toHaveLength(ENTITY_SEARCH_LIMIT);
    expect(screen.getByText(/후보가 더 있습니다/)).toBeTruthy();
    await user.clear(input());
    await user.type(input(), "없는이름");
    expect(await screen.findByText(/일치하는 매물 후보가 없습니다/)).toBeTruthy();
    expect(screen.getByText(/매물 관리에서 먼저 등록해 주세요/)).toBeTruthy();
  });
});
