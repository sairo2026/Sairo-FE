// @vitest-environment jsdom
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { operatorQueryKey } from "@/features/auth/hooks/use-auth-context";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import {
  MOCK_OTP_CODE,
  resetMockOpsSession,
  setMockOperator,
  setMockTrustedDevices,
} from "@/mocks/handlers/ops-session";
import { server, startMockServer } from "@/mocks/server";
import { setStepUpHandler } from "@/shared/api/auth-events";
import { readTrustedDeviceHint } from "../../trusted-device/trusted-device-api";
import { renderPublicScreen } from "../../home/testing/render-ops-screen";
import { OpsMfaScreen } from "./ops-mfa-screen";

const replace = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace, back: vi.fn() }),
  usePathname: () => "/ops/mfa",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
const stepUpHandler = vi.fn(async () => true);
beforeEach(() => {
  window.localStorage.clear();
  setMockOperator(null);
  stepUpHandler.mockClear();
  setStepUpHandler(stepUpHandler);
});
afterEach(() => {
  cleanup();
  setStepUpHandler(null);
  server.events.removeAllListeners();
  server.resetHandlers();
  resetMockOpsSession();
  replace.mockClear();
});
afterAll(() => stopServer());

async function verifyCode() {
  const view = renderPublicScreen(<OpsMfaScreen />);
  await userEvent.type(screen.getByLabelText("확인 코드"), MOCK_OTP_CODE);
  await userEvent.click(screen.getByRole("button", { name: "확인" }));
  return view;
}

/** 목록·등록 요청 횟수를 세면서 모의 서버의 동작은 그대로 둔다. */
function countDeviceRequests() {
  const counts = { list: 0, enroll: 0 };
  server.events.on("request:start", ({ request }) => {
    const url = new URL(request.url);
    if (url.pathname !== "/api/ops/auth/trusted-devices") return;
    if (request.method === "GET") counts.list += 1;
    if (request.method === "POST") counts.enroll += 1;
  });
  return counts;
}

