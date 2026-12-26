// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMockGuestLinkConsent } from "@/mocks/guest-link-consent-fixture";
import { getMockVisitFollowState } from "@/mocks/handlers/visit-follow";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { CustomerPortalRequestScreen } from "./customer-portal-request-screen";

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.useRealTimers();
});
afterAll(() => stopServer());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-10T00:00:00+09:00"));
});

function renderRequest(id: number) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <CustomerPortalRequestScreen coordinationId={id} />
    </QueryClientProvider>,
  );
}

describe("고객 포털 방문 요청", () => {
  it("인증된 포털 요청에서 선호 요일만 불러와 날짜를 제안하고 자동 제출하지 않는다", async () => {
    let submissions = 0;
    let releasePreview: () => void = () => undefined;
    let previewReturned = false;
    const previewGate = new Promise<void>((resolve) => {
      releasePreview = resolve;
    });
    server.use(
      http.get("*/api/public/customer-visit-links/portal/requests/:id", () =>
        HttpResponse.json(getMockVisitFollowState().customerLink),
      ),
      http.get("*/api/public/customer-visit-links/portal/preferences", () =>
        HttpResponse.json({
          exists: true,
          version: 1,
          preferredWeekdays: ["MONDAY"],
          preferredStartTime: null,
          preferredEndTime: null,
          confirmedAt: "2026-11-10T00:00:00Z",
          retentionUntil: "2026-12-31",
          noticeVersion: "1.0",
          preferenceDisclosureVersion: "1.0",
          preferenceDisclosureText: "수집 항목: 선호 요일과 선호 시간대.",
          sessionBinding: "test-session-binding",
        }),
      ),
      http.get("*/api/public/customer-visit-links/portal/requests/:id/reusable-times", async () => {
        await previewGate;
        previewReturned = true;
        return HttpResponse.json({
          timeSlots: [
            { startsAt: "2026-11-12T10:00:00+09:00", endsAt: "2026-11-12T11:00:00+09:00" },
          ],
        });
      }),
      http.post("*/api/public/customer-visit-links/portal/requests/:id/available-times", () => {
        submissions += 1;
        return HttpResponse.json({});
      }),
    );
    const user = userEvent.setup();
    renderRequest(71);
    await user.click(
      await screen.findByRole("button", { name: "기본 선호를 이번 요청에 표시하기" }),
    );
    expect(
      screen.getByRole("link", { name: "개인정보처리방침 (새 탭)" }).getAttribute("href"),
    ).toBe("/legal/privacy");
    expect(await screen.findByText(/선호 요일에 맞는 날짜를 표시했습니다/)).not.toBeNull();
    expect(screen.getByRole("button", { name: /11월 16일/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    releasePreview();
    await waitFor(() => expect(previewReturned).toBe(true));
    expect(screen.getByRole("button", { name: /11월 16일/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByText(/선호 요일에 맞는 날짜를 표시했습니다/)).not.toBeNull();
    expect(submissions).toBe(0);
  });

  it("중개보조원 신분과 개인정보 요청 경로를 보존한다", async () => {
    server.use(
      http.get("*/api/public/customer-visit-links/portal/requests/:id", () =>
        HttpResponse.json({
          ...getMockVisitFollowState().customerLink,
          managerLegalRole: "ASSISTANT",
        }),
      ),
      http.get("*/api/public/customer-visit-links/portal/requests/:id/reusable-times", () =>
        HttpResponse.json({ timeSlots: [] }),
      ),
    );
    renderRequest(71);
    expect(await screen.findByText("중개보조원 신분 안내")).not.toBeNull();
    expect(screen.getByText("담당 이중개은 중개보조원입니다")).not.toBeNull();
    expect(screen.getByRole("link", { name: "사무소에 전화해 요청하기" })).not.toBeNull();
    expect(screen.queryByText("[내 정보 요청하기]")).toBeNull();
  });

  function useConsentPortal(officeContactPhone?: string) {
    const link = getMockVisitFollowState().customerLink;
    server.use(
      http.get("*/api/public/customer-visit-links/portal/requests/:id", () =>
        HttpResponse.json({
          ...link,
          ...(officeContactPhone === undefined ? {} : { officeContactPhone }),
          privacyNotice: { ...link.privacyNotice, consent: buildMockGuestLinkConsent("customer") },
        }),
      ),
      http.get("*/api/public/customer-visit-links/portal/requests/:id/reusable-times", () =>
        HttpResponse.json({ timeSlots: [] }),
      ),
    );
  }

  it("사무소 전화 링크가 없으면 포털의 필수 동의 박스는 접수 안내 문장을 숨긴다", async () => {
    useConsentPortal("");
    renderRequest(71);
    const box = await screen.findByRole("region", { name: "개인정보 수집·이용 동의" });
    // 화면 어디에도 번호 없는 전화 요청 링크가 남지 않는다(하단 안내 포함).
    expect(screen.queryByRole("link", { name: "사무소에 전화해 요청하기" })).toBeNull();
    // 번호 없는 전화 링크와 접수 단추 없는 "[내 정보 요청하기]" 표기도 화면에 남지 않는다.
    expect(screen.queryAllByRole("link").filter((a) => a.getAttribute("href") === "tel:")).toEqual(
      [],
    );
    expect(screen.queryByText(/\[내 정보 요청하기\]/)).toBeNull();
    expect(within(box).queryByText(/열람·정정·삭제/)).toBeNull();
    expect(within(box).queryByText(/이 화면의|승인자 링크 화면/)).toBeNull();
  });

  it("포털의 필수 동의 박스는 없는 접수 단추를 가리키지 않고 전화 요청 문장과 사무소 전화 링크를 보여 준다", async () => {
    useConsentPortal();
    renderRequest(71);
    const box = await screen.findByRole("region", { name: "개인정보 수집·이용 동의" });
    expect(
      within(box).getByText(/입력하신 정보의 열람·정정·삭제는 사무소에 전화로 요청해 주세요\./),
    ).not.toBeNull();
    expect(within(box).getAllByText(/열람·정정·삭제/)).toHaveLength(1);
    expect(within(box).getByRole("link", { name: "사무소에 전화해 요청하기" })).not.toBeNull();
    expect(within(box).queryByText(/이 화면의/)).toBeNull();
    expect(within(box).queryByText(/철회/)).toBeNull();
    expect(within(box).queryByRole("button", { name: "내 정보 요청하기" })).toBeNull();
  });

  it.each([
    ["알 수 없는 문자열", "NOT_ASSISTANT"],
    ["null", null],
    ["누락", undefined],
  ])("담당자 신분 응답이 %s이면 계약 오류 없이 담당 직원으로 안내한다", async (_label, role) => {
    const base: Record<string, unknown> = { ...getMockVisitFollowState().customerLink };
    if (role === undefined) delete base.managerLegalRole;
    else base.managerLegalRole = role;
    server.use(
      http.get("*/api/public/customer-visit-links/portal/requests/:id", () =>
        HttpResponse.json(base),
      ),
      http.get("*/api/public/customer-visit-links/portal/requests/:id/reusable-times", () =>
        HttpResponse.json({ timeSlots: [] }),
      ),
    );
    renderRequest(71);
    expect(await screen.findByText("담당 직원 이중개")).not.toBeNull();
    expect(screen.queryByText("중개보조원 신분 안내")).toBeNull();
  });

  it.each([404, 410])(
    "접근할 수 없는 포털 요청 %i에서 개인정보 문의를 안내한다",
    async (status) => {
      server.use(
        http.get("*/api/public/customer-visit-links/portal/requests/:id", () =>
          HttpResponse.json({ code: "PUBLIC_LINK_NOT_FOUND" }, { status }),
        ),
      );
      renderRequest(71);
      expect(await screen.findByText("요청을 열 수 없습니다")).not.toBeNull();
      expect(screen.queryByText("가능한 시간 선택")).toBeNull();
      expect(
        screen.getByRole("link", { name: "개인정보 관련 문의 안내" }).getAttribute("href"),
      ).toBe("/legal/privacy");
    },
  );

  it("포털에서 시간 제출 후에도 성공 안내를 유지한다", async () => {
    let submissions = 0;
    server.use(
      http.get("*/api/public/customer-visit-links/portal/requests/:id", () =>
        HttpResponse.json(getMockVisitFollowState().customerLink),
      ),
      http.get("*/api/public/customer-visit-links/portal/requests/:id/reusable-times", () =>
        HttpResponse.json({ timeSlots: [] }),
      ),
      http.post("*/api/public/customer-visit-links/portal/requests/:id/available-times", () => {
        submissions += 1;
        return HttpResponse.json({
          coordinationId: 71,
          responseVersion: 1,
          submittedAt: "2026-11-10T10:00:00+09:00",
        });
      }),
    );
    const user = userEvent.setup();
    renderRequest(71);
    await user.click(await screen.findByRole("button", { name: "10:00" }));
    await user.click(screen.getByRole("button", { name: "10:30" }));
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    expect(await screen.findByText("가능한 시간을 제출했습니다.")).not.toBeNull();
    expect(submissions).toBe(1);
  });

  it("제출 중 세션이 만료되면 오래된 입력 화면을 닫는다", async () => {
    let expired = false;
    server.use(
      http.get("*/api/public/customer-visit-links/portal/requests/:id", () =>
        expired
          ? HttpResponse.json({ code: "PUBLIC_LINK_NOT_FOUND" }, { status: 404 })
          : HttpResponse.json(getMockVisitFollowState().customerLink),
      ),
      http.get("*/api/public/customer-visit-links/portal/requests/:id/reusable-times", () =>
        HttpResponse.json({ timeSlots: [] }),
      ),
      http.post("*/api/public/customer-visit-links/portal/requests/:id/available-times", () => {
        expired = true;
        return HttpResponse.json({ code: "PUBLIC_LINK_NOT_FOUND" }, { status: 404 });
      }),
    );
    const user = userEvent.setup();
    renderRequest(71);
    await user.click(await screen.findByRole("button", { name: "10:00" }));
    await user.click(screen.getByRole("button", { name: "10:30" }));
    await user.click(screen.getByRole("button", { name: "가능한 시간 제출" }));
    expect(await screen.findByText("요청을 열 수 없습니다")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "가능한 시간 제출" })).toBeNull();
  });
});
