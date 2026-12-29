// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { resetMockOfficeState, setMockOfficeState } from "@/mocks/handlers/office";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { renderOffice } from "@/shared/testing/office-render";
import { classifyOfficeQuery, resetSuggestSupportForTest } from "../hooks/use-office-autocomplete";
import {
  OfficeSearchItemSchema,
  maskedLicenseFromLegacy,
  regionLabelFromLegacyAddress,
} from "@/lib/api/contracts/office.schema";
import { searchOffices } from "../api/office.api";
import { OfficeSearchScreen } from "./membership-screens";
import { OfficeSuggestField } from "./office-suggest-field";
import { OfficeRegistrationForm } from "./office-registration-form";

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: navigation.push, replace: navigation.replace }),
  usePathname: () => "/office/join",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  window.sessionStorage.clear();
  resetSuggestSupportForTest();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOfficeState();
  navigation.push.mockClear();
  navigation.replace.mockClear();
});

afterAll(() => stopServer());

async function openNameSearch(user: ReturnType<typeof userEvent.setup>) {
  renderOffice(<OfficeSearchScreen />);
  await user.click(screen.getByRole("radio", { name: "사무소명과 지역" }));
  return screen.getByRole("combobox", { name: "사무소명" });
}

describe("사무소 이름 자동완성", () => {
  it("입력 중에 후보가 나타나고 같은 이름은 지역·등록관청·마스킹 번호로 구분한다", async () => {
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    const listbox = await screen.findByRole("listbox", { name: "사무소 후보" });
    const options = within(listbox).getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0]?.textContent).toContain("서울특별시 성북구");
    expect(options[0]?.textContent).toContain("*****-****-*0007");
    expect(options[1]?.textContent).toContain("서울특별시 강남구");
    expect(options[1]?.textContent).toContain("법인");
    // 전체 개설등록번호·주소·대표 정보는 보이지 않는다.
    expect(listbox.textContent).not.toContain("11680-2024-00123");
    expect(listbox.textContent).not.toContain("테헤란로");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(input.getAttribute("aria-controls")).toBe(listbox.id);
  });

  it("화살표와 Enter로 후보를 고르면 선택 카드가 나오고 참여 신청으로 이어진다", async () => {
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    await screen.findByRole("listbox", { name: "사무소 후보" });
    await user.keyboard("{ArrowDown}{ArrowDown}");
    const options = screen.getAllByRole("option");
    expect(options[1]?.getAttribute("aria-selected")).toBe("true");
    expect(input.getAttribute("aria-activedescendant")).toBe(options[1]?.id);
    await user.keyboard("{Enter}");
    const card = await screen.findByRole("region", { name: "선택한 사무소" });
    expect(card.textContent).toContain("서울특별시 강남구");
    expect(card.textContent).toContain("다시 입력하지 않아도 됩니다");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "땡땡사무소 참여 신청" }));
    expect(navigation.push).toHaveBeenCalledWith("/office/join/6");
    expect(window.sessionStorage.getItem("sairo.office.join-target")).toContain("강남구");
  });

  it("Escape로 닫고, 후보를 고르지 않은 Enter는 검색 제출을 막지 않는다", async () => {
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    await screen.findByRole("listbox", { name: "사무소 후보" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    // 지역을 입력하고 Enter로 제출하면 기존 검색 결과 목록이 나온다.
    await user.type(screen.getByLabelText("지역 (시·군·구)"), "성북구");
    await user.keyboard("{Escape}{Enter}");
    expect(await screen.findByRole("button", { name: "땡땡사무소 참여 신청" })).not.toBeNull();
  });

  it("후보를 다시 선택할 수 있다", async () => {
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "한강");
    await user.click(await screen.findByRole("option", { name: /한강공인중개사사무소/ }));
    expect(await screen.findByRole("region", { name: "선택한 사무소" })).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "다시 선택" }));
    expect(screen.queryByRole("region", { name: "선택한 사무소" })).toBeNull();
    expect((screen.getByLabelText("사무소명") as HTMLInputElement).value).toBe("");
  });

  it("입력이 멈춘 뒤에 한 번만 묻는다", async () => {
    const calls: string[] = [];
    server.use(
      http.get("/api/offices/suggest", ({ request }) => {
        calls.push(new URL(request.url).searchParams.get("q") ?? "");
        return HttpResponse.json([]);
      }),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡사무");
    await screen.findByText(/일치하는 사무소가 없습니다/);
    expect(calls).toEqual(["땡땡사무"]);
  });

  it("입력이 바뀌면 이전 요청을 취소하고 마지막 입력의 결과만 보인다", async () => {
    let slowAborted = false;
    server.use(
      http.get("/api/offices/suggest", async ({ request }) => {
        const q = new URL(request.url).searchParams.get("q") ?? "";
        if (q === "땡땡") {
          request.signal.addEventListener("abort", () => {
            slowAborted = true;
          });
          await new Promise((resolve) => setTimeout(resolve, 1500));
          return HttpResponse.json([
            {
              officeId: 5,
              name: "땡땡사무소",
              entityType: "INDIVIDUAL",
              registrationAuthority: "서울특별시 성북구",
            },
          ]);
        }
        return HttpResponse.json([
          {
            officeId: 7,
            name: "한강공인중개사사무소",
            entityType: "INDIVIDUAL",
            registrationAuthority: "서울특별시 마포구",
          },
        ]);
      }),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    await screen.findByText("사무소를 찾는 중입니다.");
    // 첫 요청이 나간 뒤 입력을 바꾼다.
    await new Promise((resolve) => setTimeout(resolve, 450));
    await user.clear(input);
    await user.type(input, "한강");
    expect(await screen.findByRole("option", { name: /한강공인중개사사무소/ })).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 1700));
    expect(screen.queryByRole("option", { name: /땡땡사무소/ })).toBeNull();
    await waitFor(() => expect(slowAborted).toBe(true));
  });

  it("두 글자보다 짧으면 묻지 않고, 불완전한 숫자는 번호 안내만 보인다", async () => {
    const calls: string[] = [];
    server.use(
      http.get("/api/offices/suggest", ({ request }) => {
        calls.push(request.url);
        return HttpResponse.json([]);
      }),
      http.get("/api/offices/search", ({ request }) => {
        calls.push(request.url);
        return HttpResponse.json({ items: [], page: 0, size: 10, totalElements: 0 });
      }),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡");
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.clear(input);
    await user.type(input, "12345");
    expect(
      await screen.findByText("사업자등록번호 10자리 또는 개설등록번호 전체를 입력해 주세요."),
    ).not.toBeNull();
    expect(calls).toEqual([]);
  });

  it("사업자등록번호 10자리를 넣으면 정확히 일치하는 사무소를 찾는다", async () => {
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "123-45-67890");
    expect(await screen.findByRole("option", { name: /땡땡사무소/ })).not.toBeNull();
  });

  it("번호를 천천히 입력해도 번호가 완성되기 전에는 번호 검색(10분에 10번)을 쓰지 않는다", async () => {
    const searches: string[] = [];
    const onStart = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/offices/search") searches.push(url.search);
    };
    server.events.on("request:start", onStart);
    try {
      // 입력 사이 간격이 자동완성 대기 시간(280ms)보다 길어 중간 값마다 묻는 코드라면 여러 번 호출된다.
      const user = userEvent.setup({ delay: 300 });
      const input = await openNameSearch(user);
      await user.type(input, "11440-2023-00456");
      expect(await screen.findByRole("option", { name: /한강공인중개사사무소/ })).not.toBeNull();
      expect(searches).toHaveLength(1);
      expect(searches[0]).toContain("licenseNumber=11440-2023-00456");
      await user.clear(input);
      await user.type(input, "123-45-67890");
      expect(await screen.findByRole("option", { name: /땡땡사무소/ })).not.toBeNull();
      expect(searches).toHaveLength(2);
      expect(searches[1]).toContain("businessRegistrationNumber=123-45-67890");
    } finally {
      server.events.removeListener("request:start", onStart);
    }
  }, 30_000);

  it("번호를 넣은 뒤 지역만 고쳐도 같은 번호로 다시 묻지 않는다", async () => {
    const searches: string[] = [];
    const onStart = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/offices/search") searches.push(url.search);
    };
    server.events.on("request:start", onStart);
    try {
      const user = userEvent.setup({ delay: 120 });
      const input = await openNameSearch(user);
      await user.type(input, "123-45-67890");
      expect(await screen.findByRole("option", { name: /땡땡사무소/ })).not.toBeNull();
      expect(searches).toHaveLength(1);
      await user.type(screen.getByLabelText("지역 (시·군·구)"), "성북구");
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(searches).toHaveLength(1);
    } finally {
      server.events.removeListener("request:start", onStart);
    }
  }, 30_000);

  it("공백이 섞인 번호 모양은 번호 검색으로 묻지 않는다", async () => {
    const searches: string[] = [];
    const onStart = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/offices/search") searches.push(url.search);
    };
    server.events.on("request:start", onStart);
    try {
      const user = userEvent.setup();
      const input = await openNameSearch(user);
      await user.type(input, "12345 67890");
      await new Promise((resolve) => setTimeout(resolve, 450));
      await user.clear(input);
      await user.type(input, "11440 - 2023 - 00456");
      await new Promise((resolve) => setTimeout(resolve, 450));
      expect(
        screen.getByText("사업자등록번호 10자리 또는 개설등록번호 전체를 입력해 주세요."),
      ).not.toBeNull();
      expect(searches).toEqual([]);
    } finally {
      server.events.removeListener("request:start", onStart);
    }
  });

  it("자동완성이 받는 길이(50자)를 넘는 이름은 묻지 않아 400을 만들지 않고 안내도 보이지 않는다", async () => {
    const calls: string[] = [];
    server.use(
      http.get("/api/offices/suggest", ({ request }) => {
        calls.push(request.url);
        return HttpResponse.json([]);
      }),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.click(input);
    await user.paste("가".repeat(60));
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(calls).toEqual([]);
    expect(screen.queryByText(/일치하는 사무소가 없습니다/)).toBeNull();
  });

  it("서버와 같은 방식으로 정리한 글자 수로 판단한다(보이지 않는 글자와 연속 공백)", () => {
    // 50자 뒤의 보이지 않는 글자는 서버 정리 뒤 사라지므로 50자 이름이다.
    expect(classifyOfficeQuery(`${"가".repeat(50)}\u200b`).kind).toBe("name");
    // 앞의 보이지 않는 글자는 서버 정리 뒤 사라지므로 한 글자 이름이다(지역이 있을 때만 기존 검색으로 찾는다).
    expect(classifyOfficeQuery("\u200b가").kind).toBe("single-char");
    expect(classifyOfficeQuery("\u200b\u200b").kind).toBe("short");
    // 숫자 사이에 보이지 않는 글자가 끼어도 이름이 아니라 번호 입력 도중으로 본다.
    expect(classifyOfficeQuery("1234\u200b5").kind).toBe("numeric-incomplete");
    expect(classifyOfficeQuery("땡땡   사무소")).toEqual({ kind: "name", value: "땡땡 사무소" });
  });

  it("이전 서버로 확인된 뒤에는 긴 이름도 지역과 함께 기존 검색으로 찾는다", async () => {
    setMockOfficeState({ searchServer: "legacy" });
    const searches: string[] = [];
    const onStart = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/offices/search") searches.push(url.search);
    };
    server.events.on("request:start", onStart);
    try {
      const user = userEvent.setup();
      const input = await openNameSearch(user);
      await user.type(screen.getByLabelText("지역 (시·군·구)"), "성북구");
      await user.click(input);
      await user.type(input, "땡땡");
      await screen.findByRole("option", { name: /땡땡사무소/ });
      expect(searches).toHaveLength(1);
      await user.clear(input);
      await user.paste("가".repeat(60));
      await waitFor(() => expect(searches).toHaveLength(2));
      expect(searches[1]).toContain(encodeURIComponent("가".repeat(60)));
    } finally {
      server.events.removeListener("request:start", onStart);
    }
  }, 30_000);

  it("지역이 있으면 한 글자 이름도 기존 검색으로 찾고, 지역이 없으면 묻지도 안내하지도 않는다", async () => {
    const searches: string[] = [];
    const suggests: string[] = [];
    const onStart = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/offices/search") searches.push(url.search);
      if (url.pathname === "/api/offices/suggest") suggests.push(url.search);
    };
    server.events.on("request:start", onStart);
    try {
      const user = userEvent.setup();
      const input = await openNameSearch(user);
      await user.type(input, "땡");
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(searches).toEqual([]);
      expect(suggests).toEqual([]);
      expect(screen.queryByText(/일치하는 사무소가 없습니다/)).toBeNull();
      await user.type(screen.getByLabelText("지역 (시·군·구)"), "성북구");
      await user.click(input);
      expect(await screen.findByRole("option", { name: /땡땡사무소/ })).not.toBeNull();
      expect(suggests).toEqual([]);
      expect(searches).toHaveLength(1);
      expect(searches[0]).toContain("region=");
    } finally {
      server.events.removeListener("request:start", onStart);
    }
  }, 30_000);

  it("한 글자 이름과 지역을 연달아 고쳐도 둘 다 안정된 뒤 한 번만 묻고 오류에도 자동으로 다시 보내지 않는다", async () => {
    const searches: string[] = [];
    server.use(
      http.get("/api/offices/search", ({ request }) => {
        searches.push(new URL(request.url).search);
        return new Response(JSON.stringify({ code: "BAD_GATEWAY", message: "x", traceId: "t" }), {
          status: 502,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    const region = screen.getByLabelText("지역 (시·군·구)");
    // 타이밍을 입력 도구의 지연에 맡기지 않도록 입력 이벤트를 직접 보낸다.
    fireEvent.change(region, { target: { value: "성북구" } });
    await new Promise((resolve) => setTimeout(resolve, 500));
    fireEvent.change(input, { target: { value: "땡" } });
    // 이름이 안정되기 전에 지역을 고친다.
    await new Promise((resolve) => setTimeout(resolve, 100));
    fireEvent.change(region, { target: { value: "성북구x" } });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    // 지역이 안정된 뒤의 값으로 한 번만 묻고, 502에도 자동으로 다시 보내지 않는다.
    expect(searches).toHaveLength(1);
    expect(decodeURIComponent(searches[0] ?? "")).toContain("region=성북구x");
  }, 30_000);

  it("지역을 먼저 고치고 이름을 연달아 고쳐도 이전 이름으로 묻지 않고 한 번만 묻는다", async () => {
    const searches: string[] = [];
    const onStart = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/offices/search") searches.push(url.search);
    };
    server.events.on("request:start", onStart);
    try {
      const user = userEvent.setup();
      const input = await openNameSearch(user);
      const region = screen.getByLabelText("지역 (시·군·구)");
      fireEvent.change(input, { target: { value: "땡" } });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(searches).toEqual([]);
      fireEvent.change(region, { target: { value: "성북구" } });
      await new Promise((resolve) => setTimeout(resolve, 100));
      fireEvent.change(input, { target: { value: "한" } });
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(searches).toHaveLength(1);
      expect(decodeURIComponent(searches[0] ?? "")).toContain("name=한");
    } finally {
      server.events.removeListener("request:start", onStart);
    }
  }, 30_000);

  it("길이 때문에 묻지 않았던 이름은 이전 서버로 확인된 뒤 같은 입력으로 돌아오면 기존 검색으로 찾는다", async () => {
    setMockOfficeState({ searchServer: "legacy" });
    const searches: string[] = [];
    const onStart = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/offices/search") searches.push(url.search);
    };
    server.events.on("request:start", onStart);
    try {
      const user = userEvent.setup();
      const input = await openNameSearch(user);
      await user.type(screen.getByLabelText("지역 (시·군·구)"), "성북구");
      await user.click(input);
      // 서버 종류를 모르는 상태에서 긴 이름을 먼저 입력하면 아무 데도 묻지 않는다.
      await user.paste("가".repeat(60));
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(searches).toEqual([]);
      // 짧은 이름으로 이전 서버임을 확인한다.
      await user.clear(input);
      await user.type(input, "땡땡");
      await screen.findByRole("option", { name: /땡땡사무소/ });
      expect(searches).toHaveLength(1);
      // 같은 긴 이름으로 돌아오면 캐시된 빈 결과를 쓰지 않고 기존 검색으로 찾는다.
      await user.clear(input);
      await user.paste("가".repeat(60));
      await waitFor(() => expect(searches).toHaveLength(2));
      expect(searches[1]).toContain(encodeURIComponent("가".repeat(60)));
    } finally {
      server.events.removeListener("request:start", onStart);
    }
  }, 30_000);

  it("개설등록번호를 치는 중 10자리가 되어도 사업자등록번호로 묻지 않는다", async () => {
    const searches: string[] = [];
    const onStart = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/offices/search") searches.push(url.search);
    };
    server.events.on("request:start", onStart);
    try {
      const user = userEvent.setup();
      const input = await openNameSearch(user);
      await user.type(input, "11440-2023-0");
      await new Promise((resolve) => setTimeout(resolve, 450));
      expect(
        await screen.findByText("사업자등록번호 10자리 또는 개설등록번호 전체를 입력해 주세요."),
      ).not.toBeNull();
      expect(searches).toEqual([]);
    } finally {
      server.events.removeListener("request:start", onStart);
    }
  });

  it("개설등록번호 전체로도 정확히 찾는다", async () => {
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "11440-2023-00456");
    expect(await screen.findByRole("option", { name: /한강공인중개사사무소/ })).not.toBeNull();
  });

  it("결과가 없으면 안내를 보인다", async () => {
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "없는사무소");
    expect(await screen.findByText(/일치하는 사무소가 없습니다/)).not.toBeNull();
  });

  it("조회가 실패하면 다시 시도로 이어 갈 수 있다", async () => {
    setMockOfficeState({ searchFailure: "server-error" });
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    const retry = await screen.findByRole("button", { name: "다시 시도" });
    setMockOfficeState({ searchFailure: null });
    await user.click(retry);
    expect(await screen.findAllByRole("option", { name: /땡땡사무소/ })).toHaveLength(2);
  });

  it("요청이 많다는 응답을 받으면 알려 준 시간 동안은 다시 묻지 않고 대기 안내를 보인다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/offices/suggest", () => {
        calls += 1;
        return mockErrors.rateLimited(30);
      }),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    const wait = await screen.findByRole("button", { name: /다시 검색/ });
    expect(wait.getAttribute("aria-disabled")).toBe("true");
    await user.type(input, "사무");
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(calls).toBe(1);
  });

  it("요청이 많다는 응답을 받은 뒤 검색어를 바꿔도 대기 안내가 이어지고 다시 시도로 대기를 건너뛰지 않는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/offices/suggest", () => {
        calls += 1;
        return calls === 1 ? errorResponse(502, "BAD_GATEWAY", "x") : mockErrors.rateLimited(30);
      }),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    // 첫 검색어는 502로 끝나 다시 시도가 보인다.
    expect(await screen.findByRole("button", { name: "다시 시도" })).not.toBeNull();
    expect(calls).toBe(1);
    // 다른 검색어는 429를 받아 대기가 시작된다.
    await user.type(input, "사무소");
    const wait = await screen.findByRole("button", { name: /다시 검색/ });
    expect(wait.getAttribute("aria-disabled")).toBe("true");
    expect(calls).toBe(2);
    // 대기 중에 처음 검색어로 돌아와도 502의 다시 시도가 아니라 대기 안내가 이어지고 새로 묻지 않는다.
    for (let index = 0; index < 3; index += 1) await user.keyboard("{Backspace}");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(screen.queryByRole("button", { name: "다시 시도" })).toBeNull();
    expect(screen.queryByText(/일치하는 사무소가 없습니다/)).toBeNull();
    expect(screen.getByRole("button", { name: /다시 검색/ }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    expect(calls).toBe(2);
  }, 30_000);

  it("요청이 많다는 응답으로 대기하는 동안은 이전에 받은 후보나 번호 입력 안내가 대기 안내를 가리지 않는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/offices/suggest", () => {
        calls += 1;
        return calls === 1 ? undefined : mockErrors.rateLimited(30);
      }),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    expect((await screen.findAllByRole("option", { name: /땡땡사무소/ })).length).toBeGreaterThan(
      0,
    );
    await user.type(input, "사무");
    const wait = await screen.findByRole("button", { name: /다시 검색/ });
    expect(wait.getAttribute("aria-disabled")).toBe("true");
    // 이미 후보를 받았던 검색어로 돌아와도 후보 목록이 대기 안내를 가리지 않는다.
    await user.keyboard("{Backspace}{Backspace}");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByRole("button", { name: /다시 검색/ })).not.toBeNull();
    // 번호를 입력하는 중에도 대기 안내가 유지된다.
    await user.clear(input);
    await user.type(input, "123");
    expect(screen.getByRole("button", { name: /다시 검색/ })).not.toBeNull();
    expect(calls).toBe(2);
  }, 30_000);

  it("대기 시간이 끝나 다시 검색 단추가 사라져도 초점이 그 단추에 있었다면 검색 입력으로 돌아온다", async () => {
    server.use(http.get("/api/offices/suggest", () => mockErrors.rateLimited(2)));
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    const wait = await screen.findByRole("button", { name: /다시 검색/ });
    // 번호를 입력하는 중으로 바꾸면 대기가 끝난 뒤 이 단추는 사라진다.
    await user.clear(input);
    await user.type(input, "123");
    const stillWaiting = screen.getByRole("button", { name: /다시 검색/ });
    expect(stillWaiting).toBe(wait);
    stillWaiting.focus();
    expect(document.activeElement).toBe(stillWaiting);
    await waitFor(() => expect(screen.queryByRole("button", { name: /다시 검색/ })).toBeNull(), {
      timeout: 6000,
    });
    await waitFor(() => expect(document.activeElement).toBe(input));
  }, 30_000);

  it("대기 단추에서 사용자가 초점을 다른 곳으로 옮겼다면 대기가 끝나도 초점을 검색 입력으로 되가져오지 않는다", async () => {
    server.use(http.get("/api/offices/suggest", () => mockErrors.rateLimited(2)));
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    const wait = await screen.findByRole("button", { name: /다시 검색/ });
    wait.focus();
    // 초점을 받을 수 없는 영역을 눌러 초점을 버린다.
    await user.click(document.body);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    expect(document.activeElement).not.toBe(input);
  }, 30_000);

  it("보이지 않는 제어 문자뿐인 지역은 서버처럼 지역이 없는 것으로 보고 한 글자 이름을 묻지 않는다", async () => {
    const searches: string[] = [];
    const onStart = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/offices/search") searches.push(url.search);
    };
    server.events.on("request:start", onStart);
    try {
      const user = userEvent.setup();
      const input = await openNameSearch(user);
      fireEvent.change(screen.getByLabelText("지역 (시·군·구)"), { target: { value: "\u001f" } });
      fireEvent.change(input, { target: { value: "땡" } });
      await new Promise((resolve) => setTimeout(resolve, 900));
      expect(searches).toEqual([]);
    } finally {
      server.events.removeListener("request:start", onStart);
    }
  }, 30_000);

  it("끝난 예전 429가 캐시에 남아 있어도 더 긴 현재 대기를 일찍 풀지 않는다", async () => {
    const seen: string[] = [];
    server.use(
      http.get("/api/offices/suggest", ({ request }) => {
        const q = new URL(request.url).searchParams.get("q") ?? "";
        seen.push(q);
        return mockErrors.rateLimited(q === "땡땡" ? 2 : 60);
      }),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    await screen.findByRole("button", { name: /다시 검색/ });
    // 첫 검색어의 짧은 대기 중에 다른 검색어를 입력해 두면, 대기가 끝난 뒤 그 검색어가 더 긴 대기를 받는다.
    await user.type(input, "사");
    await waitFor(() => expect(seen).toContain("땡땡사"), { timeout: 15000 });
    // 응답을 받아 긴 대기가 시작되도록 잠시 기다린다(검색어를 바꾸면 진행 중인 요청은 취소된다).
    await new Promise((resolve) => setTimeout(resolve, 700));
    const asked = seen.length;
    expect(await screen.findByRole("button", { name: /다시 검색/ })).not.toBeNull();
    // 끝난 429가 남은 첫 검색어로 돌아와도 긴 대기는 이어지고 새로 묻지 않는다.
    await user.keyboard("{Backspace}");
    await new Promise((resolve) => setTimeout(resolve, 2800));
    expect(seen).toHaveLength(asked);
    expect(screen.getByRole("button", { name: /다시 검색/ }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  }, 40_000);

  it("대기 중에 필드를 닫았다 다시 열어 같은 검색어를 입력해도 캐시된 대기를 지켜 새로 묻지 않는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/offices/suggest", () => {
        calls += 1;
        return mockErrors.rateLimited(30);
      }),
    );
    function Field() {
      const [value, setValue] = useState("");
      return (
        <OfficeSuggestField
          label="사무소명"
          value={value}
          onValueChange={setValue}
          region=""
          onSelect={() => undefined}
        />
      );
    }
    const queryClient = createQueryClient();
    const user = userEvent.setup();
    const first = render(
      <QueryClientProvider client={queryClient}>
        <Field />
      </QueryClientProvider>,
    );
    await user.type(screen.getByRole("combobox", { name: "사무소명" }), "땡땡");
    await screen.findByRole("button", { name: /다시 검색/ });
    expect(calls).toBe(1);
    first.unmount();
    render(
      <QueryClientProvider client={queryClient}>
        <Field />
      </QueryClientProvider>,
    );
    await user.type(screen.getByRole("combobox", { name: "사무소명" }), "땡땡");
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(calls).toBe(1);
    expect(screen.getByRole("button", { name: /다시 검색/ }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  }, 30_000);

  it("오류 뒤 다시 시도를 키보드로 눌러도 초점이 검색 입력으로 돌아온다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/offices/suggest", () => {
        calls += 1;
        return calls === 1 ? errorResponse(502, "BAD_GATEWAY", "x") : undefined;
      }),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    const retry = await screen.findByRole("button", { name: "다시 시도" });
    retry.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect((await screen.findAllByRole("option", { name: /땡땡사무소/ })).length).toBeGreaterThan(
      0,
    );
  }, 30_000);

  it("이전 서버(/suggest 없음)에서는 이름과 지역으로 찾는 기존 검색으로 대신한다", async () => {
    setMockOfficeState({ searchServer: "legacy" });
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    expect(await screen.findByText(/지역\(시·군·구\)을 함께 입력하면/)).not.toBeNull();
    await user.type(screen.getByLabelText("지역 (시·군·구)"), "성북구");
    // 지역 칸으로 옮기면 이름 칸의 후보 목록이 닫히므로 이름 칸으로 돌아오면 다시 열린다.
    await user.click(input);
    const option = await screen.findByRole("option", { name: /땡땡사무소/ });
    // 이전 서버가 주는 전체 번호와 주소는 후보에 보이지 않는다.
    expect(option.textContent).toContain("서울특별시 성북구");
    expect(option.textContent).not.toContain("11290-2025-00007");
    expect(option.textContent).not.toContain("정릉로");
  });

  it("지역은 글자로 찾아 고를 수 있고 직접 입력도 된다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeSearchScreen />);
    await user.click(screen.getByRole("radio", { name: "사무소명과 지역" }));
    const region = screen.getByRole("combobox", { name: "지역 (시·군·구)" });
    await user.type(region, "성북");
    await user.click(await screen.findByRole("option", { name: "서울특별시 성북구" }));
    expect((region as HTMLInputElement).value).toBe("성북구");
    await user.clear(region);
    await user.type(region, "새로생긴구");
    expect((region as HTMLInputElement).value).toBe("새로생긴구");
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

describe("이전 서버 호환과 선택 상태 보호", () => {
  it("이전 서버에서도 사업자등록번호 정확 검색은 허용되는 크기(25)로 동작한다", async () => {
    setMockOfficeState({ searchServer: "legacy" });
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "123-45-67890");
    // 이전 서버는 size=10을 400으로 거절하므로 후보가 보인다면 25로 보냈다는 뜻이다.
    expect((await screen.findAllByRole("option", { name: /땡땡사무소/ })).length).toBeGreaterThan(
      0,
    );
  });

  it("이전 서버는 크기 10을 거절한다(모의가 서버 규칙을 따른다)", async () => {
    setMockOfficeState({ searchServer: "legacy" });
    await expect(
      searchOffices({ name: "땡땡", region: "성북구", page: 0, size: 10 }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("이전 서버에서 개설등록번호로는 바로 찾을 수 없다고 안내한다", async () => {
    setMockOfficeState({ searchServer: "legacy" });
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "11440-2023-00456");
    expect(await screen.findByText(/개설등록번호로는 바로 찾을 수 없습니다/)).not.toBeNull();
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("이전 서버가 준 전체 주소·전체 개설등록번호는 세션 저장소와 화면으로 가져가지 않는다", async () => {
    setMockOfficeState({ searchServer: "legacy" });
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(screen.getByLabelText("지역 (시·군·구)"), "성북구");
    await user.click(input);
    await user.type(input, "땡땡");
    await user.click(await screen.findByRole("option", { name: /땡땡사무소/ }));
    await user.click(await screen.findByRole("button", { name: "땡땡사무소 참여 신청" }));
    const stored = window.sessionStorage.getItem("sairo.office.join-target") ?? "";
    expect(stored).toContain("땡땡사무소");
    expect(stored).not.toContain("정릉로");
    expect(stored).not.toContain("11290-2025-00007");
    expect(stored).not.toContain("address");
    expect(stored).not.toContain("realEstateLicenseNumber");
  });

  it("사무소 A를 고른 뒤 입력을 바꾸면 선택이 즉시 풀려 A로 신청할 수 없다", async () => {
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "한강");
    await user.click(await screen.findByRole("option", { name: /한강공인중개사사무소/ }));
    expect(await screen.findByRole("region", { name: "선택한 사무소" })).not.toBeNull();
    await user.type(input, "공");
    expect(screen.queryByRole("region", { name: "선택한 사무소" })).toBeNull();
    expect(screen.queryByRole("button", { name: "한강공인중개사사무소 참여 신청" })).toBeNull();
  });

  it("사무소 A를 고른 뒤 지역을 바꾸거나 검색 방법을 바꾸어도 선택이 풀린다", async () => {
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "한강");
    await user.click(await screen.findByRole("option", { name: /한강공인중개사사무소/ }));
    expect(await screen.findByRole("region", { name: "선택한 사무소" })).not.toBeNull();
    await user.type(screen.getByLabelText("지역 (시·군·구)"), "성북구");
    expect(screen.queryByRole("region", { name: "선택한 사무소" })).toBeNull();
  });

  it("검색 방법을 바꾸면 선택 카드가 사라지고 새 검색 결과를 가리지 않는다", async () => {
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "한강");
    await user.click(await screen.findByRole("option", { name: /한강공인중개사사무소/ }));
    expect(await screen.findByRole("region", { name: "선택한 사무소" })).not.toBeNull();
    await user.click(screen.getByRole("radio", { name: "사업자등록번호" }));
    await user.click(screen.getByRole("radio", { name: "사무소명과 지역" }));
    expect(screen.queryByRole("region", { name: "선택한 사무소" })).toBeNull();
  });

  it("검색 버튼으로 새로 검색하면 선택 카드 대신 새 결과가 보인다", async () => {
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "한강");
    await user.click(await screen.findByRole("option", { name: /한강공인중개사사무소/ }));
    expect(await screen.findByRole("region", { name: "선택한 사무소" })).not.toBeNull();
    await user.click(screen.getByRole("radio", { name: "사업자등록번호" }));
    await user.type(screen.getByLabelText("사업자등록번호"), "1234567890");
    await user.click(screen.getByRole("button", { name: "검색" }));
    expect(await screen.findByRole("button", { name: "땡땡사무소 참여 신청" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "한강공인중개사사무소 참여 신청" })).toBeNull();
  });

  it("입력이 바뀐 직후 조회 전까지는 이전 후보를 고를 수 없다", async () => {
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "땡땡");
    expect((await screen.findAllByRole("option", { name: /땡땡사무소/ })).length).toBe(2);
    await user.type(input, "사");
    // 디바운스 대기 중이므로 이전 입력의 후보 목록은 즉시 사라지고 로딩 안내가 보인다.
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByText("사무소를 찾는 중입니다.")).not.toBeNull();
  });
});