describe("2차 인증 직후 신뢰 기기 선택", () => {
  it("기능이 꺼져 있으면 아무것도 묻지 않고 바로 운영 홈으로 들어간다", async () => {
    const counts = countDeviceRequests();
    const { queryClient } = await verifyCode();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/ops"));
    expect(screen.queryByText("이 기기를 신뢰할까요?")).toBeNull();
    expect(counts).toEqual({ list: 0, enroll: 0 });
    expect(queryClient.getQueryData(operatorQueryKey)).toMatchObject({
      name: "운영 김사이",
      trustedDeviceEnabled: false,
    });
    expect(stepUpHandler).not.toHaveBeenCalled();
  });

  it("기능이 켜져 있으면 기간과 주의 사항을 알리고 홈으로 들어가기 전에 먼저 묻는다", async () => {
    setMockTrustedDevices({ enabled: true });
    await verifyCode();
    expect(await screen.findByText("이 기기를 신뢰할까요?")).toBeTruthy();
    expect(screen.getByText(/30일 동안 사용하지 않거나 등록 후 90일이 지나기 전까지/)).toBeTruthy();
    expect(
      screen.getByText(/중요한 처리는 이 기기에서도 확인 코드를 다시 요구합니다/),
    ).toBeTruthy();
    expect((screen.getByLabelText(/기기 이름/) as HTMLInputElement).value.length).toBeGreaterThan(
      0,
    );
    expect(replace).not.toHaveBeenCalled();
  });

  it("신뢰를 선택하면 재인증 창 없이 등록하고 표시를 남긴 뒤 운영 홈으로 들어간다", async () => {
    setMockTrustedDevices({ enabled: true });
    const counts = countDeviceRequests();
    await verifyCode();
    const input = await screen.findByLabelText(/기기 이름/);
    await userEvent.clear(input);
    await userEvent.type(input, "사무실 PC");
    await userEvent.click(screen.getByRole("button", { name: "이 기기 신뢰하고 계속" }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/ops"));
    expect(counts.enroll).toBe(1);
    expect(readTrustedDeviceHint()).toBe(1);
    expect(stepUpHandler).not.toHaveBeenCalled();
  });

  it("이번만 로그인을 고르면 등록 요청 없이 운영 홈으로 들어가고 표시를 남기지 않는다", async () => {
    setMockTrustedDevices({ enabled: true });
    const counts = countDeviceRequests();
    await verifyCode();
    await userEvent.click(await screen.findByRole("button", { name: "이번만 로그인하고 계속" }));
    expect(replace).toHaveBeenCalledWith("/ops");
    expect(counts.enroll).toBe(0);
    expect(readTrustedDeviceHint()).toBeNull();
  });

  it("이름을 비우면 요청 없이 안내하고 너무 길면 글자 수를 알린다", async () => {
    setMockTrustedDevices({ enabled: true });
    const counts = countDeviceRequests();
    await verifyCode();
    const input = await screen.findByLabelText(/기기 이름/);
    await userEvent.clear(input);
    await userEvent.click(screen.getByRole("button", { name: "이 기기 신뢰하고 계속" }));
    expect(await screen.findByText("기기 이름을 입력해 주세요.")).toBeTruthy();
    await userEvent.type(input, "가".repeat(81));
    await userEvent.click(screen.getByRole("button", { name: "이 기기 신뢰하고 계속" }));
    expect(await screen.findByText("기기 이름은 80자 이하로 입력해 주세요.")).toBeTruthy();
    expect(counts.enroll).toBe(0);
  });

  it("한도나 중복으로 거절돼도 로그인은 막지 않고 이번만 로그인으로 이어 갈 수 있다", async () => {
    setMockTrustedDevices({
      enabled: true,
      devices: Array.from({ length: 10 }, (_, index) => ({
        id: `d${index}`,
        label: `기기 ${index}`,
        createdAt: "2026-12-01T09:00:00+09:00",
        lastActiveAt: "2026-12-05T09:00:00+09:00",
        expiresAt: "2027-03-01T09:00:00+09:00",
      })),
    });
    await verifyCode();
    await userEvent.click(await screen.findByRole("button", { name: "이 기기 신뢰하고 계속" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("10대");
    expect(replace).not.toHaveBeenCalled();
    expect(readTrustedDeviceHint()).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "이번만 로그인하고 계속" }));
    expect(replace).toHaveBeenCalledWith("/ops");
  });

  it("확인 시간이 지나 재인증이 필요하다는 응답이면 코드를 다시 묻지 않고 안내만 한다", async () => {
    setMockTrustedDevices({ enabled: true });
    server.use(http.post("/api/ops/auth/trusted-devices", () => mockErrors.stepUpRequired()));
    await verifyCode();
    await userEvent.click(await screen.findByRole("button", { name: "이 기기 신뢰하고 계속" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("확인 시간이 지나 등록하지 못했습니다");
    expect(stepUpHandler).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("그 사이 기능이 꺼져 서버가 404를 돌려주면 안내 없이 운영 홈으로 들어간다", async () => {
    setMockTrustedDevices({ enabled: true });
    server.use(
      http.post("/api/ops/auth/trusted-devices", () =>
        errorResponse(404, "RESOURCE_NOT_FOUND", "대상을 찾을 수 없습니다."),
      ),
    );
    await verifyCode();
    await userEvent.click(await screen.findByRole("button", { name: "이 기기 신뢰하고 계속" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/ops"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("이미 이 기기가 신뢰 기기로 등록돼 있으면 다시 묻지 않고 표시만 맞춘다", async () => {
    setMockTrustedDevices({
      enabled: true,
      devices: [
        {
          id: "a",
          label: "사무실 PC",
          createdAt: "2026-12-01T09:00:00+09:00",
          lastActiveAt: "2026-12-05T09:00:00+09:00",
          expiresAt: "2027-03-01T09:00:00+09:00",
        },
      ],
      currentId: "a",
    });
    await verifyCode();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/ops"));
    expect(screen.queryByText("이 기기를 신뢰할까요?")).toBeNull();
    expect(readTrustedDeviceHint()).toBe(1);
  });

  it("운영자 정보를 다시 읽지 못해도 로그인은 막지 않고 홈이 새로 읽도록 표시한다", async () => {
    server.use(http.get("/api/ops/me", () => mockErrors.server()));
    const { queryClient } = await verifyCode();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/ops"));
    expect(screen.queryByText("이 기기를 신뢰할까요?")).toBeNull();
    expect(queryClient.getQueryState(operatorQueryKey)?.isInvalidated).toBe(true);
  });

  it("목록을 읽지 못해도 묻지 않고 로그인을 이어 간다", async () => {
    setMockTrustedDevices({ enabled: true });
    server.use(http.get("/api/ops/auth/trusted-devices", () => HttpResponse.error()));
    await verifyCode();
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/ops"));
    expect(screen.queryByText("이 기기를 신뢰할까요?")).toBeNull();
  });
});
