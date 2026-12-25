// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { buildMockGuestLinkConsent } from "@/mocks/guest-link-consent-fixture";
import { guestLinkHttp as http } from "@/mocks/guest-link-http";
import {
  MOCK_PRIMARY_TOKEN,
  resetMockApproverState,
  setMockApproverConsent,
} from "@/mocks/handlers/visit-approver";
import {
  buildMockReview,
  resetMockVisitReviewState,
  setMockVisitReviewState,
} from "@/mocks/handlers/visit-review";
import {
  MOCK_CUSTOMER_TOKEN,
  getMockVisitFollowState,
  resetMockVisitFollowState,
  setMockVisitFollowState,
} from "@/mocks/handlers/visit-follow";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import type { GuestLinkConsent } from "../model/guest-link-consent";
import { ApproverLinkScreen } from "./approver-link-screen";
import { ApproverReviewPanel } from "./approver-reviews";
import { CustomerLinkScreen } from "./customer-link-screen";
import { LinkConsentPage } from "./link-consent-page";

/**
 * 비회원 링크 필수 동의(BE 계약: 링크 응답 privacyNotice.consent, 저장·제출 본문 privacyConsent).
 * consent 객체가 없는 구 응답에서는 박스도 필드도 없다.
 */
let stopServer: () => void;
const REGION = { name: "개인정보 수집·이용 동의" } as const;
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
  resetMockApproverState();
  resetMockVisitReviewState();
});

afterAll(() => stopServer());

function withClient(node: React.ReactNode) {
  return render(<QueryClientProvider client={createQueryClient()}>{node}</QueryClientProvider>);
}

function setCustomerConsent(consent: GuestLinkConsent | null) {
  const link = getMockVisitFollowState().customerLink;
  setMockVisitFollowState({
    customerLink: {
      ...link,
      privacyNotice: { ...link.privacyNotice, ...(consent ? { consent } : {}) },
    } as typeof link,
  });
}