describe("이전 서버 응답의 정규화와 수동 검색 결과 보호", () => {
  it("주소에서 시·군·구만, 번호에서 뒤 4자리만 뽑고 형식이 다르면 만들지 않는다", () => {
    expect(regionLabelFromLegacyAddress("서울특별시 성북구 정릉로 77")).toBe("서울특별시 성북구");
    expect(regionLabelFromLegacyAddress("경기도 수원시 영통구 광교로 1")).toBe(
      "경기도 수원시 영통구",
    );
    expect(regionLabelFromLegacyAddress("경기도 가평군 가평읍 1")).toBe("경기도 가평군");
    // 목록으로 확인되지 않는 '구'로 끝나는 토큰은 지역으로 쓰지 않는다.
    expect(regionLabelFromLegacyAddress("경기도 성남시 지하출입구 3")).toBe("경기도 성남시");
    expect(regionLabelFromLegacyAddress("경기도 수원시 지하출입구 3")).toBe("경기도 수원시");
    expect(regionLabelFromLegacyAddress("서울특별시 테헤란로 1")).toBe("서울특별시");
    expect(regionLabelFromLegacyAddress("서울특별시 가짜구 1")).toBe("서울특별시");
    expect(regionLabelFromLegacyAddress("서울 성북구 정릉로 77")).toBe("서울특별시 성북구");
    expect(regionLabelFromLegacyAddress("전라북도 전주시 완산구 1")).toBe(
      "전북특별자치도 전주시 완산구",
    );
    expect(regionLabelFromLegacyAddress("세종특별자치시 한누리대로 1")).toBe("세종특별자치시");
    expect(regionLabelFromLegacyAddress("지하출입구 1")).toBeUndefined();
    expect(regionLabelFromLegacyAddress("constructor 1")).toBeUndefined();
    expect(regionLabelFromLegacyAddress("종로 1번지")).toBeUndefined();
    expect(regionLabelFromLegacyAddress("")).toBeUndefined();
    expect(regionLabelFromLegacyAddress(undefined)).toBeUndefined();
    expect(maskedLicenseFromLegacy("11290-2025-00007")).toBe("*****-****-*0007");
    expect(maskedLicenseFromLegacy("12345")).toBeUndefined();
    expect(maskedLicenseFromLegacy(undefined)).toBeUndefined();
  });

  it("이전 서버에서 상호·등록관청·유형이 같은 두 사무소도 지역과 마스킹 번호로 구분되고 원본은 남지 않는다", async () => {
    const legacyItem = (officeId: number, address: string, license: string) => ({
      officeId,
      name: "같은이름사무소",
      entityType: "INDIVIDUAL",
      registrationAuthority: "서울특별시",
      realEstateLicenseNumber: license,
      address,
    });
    server.use(
      http.get("/api/offices/suggest", () => mockErrors.notFound()),
      http.get("/api/offices/search", () =>
        HttpResponse.json({
          items: [
            legacyItem(31, "서울특별시 성북구 정릉로 77", "11290-2025-00011"),
            legacyItem(32, "서울특별시 강북구 도봉로 5", "11305-2024-00022"),
          ],
          page: 0,
          size: 25,
          totalElements: 2,
        }),
      ),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(screen.getByLabelText("지역 (시·군·구)"), "서울");
    await user.click(input);
    await user.type(input, "같은이름");
    const options = await screen.findAllByRole("option", { name: /같은이름사무소/ });
    expect(options).toHaveLength(2);
    expect(options[0]?.textContent).toContain("서울특별시 성북구");
    expect(options[0]?.textContent).toContain("*****-****-*0011");
    expect(options[1]?.textContent).toContain("서울특별시 강북구");
    expect(options[1]?.textContent).toContain("*****-****-*0022");
    for (const option of options) {
      expect(option.textContent).not.toContain("정릉로");
      expect(option.textContent).not.toContain("11290-2025-00011");
    }
    await user.click(screen.getByRole("option", { name: /강북구/ }));
    await user.click(await screen.findByRole("button", { name: "같은이름사무소 참여 신청" }));
    const stored = window.sessionStorage.getItem("sairo.office.join-target") ?? "";
    expect(stored).toContain("강북구");
    expect(stored).toContain("*****-****-*0022");
    expect(stored).not.toContain("도봉로");
    expect(stored).not.toContain("11305-2024-00022");
  });

  it("주소의 상세 위치가 '구'로 끝나도 지역으로 보이거나 저장되지 않는다(자동완성·수동 결과·세션)", async () => {
    server.use(
      http.get("/api/offices/suggest", () => mockErrors.notFound()),
      http.get("/api/offices/search", () =>
        HttpResponse.json({
          items: [
            {
              officeId: 41,
              name: "출입구사무소",
              entityType: "INDIVIDUAL",
              registrationAuthority: "경기도 성남시",
              realEstateLicenseNumber: "41130-2025-00033",
              address: "경기도 성남시 지하출입구 3",
            },
          ],
          page: 0,
          size: 25,
          totalElements: 1,
        }),
      ),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(screen.getByLabelText("지역 (시·군·구)"), "성남");
    await user.keyboard("{Escape}");
    await user.type(input, "출입구");
    const option = await screen.findByRole("option", { name: /출입구사무소/ });
    expect(option.textContent).toContain("경기도 성남시");
    expect(option.textContent).toContain("*****-****-*0033");
    expect(option.textContent).not.toContain("지하출입구");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "검색" }));
    const apply = await screen.findByRole("button", { name: "출입구사무소 참여 신청" });
    expect(document.body.textContent).not.toContain("지하출입구");
    await user.click(apply);
    const stored = window.sessionStorage.getItem("sairo.office.join-target") ?? "";
    expect(stored).toContain("경기도 성남시");
    expect(stored).not.toContain("지하출입구");
    expect(stored).not.toContain("41130-2025-00033");
  });

  it("새 서버의 regionLabel·번호·관청명도 확인된 값만 남기고 나머지는 버린다", () => {
    const base = {
      officeId: 1,
      name: "사무소",
      entityType: "INDIVIDUAL" as const,
      registrationAuthority: "서울특별시 성북구",
    };
    const parse = (extra: Record<string, unknown>) =>
      OfficeSearchItemSchema.parse({ ...base, ...extra });
    expect(parse({ regionLabel: "경기도 성남시 지하출입구 3" }).regionLabel).toBe("경기도 성남시");
    expect(parse({ regionLabel: "서울특별시 성북구" }).regionLabel).toBe("서울특별시 성북구");
    expect(parse({ regionLabel: "경기도 수원시 영통구" }).regionLabel).toBe("경기도 수원시 영통구");
    // 시·도 없는 라벨은 목록으로 확인되는 시·군·구까지만 입력한 그대로 쓰고 시·도를 덧붙이지 않는다.
    expect(parse({ regionLabel: "성남시 분당구" }).regionLabel).toBe("성남시 분당구");
    expect(parse({ regionLabel: "성남시 분당구 지하출입구 3" }).regionLabel).toBe("성남시 분당구");
    expect(parse({ regionLabel: "성남시 지하출입구" }).regionLabel).toBe("성남시");
    expect(parse({ regionLabel: "성북구" }).regionLabel).toBe("성북구");
    expect(parse({ regionLabel: "중구 지하출입구" }).regionLabel).toBe("중구");
    expect(parse({ regionLabel: "지하출입구" }).regionLabel).toBeNull();
    expect(parse({ regionLabel: "constructor" }).regionLabel).toBeNull();
    expect(parse({ regionLabel: "정릉로 77 지하출입구" }).regionLabel).toBeNull();
    // 이전 서버 address 경로는 시·도가 있어야 인정한다.
    expect(parse({ address: "성북구 정릉로 77" }).regionLabel).toBeNull();
    expect(parse({ address: "서울특별시 성북구 정릉로 77" }).regionLabel).toBe("서울특별시 성북구");
    expect(parse({ regionLabel: null }).regionLabel).toBeNull();
    expect(parse({ licenseNumberMasked: "*****-****-*0007" }).licenseNumberMasked).toBe(
      "*****-****-*0007",
    );
    // 마스킹 형식이 아니거나 별표가 없는 값(전체 번호 포함)은 표시하지 않는다.
    expect(parse({ licenseNumberMasked: "11290-2025-00007" }).licenseNumberMasked).toBeNull();
    expect(parse({ licenseNumberMasked: "홍길동 010-1111-2222" }).licenseNumberMasked).toBeNull();
    expect(parse({ licenseNumberMasked: "*".repeat(30) }).licenseNumberMasked).toBeNull();
    expect(parse({ registrationAuthority: "가".repeat(200) }).registrationAuthority).toHaveLength(
      50,
    );
  });

  it("새 서버 regionLabel에 상세 위치가 섞여 와도 자동완성·수동 결과·세션 저장에는 확인된 지역만 쓴다", async () => {
    const item = {
      officeId: 51,
      name: "신서버사무소",
      entityType: "INDIVIDUAL",
      registrationAuthority: "경기도 성남시",
      regionLabel: "경기도 성남시 지하출입구 3",
      licenseNumberMasked: "11290-2025-00044",
    };
    server.use(
      http.get("/api/offices/suggest", () => HttpResponse.json([item])),
      http.get("/api/offices/search", () =>
        HttpResponse.json({ items: [item], page: 0, size: 25, totalElements: 1 }),
      ),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(screen.getByLabelText("지역 (시·군·구)"), "성남");
    await user.keyboard("{Escape}");
    await user.type(input, "신서버");
    const option = await screen.findByRole("option", { name: /신서버사무소/ });
    expect(option.textContent).toContain("경기도 성남시");
    expect(option.textContent).not.toContain("지하출입구");
    expect(option.textContent).not.toContain("11290-2025-00044");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "검색" }));
    const apply = await screen.findByRole("button", { name: "신서버사무소 참여 신청" });
    expect(document.body.textContent).not.toContain("지하출입구");
    await user.click(apply);
    const stored = window.sessionStorage.getItem("sairo.office.join-target") ?? "";
    expect(stored).toContain("경기도 성남시");
    expect(stored).not.toContain("지하출입구");
    expect(stored).not.toContain("11290-2025-00044");
  });

  it("시·도 없는 새 서버 regionLabel은 구분 정보로 유지되고 상세 위치만 잘린다(화면·세션)", async () => {
    const item = {
      officeId: 52,
      name: "분당사무소",
      entityType: "INDIVIDUAL",
      registrationAuthority: "경기도 성남시 분당구",
      regionLabel: "성남시 분당구 지하출입구",
      licenseNumberMasked: "*****-****-*0055",
    };
    server.use(
      http.get("/api/offices/suggest", () => HttpResponse.json([item])),
      http.get("/api/offices/search", () =>
        HttpResponse.json({ items: [item], page: 0, size: 25, totalElements: 1 }),
      ),
    );
    const user = userEvent.setup();
    const input = await openNameSearch(user);
    await user.type(input, "분당");
    const option = await screen.findByRole("option", { name: /분당사무소/ });
    expect(option.textContent).toContain("성남시 분당구");
    expect(option.textContent).not.toContain("지하출입구");
    await user.click(option);
    await user.click(await screen.findByRole("button", { name: "분당사무소 참여 신청" }));
    const stored = window.sessionStorage.getItem("sairo.office.join-target") ?? "";
    expect(stored).toContain("성남시 분당구");
    expect(stored).not.toContain("지하출입구");
  });

  async function manualSearchA(user: ReturnType<typeof userEvent.setup>) {
    const input = await openNameSearch(user);
    await user.type(screen.getByLabelText("지역 (시·군·구)"), "성북구");
    await user.type(input, "땡땡");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "검색" }));
    await screen.findByRole("button", { name: "땡땡사무소 참여 신청" });
    return input;
  }

  it("수동 검색 A 뒤 자동완성으로 B를 고르고 조건을 바꾸어도 A의 결과나 신청 버튼이 되살아나지 않는다", async () => {
    const user = userEvent.setup();
    const input = await manualSearchA(user);
    // 조건을 바꾸는 순간 A의 결과는 사라진다.
    await user.clear(input);
    expect(screen.queryByRole("button", { name: "땡땡사무소 참여 신청" })).toBeNull();
    await user.clear(screen.getByLabelText("지역 (시·군·구)"));
    await user.click(input);
    await user.type(input, "한강");
    await user.click(await screen.findByRole("option", { name: /한강공인중개사사무소/ }));
    expect(await screen.findByRole("region", { name: "선택한 사무소" })).not.toBeNull();
    // 이름을 바꾸면 B 선택만이 아니라 A의 결과도 돌아오지 않는다.
    await user.type(input, "x");
    expect(screen.queryByRole("region", { name: "선택한 사무소" })).toBeNull();
    expect(screen.queryByRole("button", { name: "땡땡사무소 참여 신청" })).toBeNull();
    expect(screen.queryByRole("button", { name: "한강공인중개사사무소 참여 신청" })).toBeNull();
  });

  it("B를 고른 뒤 '다시 선택'이나 검색 방식 전환을 해도 A의 신청 버튼이 되살아나지 않는다", async () => {
    const user = userEvent.setup();
    const input = await manualSearchA(user);
    await user.clear(screen.getByLabelText("지역 (시·군·구)"));
    await user.clear(input);
    await user.type(input, "한강");
    await user.click(await screen.findByRole("option", { name: /한강공인중개사사무소/ }));
    await user.click(await screen.findByRole("button", { name: "다시 선택" }));
    expect(screen.queryByRole("button", { name: "땡땡사무소 참여 신청" })).toBeNull();
    await user.type(input, "한강");
    await user.click(await screen.findByRole("option", { name: /한강공인중개사사무소/ }));
    await user.click(screen.getByRole("radio", { name: "사업자등록번호" }));
    expect(screen.queryByRole("region", { name: "선택한 사무소" })).toBeNull();
    expect(screen.queryByRole("button", { name: /참여 신청/ })).toBeNull();
    await user.click(screen.getByRole("radio", { name: "사무소명과 지역" }));
    expect(screen.queryByRole("button", { name: /참여 신청/ })).toBeNull();
  });

  it("검색 후 사업자등록번호를 고치면 이전 결과의 신청 버튼이 사라지고 다시 검색해야 보인다", async () => {
    const user = userEvent.setup();
    renderOffice(<OfficeSearchScreen />);
    await user.type(screen.getByLabelText("사업자등록번호"), "1234567890");
    await user.click(screen.getByRole("button", { name: "검색" }));
    await screen.findByRole("button", { name: "땡땡사무소 참여 신청" });
    await user.type(screen.getByLabelText("사업자등록번호"), "1");
    expect(screen.queryByRole("button", { name: "땡땡사무소 참여 신청" })).toBeNull();
  });
});

