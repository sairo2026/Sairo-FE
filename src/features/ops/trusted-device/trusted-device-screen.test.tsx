// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  markMockStepUp,
  resetMockOpsSession,
  setMockTrustedDevices,
} from "@/mocks/handlers/ops-session";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { OpsSessionProvider } from "../model/ops-session";
import { readTrustedDeviceHint, writeTrustedDeviceHint } from "./trusted-device-api";
import { TrustedDeviceScreen } from "./trusted-device-screen";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace, back: vi.fn() }),
  usePathname: () => "/ops/security",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
beforeEach(() => {
  window.localStorage.clear();
  replace.mockClear();
  // 모의 서버의 기능 기본값은 꺼짐이다. 이 파일의 시험은 켠 상태에서 시작한다.
  setMockTrustedDevices({ enabled: true });
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOpsSession();
});
afterAll(() => stopServer());

const device = (id: string, label: string) => ({
  id,
  label,
  createdAt: "2026-12-01T09:00:00+09:00",
  lastActiveAt: "2026-12-05T09:00:00+09:00",
  expiresAt: "2027-03-01T09:00:00+09:00",
});

function renderScreen(flag: boolean | "missing" = true) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <OpsSessionProvider
        value={{
          operatorId: 1,
          name: "운영 김사이",
          roles: [],
          trustedDeviceEnabled: flag === "missing" ? undefined : flag,
        }}
      >
        <TrustedDeviceScreen />
      </OpsSessionProvider>
    </QueryClientProvider>,
  );
}

describe("신뢰 기기 화면", () => {
  it("운영자 정보의 기능 표시가 꺼짐이면 요청 없이 안내만 보이고 등록 양식은 없다", async () => {
    let requests = 0;
    server.use(
      http.all("/api/ops/auth/trusted-devices", () => {
        requests += 1;
        return HttpResponse.json([]);
      }),
    );
    renderScreen(false);
    expect(await screen.findByText(/아직 열려 있지 않습니다/)).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(requests).toBe(0);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "이 기기 신뢰하기" })).toBeNull();
    expect(screen.queryByRole("button", { name: "모든 기기 신뢰 해제" })).toBeNull();
  });

  it("기능 표시가 없는 서버(필드 없음)도 꺼짐으로 보고 요청하지 않는다", async () => {
    let requests = 0;
    server.use(
      http.all("/api/ops/auth/trusted-devices", () => {
        requests += 1;
        return HttpResponse.json([]);
      }),
    );
    renderScreen("missing");
    expect(await screen.findByText(/아직 열려 있지 않습니다/)).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(requests).toBe(0);
  });

  it("켜짐 표시인데 서버가 404를 돌려주면 오류 없이 같은 안내만 보인다", async () => {
    setMockTrustedDevices({ enabled: false });
    renderScreen();
    expect(await screen.findByText(/아직 열려 있지 않습니다/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "이 기기 신뢰하기" })).toBeNull();
  });

  it("설명의 기간은 한곳의 정책 값에서 가져온다", async () => {
    renderScreen();
    await screen.findByText("등록된 신뢰 기기가 없습니다.");
    expect(
      screen.getByText(/30일 동안 사용하지 않거나 등록 후 90일이 지나면 다시 로그인해야 합니다/),
    ).toBeTruthy();
  });

  it("기기 이름을 비우면 요청 없이 안내하고, 이름을 쓰면 등록한 뒤 이 기기로 표시한다", async () => {
    markMockStepUp();
    const user = userEvent.setup();
    renderScreen();
    await screen.findByText("등록된 신뢰 기기가 없습니다.");

    await user.click(screen.getByRole("button", { name: "이 기기 신뢰하기" }));
    expect(await screen.findByText("기기 이름을 입력해 주세요.")).toBeTruthy();
    expect(readTrustedDeviceHint()).toBeNull();

    await user.type(screen.getByLabelText(/기기 이름/), "사무실 PC");
    await user.click(screen.getByRole("button", { name: "이 기기 신뢰하기" }));

    const row = (await screen.findByText("사무실 PC")).closest("tr");
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText("이 기기")).toBeTruthy();
    expect(screen.getByText("이 기기를 신뢰 기기로 등록했습니다.")).toBeTruthy();
    expect(readTrustedDeviceHint()).toBe(1);
    // 이미 이 기기가 등록되었으므로 서버가 거절하는 두 번째 등록 양식은 숨긴다.
    expect(screen.queryByRole("button", { name: "이 기기 신뢰하기" })).toBeNull();
  });

  it("다른 기기를 해제해도 로그아웃하지 않고 목록만 갱신한다", async () => {
    setMockTrustedDevices({ devices: [device("a", "집 노트북"), device("b", "사무실 PC")] });
    const user = userEvent.setup();
    renderScreen();
    await screen.findByText("집 노트북");

    await user.click(screen.getByRole("button", { name: "집 노트북 신뢰 해제" }));
    await user.click(await screen.findByRole("button", { name: "해제" }));

    await waitFor(() => expect(screen.queryByText("집 노트북")).toBeNull());
    expect(screen.getByText("사무실 PC")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it("세션을 끝내는 해제 직후에는 목록을 다시 읽어 만료로 보이게 하지 않는다", async () => {
    setMockTrustedDevices({ devices: [device("a", "사무실 PC")], currentId: "a" });
    writeTrustedDeviceHint(1);
    let listReads = 0;
    server.use(
      http.get("/api/ops/auth/trusted-devices", () => {
        listReads += 1;
        return HttpResponse.json([{ ...device("a", "사무실 PC"), current: true }]);
      }),
    );
    const user = userEvent.setup();
    renderScreen();
    await screen.findByText("사무실 PC");
    expect(listReads).toBe(1);

    await user.click(screen.getByRole("button", { name: "사무실 PC 신뢰 해제" }));
    await user.click(await screen.findByRole("button", { name: "해제" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/ops/login"));
    expect(listReads).toBe(1);
  });

  it("지금 쓰는 기기를 해제하면 로그인 화면으로 보내고 표시를 지운다", async () => {
    setMockTrustedDevices({ devices: [device("a", "사무실 PC")], currentId: "a" });
    writeTrustedDeviceHint(1);
    const user = userEvent.setup();
    renderScreen();
    await screen.findByText("사무실 PC");

    await user.click(screen.getByRole("button", { name: "사무실 PC 신뢰 해제" }));
    expect(await screen.findByText(/해제하면 바로 로그아웃됩니다/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "해제" }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/ops/login"));
    expect(readTrustedDeviceHint()).toBeNull();
  });

  it("모든 기기를 해제하면 로그인 화면으로 보낸다", async () => {
    setMockTrustedDevices({ devices: [device("a", "집 노트북")] });
    const user = userEvent.setup();
    renderScreen();
    await screen.findByText("집 노트북");

    await user.click(screen.getByRole("button", { name: "모든 기기 신뢰 해제" }));
    await user.click(await screen.findByRole("button", { name: "해제" }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/ops/login"));
  });

  it("서버가 등록을 거절하면 사유를 알리고 표시를 남기지 않는다", async () => {
    markMockStepUp();
    setMockTrustedDevices({
      devices: Array.from({ length: 10 }, (_, i) => device(`d${i}`, `기기 ${i}`)),
    });
    const user = userEvent.setup();
    renderScreen();
    await screen.findByText("기기 0");

    await user.type(screen.getByLabelText(/기기 이름/), "열한 번째");
    await user.click(screen.getByRole("button", { name: "이 기기 신뢰하기" }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(readTrustedDeviceHint()).toBeNull();
  });
});
