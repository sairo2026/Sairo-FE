// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { guestLinkHttp as http } from "@/mocks/guest-link-http";
import { MOCK_PRIMARY_TOKEN, resetMockApproverState } from "@/mocks/handlers/visit-approver";
import { MOCK_CUSTOMER_TOKEN, resetMockVisitFollowState } from "@/mocks/handlers/visit-follow";
import {
  MOCK_REQUIRED_CUSTOMER_CONSENT as REQUIRED,
  resetMockGuestConsent,
  setMockGuestConsent,
} from "@/mocks/handlers/visit-guest-consent";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { ApproverLinkScreen } from "./approver-link-screen";
import { CustomerLinkScreen } from "./customer-link-screen";

/**
 * 필수 동의 박스. 서버가 필수 동의 목적을 내려 줄 때만 나타나고, 체크 전에는 저장·제출이 막힌다.
 * 가정: 목적 코드·제출 필드 이름은 BE 스키마 확정 전의 값이며 api/required-consent.api.ts 한 곳에서 바꾼다.
 */
let stopServer: () => void;
const RECORDED = "2026-11-09T09:00:00+09:00";
const ABOVE_SUBMIT = "제출하면 위 안내를 확인한 것으로 처리됩니다.";

beforeAll(() => {
  stopServer = startMockServer();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-10T00:00:00+09:00"));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  server.resetHandlers();
  resetMockVisitFollowState();
  resetMockGuestConsent();
  resetMockApproverState();
});

afterAll(() => stopServer());

function renderCustomer() {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />
    </QueryClientProvider>,
  );
}

function renderApprover() {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />
    </QueryClientProvider>,
  );
}

function captureCustomerSubmit() {
  const bodies: Record<string, unknown>[] = [];
  server.use(
    http.post("*/api/public/customer-visit-links/:token/available-times", async ({ request }) => {
      bodies.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json({ coordinationId: 801, responseVersion: 1, submittedAt: RECORDED });
    }),
  );
  return bodies;
}

async function pickTime(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "11월 19일 (목)" }));
  await user.click(screen.getByRole("button", { name: "10:00" }));
}

function isDisabled(button: HTMLElement) {
  return (button as HTMLButtonElement).disabled || button.getAttribute("aria-disabled") === "true";
}

