// @vitest-environment jsdom
import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { billingKeys } from "../hooks/billing-queries";
import { LaunchPromotionStatus } from "./launch-promotion-status";
import { LaunchTrialApplication } from "./launch-trial-application";

const path = "/api/subscriptions/launch-promotion";
const quoteId = "9ba6088c-2f43-42e0-8c32-4bb6f0bb6b50";
const terms = {
  planCode: "PRO",
  memberLimit: 3,
  monthlyAmountWon: 59000,
  startsAt: "2026-12-07T00:00:00Z",
  endsAt: "2027-03-07T00:00:00Z",
};
const eligibilityOnly = { eligibility: null, currentTrialEndsAt: null };
const issuedTrial = { ...terms, status: "ACTIVE" };
let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
});

afterAll(() => stopServer());

it("대표가 별도로 확인한 뒤에만 해당 견적으로 0원 무료 이용을 신청한다", async () => {
  const post = vi.fn();
  let issued = false;
  server.use(
    http.get(path, ({ request }) => {
      const ownQuote = new URL(request.url).searchParams.get("quoteId") === quoteId;
      return HttpResponse.json({
        ...eligibilityOnly,
        application: {
          enabled: true,
          canApply: ownQuote && !issued,
          issuedTrial: issued ? issuedTrial : null,
        },
      });
    }),
    http.post(`${path}/apply`, async ({ request }) => {
      post(await request.json());
      issued = true;
      return HttpResponse.json({ ...terms, quoteId, chargedAmountWon: 0 });
    }),
  );
  const user = userEvent.setup();
  renderOffice(<LaunchTrialApplication quoteId={quoteId} />, { role: "OWNER" });

  await user.click(await screen.findByRole("button", { name: "0원 무료 이용 신청" }));
  expect(post).not.toHaveBeenCalled();
  const dialog = screen.getByRole("dialog", { name: "무료 이용 신청" });
  expect(dialog.textContent).toContain("0원");
  await user.click(within(dialog).getByRole("button", { name: "무료 이용 시작" }));

  expect((await screen.findByRole("status")).textContent).toContain("무료 이용권 발급 내역");
  expect(post).toHaveBeenCalledExactlyOnceWith({ quoteId });
  expect(screen.queryByRole("button", { name: "0원 무료 이용 신청" })).toBeNull();
});

it("서버가 견적 적용을 허용하지 않으면 신청 버튼을 표시하지 않는다", async () => {
  server.use(
    http.get(path, () =>
      HttpResponse.json({
        ...eligibilityOnly,
        application: { enabled: true, canApply: false, issuedTrial: null },
      }),
    ),
  );
  renderOffice(<LaunchTrialApplication quoteId={quoteId} />, { role: "OWNER" });

  expect(
    await screen.findByText("현재 이 견적으로는 무료 이용을 신청할 수 없습니다."),
  ).not.toBeNull();
  expect(screen.queryByRole("button", { name: "0원 무료 이용 신청" })).toBeNull();
});

it("신청 가용성을 해석할 수 없는 기존 응답에서는 신청 버튼을 표시하지 않는다", async () => {
  server.use(http.get(path, () => HttpResponse.json(eligibilityOnly)));
  const { queryClient } = renderOffice(<LaunchTrialApplication quoteId={quoteId} />, {
    role: "OWNER",
  });

  await vi.waitFor(() =>
    expect(queryClient.getQueryData([...billingKeys.launchPromotion, quoteId])).toEqual(
      eligibilityOnly,
    ),
  );
  expect(screen.queryByRole("button", { name: "0원 무료 이용 신청" })).toBeNull();
});

it("응답을 잃어도 다시 조회한 실제 발급 내역을 보여주며 중복 신청을 제안하지 않는다", async () => {
  let issued = false;
  const post = vi.fn();
  server.use(
    http.get(path, () =>
      HttpResponse.json({
        ...eligibilityOnly,
        application: { enabled: true, canApply: !issued, issuedTrial: issued ? issuedTrial : null },
      }),
    ),
    http.post(`${path}/apply`, () => {
      post();
      issued = true;
      return HttpResponse.error();
    }),
  );
  const user = userEvent.setup();
  renderOffice(<LaunchTrialApplication quoteId={quoteId} />, { role: "OWNER" });

  await user.click(await screen.findByRole("button", { name: "0원 무료 이용 신청" }));
  await user.click(screen.getByRole("button", { name: "무료 이용 시작" }));
  expect(await screen.findByText(/무료 이용권 발급 내역이 있습니다/)).not.toBeNull();
  expect(post).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "0원 무료 이용 신청" })).toBeNull();
});

it("견적 ID 없이 다시 열어도 실제 이용권의 정원과 기간을 확인할 수 있다", async () => {
  server.use(
    http.get(path, ({ request }) => {
      expect(new URL(request.url).searchParams.has("quoteId")).toBe(false);
      return HttpResponse.json({
        ...eligibilityOnly,
        application: { enabled: false, canApply: false, issuedTrial },
      });
    }),
  );
  renderOffice(<LaunchPromotionStatus />, { role: "OWNER" });

  expect(await screen.findByRole("heading", { name: "출시 무료 이용권" })).not.toBeNull();
  expect(screen.getByText("이용 중")).not.toBeNull();
  expect(screen.getByText("3명")).not.toBeNull();
  expect(screen.getByText("59,000원")).not.toBeNull();
  expect(screen.getByText("2027-03-07 09:00")).not.toBeNull();
});
