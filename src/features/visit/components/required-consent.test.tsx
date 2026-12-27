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
  getMockApproverState,
  resetMockApproverState,
  setMockApproverConsent,
  setMockApproverState,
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
import { renderHook, act } from "@testing-library/react";
import { ApiError, ApiNetworkError } from "@/shared/api/api-error";
import {
  keepsFormOnRefetchError,
  trackConsentRequest,
  useRequiredConsent,
} from "../hooks/required-consent";
import { GUEST_CONSENT_COPY, REQUIRED_CONSENT_COPY } from "../model/legal-copy";
import { CustomerLinkScreen } from "./customer-link-screen";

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
  const { consent: _previous, ...notice } = link.privacyNotice as typeof link.privacyNotice & {
    consent?: GuestLinkConsent;
  };
  void _previous;
  setMockVisitFollowState({
    customerLink: {
      ...link,
      privacyNotice: { ...notice, ...(consent ? { consent } : {}) },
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

describe("DOCS 확정 화면 문구(내부 확정안)", () => {
  it("필수 동의 박스 문구와 선택 동의 축약 안내가 확정 문장과 같다", () => {
    expect(REQUIRED_CONSENT_COPY).toEqual({
      title: "개인정보 수집·이용 동의",
      viewFull: "동의 내용 전문 보기",
      needCheck: "동의에 체크해야 저장·제출할 수 있습니다.",
      blockedMismatch:
        "동의 문구를 확인하지 못해 지금은 저장·제출할 수 없습니다. 화면을 새로 고친 뒤에도 같으면 사무소에 문의해 주세요.",
      blockedUnresolved:
        "동의 문구를 완성하지 못해 지금은 저장·제출할 수 없습니다. 사무소에 문의해 주세요.",
      retry: "다시 시도",
      loadFailed:
        "최신 동의 문구를 확인하지 못해 지금은 저장·제출할 수 없습니다. 다시 시도해 주세요.",
      demandedMissing:
        "동의 문구를 받지 못해 지금은 저장·제출할 수 없습니다. 입력한 내용은 그대로이니 다시 시도해 주세요.",
      rightsGuide:
        "입력하신 정보의 열람·정정·삭제는 이 화면의 「내 정보 요청하기」에서 접수해 주세요.",
      rightsGuidePhone: "입력하신 정보의 열람·정정·삭제는 사무소에 전화로 요청해 주세요.",
      rightsGuideElsewhere:
        "입력하신 정보의 열람·정정·삭제는 승인자 링크 화면 아래의 「내 정보 요청하기」에서 접수해 주세요.",
      consentRequired: "동의 상태를 다시 확인했습니다. 동의에 체크한 뒤 다시 저장·제출해 주세요.",
      consentChanged:
        "동의 문구가 바뀌어 최신 내용을 다시 불러왔습니다. 입력한 내용은 그대로이니 새 문구를 확인하고 다시 동의해 주세요.",
    });
    expect(GUEST_CONSENT_COPY.optionalNoticeWithRequired).toBe(
      "아래 항목은 선택입니다. 동의하지 않아도 위 필수 동의만 하면 이 링크를 이용할 수 있습니다.",
    );
  });
});

describe("고객 링크 필수 동의", () => {
  it("동의 박스에 열람·정정·삭제 안내 한 줄과 개인정보 요청 접수 경로(내 정보 요청하기)가 함께 있다", async () => {
    setCustomerConsent(buildMockGuestLinkConsent("customer"));
    withClient(<CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    expect(
      within(box).getByText(
        /입력하신 정보의 열람·정정·삭제는 이 화면의 「내 정보 요청하기」에서 접수해 주세요\./,
      ),
    ).not.toBeNull();
    // 필수 동의에는 철회 절차가 없으므로 철회 안내를 하지 않고, 같은 안내가 두 번 나오지 않는다.
    expect(within(box).queryByText(/철회/)).toBeNull();
    expect(within(box).queryByText(/삭제로 접수/)).toBeNull();
    expect(within(box).getAllByText(/열람·정정·삭제/)).toHaveLength(1);
    expect(within(box).getByRole("button", { name: "내 정보 요청하기" })).not.toBeNull();
  });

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
    await screen.findByRole("region", REGION);
    await user.click(await screen.findByRole("tab", { name: "신청 비교·선택" }));
    await user.click(await screen.findByRole("button", { name: "김중개 신청 선택" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "선택하기" });
    expect(isDisabled(confirm)).toBe(true);
    // 모달이 열려 있는 동안 배경은 조작할 수 없으므로 동의 체크는 모달 안에서 한다.
    await user.click(within(within(dialog).getByRole("region", REGION)).getByRole("checkbox"));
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

describe("최신성·복구", () => {
  it("동의 문구를 준 조회가 최신이 아니면(재조회 중) 체크해도 제출하지 않고 필드도 만들지 않는다", () => {
    const consent = buildMockGuestLinkConsent("customer");
    const { result, rerender } = renderHook(
      ({ fresh }) => useRequiredConsent("customer", consent, undefined, { fresh }),
      { initialProps: { fresh: true } },
    );
    act(() => result.current.setChecked(true));
    expect(result.current.canSubmit).toBe(true);
    expect(result.current.submitFields).toEqual({
      privacyConsent: { copyVersion: "1.0", accepted: true },
    });
    rerender({ fresh: false });
    expect(result.current.canSubmit).toBe(false);
    expect(result.current.submitFields).toEqual({});
  });

  it("구 서버 응답(동의 없음)도 최신이 아니면 제출하지 않는다", () => {
    const { result, rerender } = renderHook(
      ({ fresh }) => useRequiredConsent("customer", undefined, undefined, { fresh }),
      { initialProps: { fresh: false } },
    );
    expect(result.current.phase).toBe("absent");
    expect(result.current.canSubmit).toBe(false);
    rerender({ fresh: true });
    expect(result.current.canSubmit).toBe(true);
    expect(result.current.submitFields).toEqual({});
  });

  it("409로 거절되면 새 응답이 같은 버전이어도 체크가 바로 풀리고 안내가 보이며 입력은 남는다", async () => {
    setCustomerConsent(buildMockGuestLinkConsent("customer"));
    let calls = 0;
    captureCustomerSubmit(() => {
      calls += 1;
      return calls === 1
        ? errorResponse(409, "CONSENT_VERSION_CHANGED", "동의 문구가 바뀌었습니다.")
        : undefined;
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
    expect(
      (within(screen.getByRole("region", REGION)).getByRole("checkbox") as HTMLInputElement)
        .checked,
    ).toBe(false);
    expect(screen.getByRole("button", { name: "10:00" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("400 REQUIRED(privacyConsent.accepted)는 일반 오류가 아니라 동의 재확인으로 이어진다", async () => {
    setCustomerConsent(buildMockGuestLinkConsent("customer"));
    captureCustomerSubmit(() =>
      errorResponse(400, "VALIDATION_FAILED", "검증 실패", {
        fieldErrors: [
          {
            field: "privacyConsent.accepted",
            code: "REQUIRED",
            message: "개인정보 수집·이용 동의에 체크해야 합니다.",
          },
        ],
      }),
    );
    const user = userEvent.setup();
    withClient(<CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    await pickTime(user);
    await user.click(within(box).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    expect(await screen.findByText(/동의 상태를 다시 확인했습니다/)).not.toBeNull();
    expect(screen.queryByText(/시간을 제출하지 못했습니다/)).toBeNull();
    expect(
      (within(screen.getByRole("region", REGION)).getByRole("checkbox") as HTMLInputElement)
        .checked,
    ).toBe(false);
  });

  it("재조회가 실패해도 입력한 폼을 유지하고 다시 시도 버튼으로 동의 문구를 다시 받는다", async () => {
    setCustomerConsent(buildMockGuestLinkConsent("customer"));
    let reads = 0;
    server.use(
      http.get("*/api/public/customer-visit-links/:token", () => {
        reads += 1;
        // 첫 조회와 두 번째(409 뒤 재조회)는 서버 오류, 그 뒤는 정상 응답으로 넘긴다.
        return reads === 2 ? errorResponse(500, "INTERNAL", "서버 오류") : undefined;
      }),
    );
    captureCustomerSubmit(() => errorResponse(409, "CONSENT_VERSION_CHANGED", "바뀜"));
    const user = userEvent.setup();
    withClient(<CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    await pickTime(user);
    await user.click(within(box).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    expect(
      await within(await screen.findByRole("region", REGION)).findByText(
        /최신 동의 문구를 확인하지 못해/,
      ),
    ).not.toBeNull();
    // 폼과 입력은 남고 제출은 막혀 있다.
    expect(screen.getByRole("button", { name: "10:00" }).getAttribute("aria-pressed")).toBe("true");
    expect(isDisabled(screen.getByRole("button", { name: "가능한 시간 제출" }))).toBe(true);
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    await waitFor(() => expect(screen.queryByText(/최신 동의 문구를 확인하지 못해/)).toBeNull());
  });

  it("문구 대조 실패 박스에도 다시 시도 버튼이 있다", async () => {
    setCustomerConsent(buildMockGuestLinkConsent("customer", { contentHash: "0".repeat(64) }));
    let reads = 0;
    server.use(
      http.get("*/api/public/customer-visit-links/:token", () => {
        reads += 1;
        return undefined;
      }),
    );
    const user = userEvent.setup();
    withClient(<CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    await waitFor(() => expect(reads).toBe(1));
    await user.click(within(box).getByRole("button", { name: "다시 시도" }));
    await waitFor(() => expect(reads).toBe(2));
  });

  it("서버가 해결하지 못했다고 알린 변수가 FE 규칙 밖이면 화면 문장에 자리 표시가 없어도 막는다", async () => {
    setCustomerConsent(
      buildMockGuestLinkConsent("customer", { unresolvedVariables: ["사무소 업무 연락처"] }),
    );
    const user = userEvent.setup();
    withClient(<CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    expect(within(box).getByText(/동의 문구를 완성하지 못해/)).not.toBeNull();
    await pickTime(user);
    expect(isDisabled(screen.getByRole("button", { name: "가능한 시간 제출" }))).toBe(true);
  });

  it("영향 미리보기 사이에 동의 조회가 다시 시작되면 저장 요청을 보내지 않는다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    const puts: Record<string, unknown>[] = [];
    let releasePreview: () => void = () => undefined;
    const previewGate = new Promise<void>((resolve) => {
      releasePreview = resolve;
    });
    let releaseRead: () => void = () => undefined;
    const readGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    let holdReads = false;
    let readStarted = false;
    server.use(
      http.get("*/api/public/approver-property-links/:token/conditions", async () => {
        if (holdReads) {
          readStarted = true;
          await readGate;
        }
        return undefined;
      }),
      http.post(
        "*/api/public/approver-property-links/:token/conditions/impact-preview",
        async () => {
          await previewGate;
          return HttpResponse.json({ hasImpact: false, affectedItems: [] });
        },
      ),
      http.put("*/api/public/approver-property-links/:token/conditions", async ({ request }) => {
        puts.push((await request.json()) as Record<string, unknown>);
        return errorResponse(500, "INTERNAL", "stop");
      }),
    );
    const client = createQueryClient();
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={client}>
        <ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />
      </QueryClientProvider>,
    );
    const box = await screen.findByRole("region", REGION);
    await screen.findByDisplayValue("30");
    await user.click(within(box).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "조건 저장" }));
    holdReads = true;
    void client.invalidateQueries();
    // 재조회가 시작돼 화면이 최신 아님 상태로 다시 그려진 뒤에 미리보기를 끝낸다.
    await waitFor(() => expect(readStarted).toBe(true));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    releasePreview();
    await waitFor(() =>
      expect(
        screen.getByText(REQUIRED_CONSENT_COPY.needCheck, { selector: "div,p,span" }),
      ).not.toBeNull(),
    );
    expect(puts).toHaveLength(0);
    releaseRead();
  });

  it("조건 조회는 성공했지만 신청 재조회가 실패하면 체크가 남아 있어도 저장·선택을 막고 다시 시도로 복구한다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    let failRequests = false;
    server.use(
      http.get("*/api/public/approver-property-links/:token/visit-requests", () =>
        failRequests ? errorResponse(500, "INTERNAL", "서버 오류") : undefined,
      ),
    );
    const client = createQueryClient();
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={client}>
        <ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />
      </QueryClientProvider>,
    );
    const box = await screen.findByRole("region", REGION);
    await screen.findByDisplayValue("30");
    await user.click(within(box).getByRole("checkbox"));
    const save = screen.getByRole("button", { name: "조건 저장" });
    expect(isDisabled(save)).toBe(false);
    failRequests = true;
    void client.invalidateQueries();
    expect(await within(box).findByText(/최신 동의 문구를 확인하지 못해/)).not.toBeNull();
    expect(isDisabled(screen.getByRole("button", { name: "조건 저장" }))).toBe(true);
    failRequests = false;
    await user.click(within(box).getByRole("button", { name: "다시 시도" }));
    await waitFor(() =>
      expect(isDisabled(screen.getByRole("button", { name: "조건 저장" }))).toBe(false),
    );
  });

  it("서버가 필수 동의를 요구한 뒤 재조회에도 동의 문구가 없으면 무동의 제출을 반복하지 않고 안내한다", async () => {
    setCustomerConsent(buildMockGuestLinkConsent("customer"));
    let calls = 0;
    const bodies = captureCustomerSubmit(() => {
      calls += 1;
      if (calls > 1) return undefined;
      // 서버가 동의를 요구했지만 이후 링크 조회에는 동의 객체가 없다.
      setCustomerConsent(null);
      return errorResponse(400, "VALIDATION_FAILED", "검증 실패", {
        fieldErrors: [
          {
            field: "privacyConsent",
            code: "REQUIRED",
            message: "개인정보 수집·이용 동의가 필요합니다.",
          },
        ],
      });
    });
    const user = userEvent.setup();
    withClient(<CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    await pickTime(user);
    await user.click(within(box).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    const demanded = await screen.findByText(
      /동의 문구를 받지 못해 지금은 저장·제출할 수 없습니다/,
    );
    expect(demanded).not.toBeNull();
    expect(screen.queryByText(/시간을 제출하지 못했습니다/)).toBeNull();
    expect(isDisabled(screen.getByRole("button", { name: "가능한 시간 제출" }))).toBe(true);
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    expect(bodies).toHaveLength(1);
    // 동의 문구가 다시 오면 입력은 그대로이고 새로 체크해야 제출된다.
    setCustomerConsent(buildMockGuestLinkConsent("customer"));
    await user.click(
      within(screen.getByRole("region", REGION)).getByRole("button", { name: "다시 시도" }),
    );
    const again = await screen.findByRole("checkbox", { name: /\(필수\)/ });
    expect((again as HTMLInputElement).checked).toBe(false);
    await user.click(again);
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    await screen.findByText("가능한 시간을 제출했습니다.");
    expect(bodies[1]).toMatchObject({ privacyConsent: { copyVersion: "1.0", accepted: true } });
  });

  it("승인자에게 표시되는 관리 주체(사무소명)가 바뀌면 기존 체크가 풀린다", () => {
    const consent = buildMockGuestLinkConsent("approver");
    const { result, rerender } = renderHook(
      ({ officeName }) =>
        useRequiredConsent("approver", consent, { officeName, officeContactPhone: null }),
      { initialProps: { officeName: "정릉부동산" } },
    );
    act(() => result.current.setChecked(true));
    expect(result.current.canSubmit).toBe(true);
    rerender({ officeName: "정릉부동산, 새봄공인중개사사무소" });
    expect(result.current.checked).toBe(false);
    expect(result.current.canSubmit).toBe(false);
  });

  it("서버가 요구한 뒤 재조회 중에는 체크할 수 없고, 문구가 없으면 요구 상태가 유지되며 유효한 문구를 새로 체크해야 풀린다", () => {
    const consent = buildMockGuestLinkConsent("customer");
    const { result, rerender } = renderHook(
      ({ current, fresh }: { current: GuestLinkConsent | undefined; fresh: boolean }) =>
        useRequiredConsent("customer", current, undefined, { fresh }),
      { initialProps: { current: consent as GuestLinkConsent | undefined, fresh: true } },
    );
    act(() => result.current.setChecked(true));
    act(() => {
      result.current.recoverFrom(
        new ApiError(409, { code: "CONSENT_VERSION_CHANGED", message: "changed" }),
      );
    });
    // 재조회 중(캐시된 체크박스)에는 체크가 먹지 않는다.
    rerender({ current: consent, fresh: false });
    expect(result.current.blockReason).toBe("refreshing");
    act(() => result.current.setChecked(true));
    expect(result.current.checked).toBe(false);
    // 재조회가 동의 객체 없이 끝나도 호환 모드로 돌아가지 않는다.
    rerender({ current: undefined, fresh: true });
    expect(result.current.canSubmit).toBe(false);
    expect(result.current.blockReason).toBe("demanded");
    expect(result.current.submitFields).toEqual({});
    // 유효한 문구가 오고 새로 체크해야 풀린다.
    rerender({ current: consent, fresh: true });
    expect(result.current.blockReason).toBe("unchecked");
    act(() => result.current.setChecked(true));
    expect(result.current.canSubmit).toBe(true);
    expect(result.current.demanded).toBe(false);
  });

  it("관리 주체가 A에서 B로 갔다가 A로 돌아와도 예전 체크가 되살아나지 않는다", () => {
    const consent = buildMockGuestLinkConsent("approver");
    const { result, rerender } = renderHook(
      ({ officeName }) =>
        useRequiredConsent("approver", consent, { officeName, officeContactPhone: null }),
      { initialProps: { officeName: "정릉부동산" } },
    );
    act(() => result.current.setChecked(true));
    expect(result.current.checked).toBe(true);
    rerender({ officeName: "새봄공인중개사사무소" });
    expect(result.current.checked).toBe(false);
    rerender({ officeName: "정릉부동산" });
    expect(result.current.checked).toBe(false);
    expect(result.current.canSubmit).toBe(false);
  });

  it("제출이 막힌 이유가 하나의 값으로 나온다(최신 조회 실패는 failed, 문구 대조 실패는 blocked)", () => {
    const consent = buildMockGuestLinkConsent("customer");
    const failed = renderHook(() =>
      useRequiredConsent("customer", consent, undefined, { fresh: false, failed: true }),
    );
    expect(failed.result.current.blockReason).toBe("failed");
    const blocked = renderHook(() =>
      useRequiredConsent("customer", { ...consent, contentHash: "0".repeat(64) }),
    );
    expect(blocked.result.current.blockReason).toBe("blocked");
    const ok = renderHook(() => useRequiredConsent("customer", consent));
    expect(ok.result.current.blockReason).toBe("unchecked");
  });

  it("신청 선택이 문구 변경(409)으로 거절된 뒤 신청 버전이 바뀌면 재동의 요청의 If-Match는 최신 버전이다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    const headers: (string | null)[] = [];
    server.use(
      http.post(
        "*/api/public/approver-property-links/:token/visit-requests/:requestId/select",
        ({ request }) => {
          headers.push(request.headers.get("If-Match"));
          if (headers.length > 1) return errorResponse(500, "INTERNAL", "stop");
          // 서버 쪽에서 신청이 한 번 더 갱신되어 버전이 올라간 상태를 만든다.
          setMockApproverState({
            requests: getMockApproverState().requests.map((item) => ({
              ...item,
              version: item.version + 1,
            })),
          });
          return errorResponse(409, "CONSENT_VERSION_CHANGED", "동의 문구가 바뀌었습니다.");
        },
      ),
    );
    const before = getMockApproverState().requests[0]?.version;
    const user = userEvent.setup();
    withClient(<ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />);
    await screen.findByRole("region", REGION);
    await user.click(await screen.findByRole("tab", { name: "신청 비교·선택" }));
    await user.click(await screen.findByRole("button", { name: "김중개 신청 선택" }));
    let dialog = await screen.findByRole("dialog");
    await user.click(within(within(dialog).getByRole("region", REGION)).getByRole("checkbox"));
    await user.click(within(dialog).getByRole("button", { name: "선택하기" }));
    await waitFor(() => expect(headers).toHaveLength(1));
    expect(headers[0]).toBe(String(before));
    // 재조회가 끝난 뒤에만 다시 체크할 수 있고, 다시 보내면 최신 버전이 간다.
    dialog = await screen.findByRole("dialog");
    await within(dialog).findByText(/동의 문구가 바뀌어 최신 내용을 다시 불러왔습니다/);
    const recheck = within(within(dialog).getByRole("region", REGION)).getByRole(
      "checkbox",
    ) as HTMLInputElement;
    // 재조회 중에는 체크가 먹지 않으므로, 체크될 때까지 최신 문구를 받은 뒤 누른다.
    await waitFor(async () => {
      if (!recheck.checked) await user.click(recheck);
      expect(recheck.checked).toBe(true);
    });
    // 같은 버튼의 중복 전송 잠금(300ms)이 풀리도록 시계를 앞으로 보낸다(시험은 Date만 고정한다).
    vi.advanceTimersByTime(400);
    await user.click(within(dialog).getByRole("button", { name: "선택하기" }));
    await waitFor(() => expect(headers).toHaveLength(2));
    expect(headers[1]).toBe(String((before ?? 0) + 1));
  });

  it("조건 조회가 '조건 미등록'(404)으로 바뀌고 신청 조회가 새 고지 버전을 주면 요청에는 신청 응답의 버전을 보낸다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    let conditionsMissing = false;
    const selects: Record<string, unknown>[] = [];
    server.use(
      http.get("*/api/public/approver-property-links/:token/conditions", () =>
        conditionsMissing
          ? errorResponse(404, "RESOURCE_NOT_FOUND", "활성 조건이 없습니다.")
          : undefined,
      ),
      http.post(
        "*/api/public/approver-property-links/:token/visit-requests/:requestId/select",
        async ({ request }) => {
          selects.push((await request.clone().json()) as Record<string, unknown>);
          return errorResponse(500, "INTERNAL", "stop");
        },
      ),
    );
    const client = createQueryClient();
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={client}>
        <ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />
      </QueryClientProvider>,
    );
    await screen.findByRole("region", REGION);
    await user.click(await screen.findByRole("tab", { name: "신청 비교·선택" }));
    await user.click(await screen.findByRole("button", { name: "김중개 신청 선택" }));
    const dialog = await screen.findByRole("dialog");
    // 그 사이 서버가 고지 1.1로 올라가고 조건은 미등록 상태가 된다.
    conditionsMissing = true;
    setMockApproverState({ noticeVersion: "1.1" });
    void client.invalidateQueries();
    const checkbox = within(within(dialog).getByRole("region", REGION)).getByRole(
      "checkbox",
    ) as HTMLInputElement;
    await waitFor(async () => {
      if (!checkbox.checked) await user.click(checkbox);
      expect(checkbox.checked).toBe(true);
    });
    await waitFor(() =>
      expect(
        isDisabled(within(screen.getByRole("dialog")).getByRole("button", { name: "선택하기" })),
      ).toBe(false),
    );
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "선택하기" }));
    await waitFor(() => expect(selects).toHaveLength(1));
    expect(selects[0]).toMatchObject({
      acknowledgedNoticeVersion: "1.1",
      privacyConsent: { copyVersion: "1.0", accepted: true },
    });
  });
});

const CONSENT_BODY = { copyVersion: "1.0", accepted: true };

/** 본문을 실어 보낸 요청이 409 NOTICE_VERSION_CHANGED로 거절된 오류를 만든다(요청별 기록은 trackConsentRequest가 남긴다). */
async function rejectedNotice(body: { privacyConsent?: unknown }) {
  const error = new ApiError(409, { code: "NOTICE_VERSION_CHANGED", message: "changed" });
  await trackConsentRequest(body, () => Promise.reject(error)).catch(() => undefined);
  return error;
}

const NOTICE_CHANGED_NOTICE = /동의 문구가 바뀌어 최신 내용을 다시 불러왔습니다/;

function isChecked(box: HTMLElement) {
  return (within(box).getByRole("checkbox") as HTMLInputElement).checked;
}

describe("고지 버전 변경(409 NOTICE_VERSION_CHANGED)도 동의 문구 변경과 같이 처리한다", () => {
  it("고객 시간 제출: 동의 문구·해시가 그대로여도 체크를 풀고 입력은 두며 같은 요청을 되풀이하지 않는다", async () => {
    setCustomerConsent(buildMockGuestLinkConsent("customer"));
    let calls = 0;
    const bodies = captureCustomerSubmit(() => {
      calls += 1;
      return calls === 1
        ? errorResponse(409, "NOTICE_VERSION_CHANGED", "개인정보 안내가 바뀌었습니다.")
        : undefined;
    });
    const user = userEvent.setup();
    withClient(<CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    await pickTime(user);
    await user.click(within(box).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    expect(await screen.findByText(NOTICE_CHANGED_NOTICE)).not.toBeNull();
    await waitFor(() => expect(isChecked(screen.getByRole("region", REGION))).toBe(false));
    expect(isDisabled(screen.getByRole("button", { name: "가능한 시간 제출" }))).toBe(true);
    expect(screen.getByRole("button", { name: "10:00" }).getAttribute("aria-pressed")).toBe("true");
    expect(bodies).toHaveLength(1);
  });

  it("승인자 조건 저장: 체크를 풀고 입력은 두며 새로 체크하기 전에는 다시 보내지 않는다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    let puts = 0;
    server.use(
      http.put("*/api/public/approver-property-links/:token/conditions", () => {
        puts += 1;
        return puts === 1
          ? errorResponse(409, "NOTICE_VERSION_CHANGED", "개인정보 안내가 바뀌었습니다.")
          : undefined;
      }),
    );
    const user = userEvent.setup();
    withClient(<ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />);
    const box = await screen.findByRole("region", REGION);
    const input = await screen.findByDisplayValue("30");
    await user.click(within(box).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "조건 저장" }));
    expect(await screen.findByText(NOTICE_CHANGED_NOTICE)).not.toBeNull();
    await waitFor(() => expect(isChecked(screen.getByRole("region", REGION))).toBe(false));
    expect(isDisabled(screen.getByRole("button", { name: "조건 저장" }))).toBe(true);
    expect((input as HTMLInputElement).value).toBe("30");
    expect(puts).toBe(1);
  });

  it("승인자 신청 선택: 모달 안에서 체크가 풀리고 새로 체크하기 전에는 다시 보내지 않는다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    let posts = 0;
    server.use(
      http.post(
        "*/api/public/approver-property-links/:token/visit-requests/:requestId/select",
        () => {
          posts += 1;
          return errorResponse(409, "NOTICE_VERSION_CHANGED", "개인정보 안내가 바뀌었습니다.");
        },
      ),
    );
    const user = userEvent.setup();
    withClient(<ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />);
    await screen.findByRole("region", REGION);
    await user.click(await screen.findByRole("tab", { name: "신청 비교·선택" }));
    await user.click(await screen.findByRole("button", { name: "김중개 신청 선택" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(within(dialog).getByRole("region", REGION)).getByRole("checkbox"));
    await user.click(within(dialog).getByRole("button", { name: "선택하기" }));
    expect(await within(dialog).findByText(NOTICE_CHANGED_NOTICE)).not.toBeNull();
    await waitFor(() =>
      expect(isChecked(within(screen.getByRole("dialog")).getByRole("region", REGION))).toBe(false),
    );
    expect(
      isDisabled(within(screen.getByRole("dialog")).getByRole("button", { name: "선택하기" })),
    ).toBe(true);
    expect(posts).toBe(1);
  });

  it("승인자 방문 평가: 체크를 풀고 안내하며 새로 체크하기 전에는 다시 보내지 않는다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    setMockVisitReviewState({ reviews: [buildMockReview({ scheduleItemId: 5001 })] });
    let puts = 0;
    server.use(
      http.put("/api/public/approver-property-links/:token/visit-reviews/:itemId", () => {
        puts += 1;
        return errorResponse(409, "NOTICE_VERSION_CHANGED", "개인정보 안내가 바뀌었습니다.");
      }),
    );
    const user = userEvent.setup();
    withClient(
      <ApproverReviewPanel
        base={{ token: MOCK_PRIMARY_TOKEN, scope: "approver-review-notice" }}
        readOnly={false}
      />,
    );
    const box = await screen.findByRole("region", REGION);
    await screen.findByText(/정릉부동산 김중개/);
    await user.click(
      within(screen.getByRole("group", { name: /약속한 방문 시각/ })).getByLabelText("예"),
    );
    await user.click(within(box).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "김중개 평가 제출" }));
    expect(await screen.findByText(NOTICE_CHANGED_NOTICE)).not.toBeNull();
    await waitFor(() => expect(isChecked(screen.getByRole("region", REGION))).toBe(false));
    expect(isDisabled(screen.getByRole("button", { name: "김중개 평가 제출" }))).toBe(true);
    expect(puts).toBe(1);
  });

  it("동의 문구가 없는 구 서버의 고지 변경은 기존 고지 변경 안내를 그대로 보인다", () => {
    const { result } = renderHook(() => useRequiredConsent("customer", undefined));
    const error = new ApiError(409, { code: "NOTICE_VERSION_CHANGED", message: "changed" });
    expect(result.current.handles(error)).toBe(false);
    let recovered = true;
    act(() => {
      recovered = result.current.recoverFrom(error);
    });
    expect(recovered).toBe(false);
    expect(result.current.canSubmit).toBe(true);
  });
});

describe("접수 단추가 없는 모달 안 동의 박스에서 접수 화면으로 가는 길", () => {
  it("모달을 닫으면(Escape) 포커스가 눌렀던 단추로 돌아오고 화면의 내 정보 요청하기 단추로 접수 창을 열 수 있다", async () => {
    setMockApproverConsent(buildMockGuestLinkConsent("approver"));
    const user = userEvent.setup();
    withClient(<ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />);
    await screen.findByRole("region", REGION);
    await user.click(await screen.findByRole("tab", { name: "신청 비교·선택" }));
    const trigger = await screen.findByRole("button", { name: "김중개 신청 선택" });
    await user.click(trigger);
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(
        /입력하신 정보의 열람·정정·삭제는 승인자 링크 화면 아래의 「내 정보 요청하기」에서 접수해 주세요\./,
      ),
    ).not.toBeNull();
    // 접수 단추가 없는 모달 안 박스에는 "이 화면의" 표현과 철회 안내가 없고 문장은 하나뿐이다.
    expect(within(dialog).queryByText(/이 화면의/)).toBeNull();
    expect(within(dialog).queryByText(/철회/)).toBeNull();
    expect(within(dialog).getAllByText(/열람·정정·삭제/)).toHaveLength(1);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.activeElement).toBe(trigger);
    const rights = screen.getAllByRole("button", { name: "내 정보 요청하기" });
    expect(rights.length).toBeGreaterThan(0);
    await user.click(rights.at(-1) as HTMLElement);
    expect(await screen.findByRole("dialog")).not.toBeNull();
  });

  it("동의를 실어 보낸 요청의 고지 변경 거절이 동의 없는 조회 응답 뒤에 늦게 와도 재동의를 강제한다", async () => {
    const consent = buildMockGuestLinkConsent("customer");
    const { result, rerender } = renderHook(
      ({ current }: { current: GuestLinkConsent | undefined }) =>
        useRequiredConsent("customer", current, undefined, { fresh: true }),
      { initialProps: { current: consent as GuestLinkConsent | undefined } },
    );
    act(() => result.current.setChecked(true));
    const error = await rejectedNotice({ privacyConsent: CONSENT_BODY });
    // 제출한 뒤 동의 없는 응답이 먼저 반영된다(혼합 배포).
    rerender({ current: undefined });
    expect(result.current.phase).toBe("absent");
    expect(result.current.handles(error)).toBe(true);
    let recovered = false;
    act(() => {
      recovered = result.current.recoverFrom(error);
    });
    expect(recovered).toBe(true);
    // 이어진 재조회에도 동의가 없으면 무동의로 다시 제출하지 않는다.
    expect(result.current.canSubmit).toBe(false);
    expect(result.current.blockReason).toBe("demanded");
    expect(result.current.submitFields).toEqual({});
    rerender({ current: consent });
    expect(result.current.checked).toBe(false);
    expect(result.current.canSubmit).toBe(false);
  });

  it("동의를 실어 보낸 요청의 거절이 올 때 동의 문구가 있으면(조합: 동의 포함 x phase 있음) 박스가 맡고 새로 체크해야 한다", async () => {
    const consent = buildMockGuestLinkConsent("customer");
    const { result } = renderHook(() =>
      useRequiredConsent("customer", consent, undefined, { fresh: true }),
    );
    act(() => result.current.setChecked(true));
    const error = await rejectedNotice({ privacyConsent: CONSENT_BODY });
    let recovered = false;
    act(() => {
      recovered = result.current.recoverFrom(error);
    });
    expect(recovered).toBe(true);
    expect(result.current.checked).toBe(false);
    expect(result.current.canSubmit).toBe(false);
  });

  it("동의 없이 보낸 요청의 거절이 올 때 동의 문구가 반영돼 있으면(조합: 동의 미포함 x phase 있음) 박스가 맡는다", async () => {
    const consent = buildMockGuestLinkConsent("customer");
    const { result, rerender } = renderHook(
      ({ current }: { current: GuestLinkConsent | undefined }) =>
        useRequiredConsent("customer", current, undefined, { fresh: true }),
      { initialProps: { current: undefined as GuestLinkConsent | undefined } },
    );
    expect(result.current.canSubmit).toBe(true);
    const error = await rejectedNotice({});
    rerender({ current: consent });
    let recovered = false;
    act(() => {
      recovered = result.current.recoverFrom(error);
    });
    expect(recovered).toBe(true);
    expect(result.current.canSubmit).toBe(false);
    expect(result.current.blockReason).toBe("unchecked");
  });

  it("체크만 하고 구 서버 응답(동의 없음)이 반영된 뒤 동의 없이 보낸 요청의 고지 변경은 기존 안내로 복구하고 제출 가능을 유지한다", async () => {
    const consent = buildMockGuestLinkConsent("customer");
    const { result, rerender } = renderHook(
      ({ current }: { current: GuestLinkConsent | undefined }) =>
        useRequiredConsent("customer", current, undefined, { fresh: true }),
      { initialProps: { current: consent as GuestLinkConsent | undefined } },
    );
    // 체크만 했고 제출은 하지 않았다.
    act(() => result.current.setChecked(true));
    rerender({ current: undefined });
    // 동의 없는 구 서버 응답 위에서 본문에 동의 없이 실제로 제출한다.
    expect(result.current.submitFields).toEqual({});
    const error = await rejectedNotice({});
    expect(result.current.handles(error)).toBe(false);
    let recovered = true;
    act(() => {
      recovered = result.current.recoverFrom(error);
    });
    expect(recovered).toBe(false);
    expect(result.current.canSubmit).toBe(true);
    expect(result.current.blockReason).toBeNull();
  });

  it("겹친 요청의 기록이 섞이지 않는다: 이전 요청(동의 포함)의 늦은 거절과 새 요청(동의 미포함)의 거절을 따로 판단한다", async () => {
    const consent = buildMockGuestLinkConsent("customer");
    const { result, rerender } = renderHook(
      ({ current }: { current: GuestLinkConsent | undefined }) =>
        useRequiredConsent("customer", current, undefined, { fresh: true }),
      { initialProps: { current: consent as GuestLinkConsent | undefined } },
    );
    act(() => result.current.setChecked(true));
    const oldError = await rejectedNotice({ privacyConsent: CONSENT_BODY });
    const newError = await rejectedNotice({});
    rerender({ current: undefined });
    expect(result.current.handles(newError)).toBe(false);
    expect(result.current.handles(oldError)).toBe(true);
  });

  it("체크한 뒤 동의 문구 버전이 바뀐 응답이 먼저 반영되고 거절이 늦게 와도 새 문구를 다시 체크해야 한다", async () => {
    const consent = buildMockGuestLinkConsent("customer");
    const { result, rerender } = renderHook(
      ({ current }: { current: GuestLinkConsent }) =>
        useRequiredConsent("customer", current, undefined, { fresh: true }),
      { initialProps: { current: consent } },
    );
    act(() => result.current.setChecked(true));
    const error = await rejectedNotice({ privacyConsent: CONSENT_BODY });
    rerender({ current: buildMockGuestLinkConsent("customer", { copyVersion: "1.1" }) });
    expect(result.current.canSubmit).toBe(false);
    act(() => {
      expect(result.current.recoverFrom(error)).toBe(true);
    });
    act(() => result.current.setChecked(true));
    expect(result.current.canSubmit).toBe(true);
    expect(result.current.submitFields).toEqual({
      privacyConsent: { copyVersion: "1.1", accepted: true },
    });
  });
});

describe("재조회 오류 분류: 일시 실패만 이전 데이터를 유지하고 권한·연결 상실은 오류 화면으로 보낸다", () => {
  const refetchFailed = (error: unknown) => ({
    data: {},
    error,
    isSuccess: false,
    isFetching: false,
    isRefetchError: true,
  });

  it("허용 목록: 네트워크·408·429·5xx만 유지하고 401·403·404·410과 만료·무효 코드는 유지하지 않는다", () => {
    const api = (status: number, code = "X") => new ApiError(status, { code, message: "m" });
    expect(keepsFormOnRefetchError(refetchFailed(new ApiNetworkError("offline")))).toBe(true);
    for (const status of [408, 429, 500, 502, 503]) {
      expect(keepsFormOnRefetchError(refetchFailed(api(status)))).toBe(true);
    }
    for (const status of [400, 401, 403, 404, 410]) {
      expect(keepsFormOnRefetchError(refetchFailed(api(status)))).toBe(false);
    }
    expect(keepsFormOnRefetchError(refetchFailed(api(404, "PUBLIC_LINK_NOT_FOUND")))).toBe(false);
    expect(keepsFormOnRefetchError(refetchFailed(api(410, "PUBLIC_LINK_EXPIRED")))).toBe(false);
    // 이전 응답이 없거나 재조회 오류가 아니면 유지할 데이터가 없다.
    expect(keepsFormOnRefetchError({ ...refetchFailed(api(500)), data: undefined })).toBe(false);
    expect(keepsFormOnRefetchError({ ...refetchFailed(api(500)), isRefetchError: false })).toBe(
      false,
    );
  });

  async function openApproverLink(client = createQueryClient()) {
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={client}>
        <ApproverLinkScreen token={MOCK_PRIMARY_TOKEN} />
      </QueryClientProvider>,
    );
    await screen.findByDisplayValue("30");
    await screen.findByRole("tab", { name: "확정 일정" });
    return { client, user };
  }

  it("승인자 링크: 확정 일정 재조회가 404(연결 해제)가 되면 캐시의 일정·조건 표시를 멈춘다", async () => {
    let gone = false;
    server.use(
      http.get("*/api/public/approver-property-links/:token/confirmed-schedules", () =>
        gone ? errorResponse(404, "RESOURCE_NOT_FOUND", "연결이 해제되었습니다.") : undefined,
      ),
    );
    const { client } = await openApproverLink();
    gone = true;
    void client.invalidateQueries();
    await waitFor(() => expect(screen.queryByRole("tab", { name: "확정 일정" })).toBeNull());
    expect(screen.queryByDisplayValue("30")).toBeNull();
  });

  it("승인자 링크: 신청 재조회가 403(권한 상실)이 되어도 이전 신청·조건 표시를 멈춘다", async () => {
    let denied = false;
    server.use(
      http.get("*/api/public/approver-property-links/:token/visit-requests", () =>
        denied ? errorResponse(403, "FORBIDDEN", "권한이 없습니다.") : undefined,
      ),
    );
    const { client } = await openApproverLink();
    denied = true;
    void client.invalidateQueries();
    await waitFor(() => expect(screen.queryByRole("tab", { name: "확정 일정" })).toBeNull());
    expect(screen.queryByDisplayValue("30")).toBeNull();
  });

  it("승인자 링크: 확정 일정 재조회가 서버 오류(5xx)이면 입력 중인 화면과 이전 데이터를 유지한다", async () => {
    let broken = false;
    server.use(
      http.get("*/api/public/approver-property-links/:token/confirmed-schedules", () =>
        broken ? errorResponse(503, "UNAVAILABLE", "잠시 사용할 수 없습니다.") : undefined,
      ),
    );
    const { client } = await openApproverLink();
    broken = true;
    void client.invalidateQueries();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.getByRole("tab", { name: "확정 일정" })).not.toBeNull();
    expect(screen.getByDisplayValue("30")).not.toBeNull();
  });

  it("승인자 링크: '조건 미등록'(조건 404 RESOURCE_NOT_FOUND)은 재조회에서도 오류 화면이 아니다", async () => {
    let missing = false;
    server.use(
      http.get("*/api/public/approver-property-links/:token/conditions", () =>
        missing ? errorResponse(404, "RESOURCE_NOT_FOUND", "활성 조건이 없습니다.") : undefined,
      ),
    );
    const { client } = await openApproverLink();
    missing = true;
    void client.invalidateQueries();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.getByRole("tab", { name: "확정 일정" })).not.toBeNull();
  });

  it("고객 링크: 재조회가 404가 되면 이전 폼을 지우고 접근 불가 화면, 5xx이면 폼을 유지한다", async () => {
    setCustomerConsent(buildMockGuestLinkConsent("customer"));
    let mode: "ok" | "gone" | "broken" = "ok";
    server.use(
      http.get("*/api/public/customer-visit-links/:token", () =>
        mode === "gone"
          ? errorResponse(404, "PUBLIC_LINK_NOT_FOUND", "링크가 없습니다.")
          : mode === "broken"
            ? errorResponse(503, "UNAVAILABLE", "잠시 사용할 수 없습니다.")
            : undefined,
      ),
    );
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <CustomerLinkScreen token={MOCK_CUSTOMER_TOKEN} />
      </QueryClientProvider>,
    );
    await screen.findByRole("region", REGION);
    mode = "broken";
    void client.invalidateQueries();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.getByRole("region", REGION)).not.toBeNull();
    mode = "gone";
    void client.invalidateQueries();
    await waitFor(() => expect(screen.queryByRole("region", REGION)).toBeNull());
    expect(screen.queryByRole("button", { name: "가능한 시간 제출" })).toBeNull();
  });
});