describe("고객 링크 필수 동의", () => {
  it("서버가 필수 동의를 받지 않으면 박스가 없고 제출 본문도 그대로다", async () => {
    const bodies = captureCustomerSubmit();
    const user = userEvent.setup();
    renderCustomer();
    await pickTime(user);
    expect(screen.queryByRole("region", { name: "개인정보 수집·이용 동의" })).toBeNull();
    expect(screen.getByText(ABOVE_SUBMIT)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    await screen.findByText("가능한 시간을 제출했습니다.");
    expect(Object.keys(bodies[0] ?? {}).sort()).toEqual(["acknowledgedNoticeVersion", "timeSlots"]);
  });

  it("서버 문구를 미리 체크하지 않고 보여 주며 체크 전에는 제출할 수 없고 체크하면 문구 버전을 함께 보낸다", async () => {
    setMockGuestConsent({ required: { state: "NOT_CONSENTED", recordedAt: null } });
    const bodies = captureCustomerSubmit();
    const user = userEvent.setup();
    renderCustomer();
    const box = await screen.findByRole("region", { name: "개인정보 수집·이용 동의" });
    const checkbox = within(box).getByRole("checkbox");
    expect((checkbox as HTMLInputElement).checked).toBe(false);
    expect(
      within(box).getByText(/방문 일정 조율을 위해 개인정보를 수집·이용하는 데 동의합니다/),
    ).not.toBeNull();
    // 동의 체크가 생기면 "안내를 확인한 것으로 처리" 문구는 두지 않는다.
    expect(screen.queryByText(ABOVE_SUBMIT)).toBeNull();
    await pickTime(user);
    const submit = screen.getByRole("button", { name: "가능한 시간 제출" });
    expect(isDisabled(submit)).toBe(true);
    await user.click(submit);
    expect(bodies).toHaveLength(0);
    await user.click(checkbox);
    expect(isDisabled(submit)).toBe(false);
    await user.click(submit);
    await screen.findByText("가능한 시간을 제출했습니다.");
    expect(bodies[0]).toMatchObject({
      acknowledgedNoticeVersion: expect.any(String),
      requiredConsentCopyVersion: REQUIRED.version,
    });
  });

  it("문구 버전이 바뀌어 다시 동의가 필요하면 안내하고 체크해야 제출한다", async () => {
    setMockGuestConsent({ required: { state: "RECONSENT_REQUIRED", recordedAt: RECORDED } });
    const user = userEvent.setup();
    renderCustomer();
    const box = await screen.findByRole("region", { name: "개인정보 수집·이용 동의" });
    expect(within(box).getByText("동의 문구가 바뀌어 다시 동의가 필요합니다.")).not.toBeNull();
    await pickTime(user);
    expect(isDisabled(screen.getByRole("button", { name: "가능한 시간 제출" }))).toBe(true);
  });

  it("이미 동의가 유효하면 다시 체크를 요구하지 않고 철회하면 다시 동의해야 제출한다", async () => {
    setMockGuestConsent({ required: { state: "CONSENTED", recordedAt: RECORDED } });
    const user = userEvent.setup();
    renderCustomer();
    const box = await screen.findByRole("region", { name: "개인정보 수집·이용 동의" });
    expect(within(box).queryByRole("checkbox")).toBeNull();
    expect(within(box).getByText(/동의함 · 마지막 기록/)).not.toBeNull();
    await pickTime(user);
    expect(isDisabled(screen.getByRole("button", { name: "가능한 시간 제출" }))).toBe(false);
    await user.click(within(box).getByRole("button", { name: "동의 철회" }));
    await waitFor(() => expect(within(box).getByRole("checkbox")).not.toBeNull());
    expect(isDisabled(screen.getByRole("button", { name: "가능한 시간 제출" }))).toBe(true);
  });

  it("동의 안내를 불러오지 못하면 제출을 막고 다시 시도하면 풀린다", async () => {
    let fail = true;
    server.use(
      http.get("*/api/public/customer-visit-links/:token/consents", () => {
        if (fail) return mockErrors.server();
        return HttpResponse.json({
          enabled: true,
          customerEmailGateEnforced: false,
          noticeVersion: "x",
          purposes: [],
        });
      }),
    );
    const user = userEvent.setup();
    renderCustomer();
    expect(
      await screen.findByText(/동의 안내를 불러오지 못해 지금은 제출할 수 없습니다/),
    ).not.toBeNull();
    await pickTime(user);
    expect(isDisabled(screen.getByRole("button", { name: "가능한 시간 제출" }))).toBe(true);
    fail = false;
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    await waitFor(() =>
      expect(isDisabled(screen.getByRole("button", { name: "가능한 시간 제출" }))).toBe(false),
    );
  });

  it("서버가 동의 문제로 제출을 거절하면 동의 상태를 다시 읽고 안내한다", async () => {
    setMockGuestConsent({ required: { state: "NOT_CONSENTED", recordedAt: null } });
    server.use(
      http.post("*/api/public/customer-visit-links/:token/available-times", () =>
        errorResponse(403, "GUEST_CONSENT_REQUIRED", "동의가 필요합니다."),
      ),
    );
    const user = userEvent.setup();
    renderCustomer();
    const box = await screen.findByRole("region", { name: "개인정보 수집·이용 동의" });
    await pickTime(user);
    await user.click(within(box).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    expect(await screen.findByText(/동의가 확인되지 않아 제출하지 못했습니다/)).not.toBeNull();
  });
});

describe("승인자 링크 필수 동의", () => {
  const status = (state: string, effective = false) =>
    HttpResponse.json({
      enabled: true,
      customerEmailGateEnforced: false,
      noticeVersion: "n1",
      purposes: [
        {
          purposeCode: "APPROVER_VISIT_COORDINATION",
          requirement: "REQUIRED",
          state,
          effective,
          copy: {
            version: "GUEST-APPROVER-COPY-TEST1",
            status: "INTERNAL_CONFIRMED",
            text: "방문 신청 검토와 방문 일정 확정을 위해 개인정보를 수집·이용하는 데 동의합니다. (필수)",
            sha256: "2".repeat(64),
          },
          recordedAt: null,
        },
      ],
    });

  it("서버가 필수 동의 경로를 모르면(404) 박스 없이 지금처럼 저장할 수 있다", async () => {
    renderApprover();
    await screen.findByDisplayValue("30");
    expect(screen.queryByRole("region", { name: "개인정보 수집·이용 동의" })).toBeNull();
    await waitFor(() =>
      expect(isDisabled(screen.getByRole("button", { name: "조건 저장" }))).toBe(false),
    );
  });

  it("체크 전에는 조건을 저장할 수 없고 체크하면 문구 버전과 함께 저장한다", async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.get("*/api/public/approver-property-links/:token/consents", () =>
        status("NOT_CONSENTED"),
      ),
      http.put("*/api/public/approver-property-links/:token/conditions", async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json({ error: "stop" }, { status: 500 });
      }),
    );
    const user = userEvent.setup();
    renderApprover();
    const box = await screen.findByRole("region", { name: "개인정보 수집·이용 동의" });
    await screen.findByDisplayValue("30");
    const save = screen.getByRole("button", { name: "조건 저장" });
    expect(isDisabled(save)).toBe(true);
    await user.click(save);
    expect(bodies).toHaveLength(0);
    await user.click(within(box).getByRole("checkbox"));
    expect(isDisabled(save)).toBe(false);
    await user.click(save);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ requiredConsentCopyVersion: "GUEST-APPROVER-COPY-TEST1" });
  });

  it("동의 안내를 불러오지 못하면 저장을 막고 다시 시도를 보여 준다", async () => {
    server.use(
      http.get("*/api/public/approver-property-links/:token/consents", () => mockErrors.server()),
    );
    renderApprover();
    expect(
      await screen.findByText(/동의 안내를 불러오지 못해 지금은 제출할 수 없습니다/),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "다시 시도" })).not.toBeNull();
    expect(isDisabled(screen.getByRole("button", { name: "조건 저장" }))).toBe(true);
  });
});