describe("대표 사무소 등록의 등록관청 선택과 같은 이름 안내", () => {
  async function toDetailsStep(user: ReturnType<typeof userEvent.setup>) {
    renderOffice(<OfficeRegistrationForm />);
    await user.type(screen.getByLabelText(/^중개사무소 사업자등록번호/), "1234567890");
    await user.type(screen.getByLabelText(/^중개사무소 개설등록번호/), "11110-2026-00002");
  }

  it("등록관청은 지역에서 골라 구청·시청 이름을 채우고 직접 고칠 수 있다", async () => {
    const user = userEvent.setup();
    await toDetailsStep(user);
    const authority = screen.getByRole("combobox", { name: "중개사무소 등록관청" });
    await user.type(authority, "성북");
    await user.click(await screen.findByRole("option", { name: /서울특별시 성북구/ }));
    expect((authority as HTMLInputElement).value).toBe("서울특별시 성북구");
    await user.type(authority, " 정릉동 출장소");
    expect((authority as HTMLInputElement).value).toBe("서울특별시 성북구 정릉동 출장소");
  });

  it("등록 중 입력한 이름의 사무소가 이미 있으면 알려 주되 등록을 막지는 않는다", async () => {
    const user = userEvent.setup();
    await toDetailsStep(user);
    await user.type(screen.getByLabelText(/^중개사무소 등록관청/), "서울특별시 종로구");
    await user.click(screen.getByRole("button", { name: "다음" }));
    await user.type(await screen.findByLabelText(/^사무소명/), "땡땡");
    const notice = await screen.findByText(/이미 등록된 사무소일 수 있습니다/);
    expect(notice).not.toBeNull();
    expect(screen.getByRole("link", { name: "기존 사무소 참여하기" }).getAttribute("href")).toBe(
      "/office/join",
    );
    // 안내가 있어도 입력 칸과 제출은 그대로 쓸 수 있다.
    expect(screen.getByLabelText(/^사무소 대표자명/)).not.toBeNull();
  });

  it("같은 이름 조회가 실패해도 등록 입력을 방해하지 않는다", async () => {
    setMockOfficeState({ searchFailure: "server-error" });
    const user = userEvent.setup();
    await toDetailsStep(user);
    await user.type(screen.getByLabelText(/^중개사무소 등록관청/), "서울특별시 종로구");
    await user.click(screen.getByRole("button", { name: "다음" }));
    await user.type(await screen.findByLabelText(/^사무소명/), "땡땡");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(screen.queryByText(/이미 등록된 사무소일 수 있습니다/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