function captureCustomerSubmit(reply?: () => Response | undefined) {
  const bodies: Record<string, unknown>[] = [];
  server.use(
    http.post("*/api/public/customer-visit-links/:token/available-times", async ({ request }) => {
      bodies.push((await request.json()) as Record<string, unknown>);
      return (
        reply?.() ??
        HttpResponse.json({
          coordinationId: 801,
          responseVersion: 1,
          submittedAt: "2026-11-10T00:00:00+09:00",
        })
      );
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
  it("응답에 동의 문구가 없으면(구 서버) 박스가 없고 제출 본문도 그대로다", async () => {
    const bodies = captureCustomerSubmit();
    const user = userEvent.setup();
    withClient(<CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />);
    await pickTime(user);
    expect(screen.queryByRole("region", REGION)).toBeNull();
    expect(screen.getByText(ABOVE_SUBMIT)).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    await screen.findByText("가능한 시간을 제출했습니다.");
    expect(Object.keys(bodies[0] ?? {}).sort()).toEqual(["acknowledgedNoticeVersion", "timeSlots"]);
  });

  it("서버 문구를 미리 체크하지 않고 보여 주며 체크 전에는 제출할 수 없고 체크하면 privacyConsent를 보낸다", async () => {
    setCustomerConsent(buildMockGuestLinkConsent("customer"));
    const bodies = captureCustomerSubmit();
    const user = userEvent.setup();
    withClient(<CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    const checkbox = within(box).getByRole("checkbox", {
      name: /방문 일정 조율을 위해 아래와 같이 개인정보를 수집·이용하는 데 동의합니다. \(필수\)/,
    });
    expect((checkbox as HTMLInputElement).checked).toBe(false);
    expect(within(box).getByText("받는 항목")).not.toBeNull();
    expect(
      within(box).getByText(
        /이 링크의 사용 기한이 끝나거나 링크가 폐기된 날부터 90일이 지나면 삭제합니다/,
      ),
    ).not.toBeNull();
    expect(
      within(box)
        .getByRole("link", { name: /동의 내용 전문 보기/ })
        .getAttribute("href"),
    ).toBe("/legal/link-consent/customer");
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
      privacyConsent: { copyVersion: "1.0", accepted: true },
    });
  });

  it("해시가 서버 원문과 맞지 않으면 문구를 보이지 않고 제출을 막는다", async () => {
    setCustomerConsent(buildMockGuestLinkConsent("customer", { contentHash: "0".repeat(64) }));
    const user = userEvent.setup();
    withClient(<CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    expect(within(box).getByText(/동의 문구를 확인하지 못해/)).not.toBeNull();
    expect(within(box).queryByRole("checkbox")).toBeNull();
    await pickTime(user);
    expect(isDisabled(screen.getByRole("button", { name: "가능한 시간 제출" }))).toBe(true);
  });

  it("서버가 동의 문구 버전 변경(409)으로 거절하면 입력은 두고 새 문구로 바꾸며 체크를 풀고 다시 동의해야 한다", async () => {
    setCustomerConsent(buildMockGuestLinkConsent("customer"));
    let calls = 0;
    const bodies = captureCustomerSubmit(() => {
      calls += 1;
      if (calls > 1) return undefined;
      // 서버가 문구를 올렸다: 이후 링크 조회는 새 버전을 준다.
      setCustomerConsent(buildMockGuestLinkConsent("customer", { copyVersion: "1.1" }));
      return errorResponse(409, "CONSENT_VERSION_CHANGED", "동의 문구가 바뀌었습니다.");
    });
    const user = userEvent.setup();
    withClient(<CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    await pickTime(user);
    await user.click(within(box).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    expect(
      await screen.findByText(/동의 문구가 바뀌어 최신 내용을 다시 불러왔습니다/),
    ).not.toBeNull();
    const submit = screen.getByRole("button", { name: "가능한 시간 제출" });
    await waitFor(() => {
      expect(
        (within(screen.getByRole("region", REGION)).getByRole("checkbox") as HTMLInputElement)
          .checked,
      ).toBe(false);
      expect(isDisabled(submit)).toBe(true);
    });
    // 입력한 시간은 그대로다.
    expect(screen.getByRole("button", { name: "10:00" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(within(screen.getByRole("region", REGION)).getByRole("checkbox"));
    await user.click(submit);
    await screen.findByText("가능한 시간을 제출했습니다.");
    expect(bodies[1]).toMatchObject({ privacyConsent: { copyVersion: "1.1", accepted: true } });
  });
});

describe("승인자 링크 필수 동의", () => {
  function approverBodies() {
    const puts: Record<string, unknown>[] = [];
    const previews: Record<string, unknown>[] = [];
    server.use(
      http.put("*/api/public/approver-property-links/:token/conditions", async ({ request }) => {
        puts.push((await request.json()) as Record<string, unknown>);
        return errorResponse(500, "INTERNAL", "stop");
      }),
      http.post(
        "*/api/public/approver-property-links/:token/conditions/impact-preview",
        async ({ request }) => {
          previews.push((await request.json()) as Record<string, unknown>);
          return HttpResponse.json({ hasImpact: false, affectedItems: [] });
        },
      ),
    );
    return { puts, previews };
  }

  it("동의 문구가 없으면(구 서버) 박스 없이 지금처럼 저장하고 본문에 privacyConsent가 없다", async () => {
    const { puts } = approverBodies();
    const user = userEvent.setup();
    withClient(<ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />);
    await screen.findByDisplayValue("30");
    expect(screen.queryByRole("region", REGION)).toBeNull();
    await user.click(screen.getByRole("button", { name: "조건 저장" }));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).not.toHaveProperty("privacyConsent");
  });

  it("체크 전에는 저장할 수 없고 체크하면 privacyConsent를 보내며 영향 미리보기에는 보내지 않는다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    const { puts, previews } = approverBodies();
    const user = userEvent.setup();
    withClient(<ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    await screen.findByDisplayValue("30");
    // 승인자 응답에 남은 사무소명은 FE가 채우고 자리 표시는 남기지 않는다.
    expect(within(box).queryByText(/\{[^}]+\}/)).toBeNull();
    expect(within(box).getByText(/이 경우 링크를 보내 준 사무소에 문의해 주세요/)).not.toBeNull();
    expect(
      within(box)
        .getByRole("link", { name: /동의 내용 전문 보기/ })
        .getAttribute("href"),
    ).toBe("/legal/link-consent/approver");
    const save = screen.getByRole("button", { name: "조건 저장" });
    expect(isDisabled(save)).toBe(true);
    await user.click(save);
    expect(puts).toHaveLength(0);
    await user.click(within(box).getByRole("checkbox"));
    expect(isDisabled(save)).toBe(false);
    await user.click(save);
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ privacyConsent: { copyVersion: "1.0", accepted: true } });
    expect(previews.every((body) => !("privacyConsent" in body))).toBe(true);
    // 승인자 링크에서도 "안내를 확인한 것으로 처리" 문구는 두지 않는다.
    expect(screen.queryByText(ABOVE_SUBMIT)).toBeNull();
  });

  it("신청 선택도 체크 전에는 막고 체크하면 privacyConsent를 보낸다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    const selects: Record<string, unknown>[] = [];
    server.use(
      http.post(
        "*/api/public/approver-property-links/:token/visit-requests/:requestId/select",
        async ({ request }) => {
          selects.push((await request.json()) as Record<string, unknown>);
          return errorResponse(409, "VERSION_CONFLICT", "stop");
        },
      ),
    );
    const user = userEvent.setup();
    withClient(<ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    await user.click(await screen.findByRole("tab", { name: "신청 비교·선택" }));
    await user.click(await screen.findByRole("button", { name: "김중개 신청 선택" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "선택하기" });
    expect(isDisabled(confirm)).toBe(true);
    await user.click(within(box).getByRole("checkbox"));
    await user.click(confirm);
    await waitFor(() => expect(selects).toHaveLength(1));
    expect(selects[0]).toMatchObject({
      acknowledgedNoticeVersion: expect.any(String),
      privacyConsent: { copyVersion: "1.0", accepted: true },
    });
  });

  it("조건 저장이 문구 버전 변경(409)으로 거절되면 입력은 두고 새 문구로 바꾸며 체크가 풀린다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    server.use(
      http.put("*/api/public/approver-property-links/:token/conditions", () => {
        setMockApproverConsent(buildMockGuestLinkConsent("approver", { copyVersion: "1.1" }));
        return errorResponse(409, "CONSENT_VERSION_CHANGED", "동의 문구가 바뀌었습니다.");
      }),
    );
    const user = userEvent.setup();
    withClient(<ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    const input = await screen.findByDisplayValue("30");
    await user.click(within(box).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "조건 저장" }));
    expect(
      await screen.findByText(/동의 문구가 바뀌어 최신 내용을 다시 불러왔습니다/),
    ).not.toBeNull();
    await waitFor(() => {
      expect(
        (within(screen.getByRole("region", REGION)).getByRole("checkbox") as HTMLInputElement)
          .checked,
      ).toBe(false);
    });
    expect(isDisabled(screen.getByRole("button", { name: "조건 저장" }))).toBe(true);
    expect((input as HTMLInputElement).value).toBe("30");
  });
});

describe("승인자 방문 평가 필수 동의", () => {
  it("체크 전에는 평가를 제출할 수 없고 체크하면 본문에 privacyConsent를 보낸다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    setMockVisitReviewState({ reviews: [buildMockReview({ scheduleItemId: 5001 })] });
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.put(
        "/api/public/approver-property-links/:token/visit-reviews/:itemId",
        async ({ request }) => {
          bodies.push((await request.json()) as Record<string, unknown>);
          return undefined;
        },
      ),
    );
    const user = userEvent.setup();
    withClient(
      <ApproverReviewPanel
        base={{ token: MOCK_PRIMARY_TOKEN, scope: "approver-review-consent" }}
        readOnly={false}
      />,
    );
    const box = await screen.findByRole("region", REGION);
    await screen.findByText(/정릉부동산 김중개/);
    const group = screen.getByRole("group", { name: /약속한 방문 시각/ });
    await user.click(within(group).getByLabelText("예"));
    const submit = screen.getByRole("button", { name: "김중개 평가 제출" });
    expect(isDisabled(submit)).toBe(true);
    await user.click(within(box).getByRole("checkbox"));
    await user.click(submit);
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ privacyConsent: { copyVersion: "1.0", accepted: true } });
  });
});

describe("동의 원문 문서 페이지", () => {
  it("고객·승인자 동의 원문을 자리 표시 그대로 보여 준다", () => {
    const { unmount } = render(<LinkConsentPage audience="customer" />);
    expect(
      screen.getByRole("heading", { name: "고객 링크 개인정보 수집·이용 동의" }),
    ).not.toBeNull();
    expect(
      screen.getByText(/보관: 이 링크의 사용 기한이 끝나거나 링크가 폐기된 날부터 \{보관 일수\}일/),
    ).not.toBeNull();
    unmount();
    render(<LinkConsentPage audience="approver" />);
    expect(
      screen.getByRole("heading", { name: "승인자 링크 개인정보 수집·이용 동의" }),
    ).not.toBeNull();
    expect(screen.getByText(/이 경우 링크를 보내 준 사무소에 문의해 주세요/)).not.toBeNull();
  });
});
