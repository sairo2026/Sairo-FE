// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse } from "@/mocks/error-responses";
import { resetMockCustomerState } from "@/mocks/handlers/customer";
import { resetMockPropertyState } from "@/mocks/handlers/property";
import {
  buildMockApproval,
  buildMockCandidate,
  buildMockCoordination,
  resetMockVisitState,
  setMockVisitState,
} from "@/mocks/handlers/visit";
import { startMockServer, server } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { CoordinationDetailScreen } from "./coordination-detail-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/coordinations/801",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

// 목 승인의 종료 시각이 고정 날짜라 시계를 고정해 두어야 시험이 날짜에 따라 달라지지 않는다. 타이머는 건드리지 않는다.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-10T09:00:00+09:00"));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  server.resetHandlers();
  resetMockVisitState();
  resetMockCustomerState();
  resetMockPropertyState();
});

afterAll(() => stopServer());

function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  return writeText;
}

async function findDelivery() {
  const title = await screen.findByRole("heading", { level: 2, name: "링크 전달" });
  const section = title.closest("section");
  if (!section) throw new Error("링크 전달 구역을 찾지 못했습니다.");
  return section;
}

describe("방문 조율 링크 전달 안내", () => {
  it("승인자와 고객에게 보내는 링크를 서로 다른 구역으로 나눠 누구에게 보내는지 설명한다", async () => {
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();
    const approver = within(delivery).getByRole("region", { name: "승인자에게 보내기" });
    const customer = within(delivery).getByRole("region", { name: "고객에게 보내기" });
    expect(within(approver).getByText(/세입자·소유자 등에게 보내는 링크/)).not.toBeNull();
    expect(within(customer).getByText(/방문하려는 고객에게 보내는 링크/)).not.toBeNull();
    // 자동 발송처럼 보이지 않도록 직접 전달한다는 안내를 둔다.
    expect(within(delivery).getByText(/사이로가 대신 보내 주지는 않습니다/)).not.toBeNull();
    expect(delivery.textContent).not.toMatch(/발송됨|발송 완료|전송됨/);
  });

  it("승인자가 없는 매물에는 승인자 지정 화면으로 가는 길을 안내한다", async () => {
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();
    // 기본 자료에서 501번 매물에만 승인자가 있다.
    expect(await within(delivery).findByText("박점유")).not.toBeNull();
    const guide = await within(delivery).findByRole("link", { name: "승인자 지정하러 가기" });
    expect(guide.getAttribute("href")).toBe("/properties/502/access-approvals");
    expect(within(delivery).getAllByText(/지정된 승인자가 없습니다/)).toHaveLength(1);
  });

  it("철회된 승인자는 지정된 승인자로 치지 않는다", async () => {
    setMockVisitState({
      approvals: [
        buildMockApproval({
          approvalId: 7001,
          propertyId: 501,
          revokedAt: "2026-11-10T09:00:00+09:00",
        }),
      ],
    });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();
    await waitFor(() =>
      expect(within(delivery).getAllByText(/지정된 승인자가 없습니다/)).toHaveLength(2),
    );
    expect(within(delivery).queryByText("박점유")).toBeNull();
    expect(within(delivery).queryByRole("button", { name: /승인자 링크 발급/ })).toBeNull();
  });

  it("승인자 링크 복사는 승인자 링크를, 고객 링크 복사는 고객 링크를 복사한다", async () => {
    const user = userEvent.setup();
    const writeText = mockClipboard();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();

    await user.click(
      await within(delivery).findByRole("button", { name: "박점유 승인자 링크 발급" }),
    );
    const approverDialog = await screen.findByRole("dialog", { name: "승인자 링크 · 박점유" });
    expect(within(approverDialog).getByText(/고객 링크가 아닙니다/)).not.toBeNull();
    const approverUrl = (within(approverDialog).getByLabelText("발급된 링크") as HTMLInputElement)
      .value;
    expect(approverUrl).toContain("/approver/");
    await user.click(within(approverDialog).getByRole("button", { name: "링크 복사" }));
    expect(writeText).toHaveBeenLastCalledWith(approverUrl);
    await user.click(within(approverDialog).getByRole("button", { name: "닫기" }));

    // 고객 링크는 고객 가능 시간 단계에서 따로 발급하고 다른 주소를 복사한다.
    await user.click(screen.getByRole("button", { name: "링크 재발급" }));
    const confirm = await screen.findByRole("dialog");
    await user.click(within(confirm).getByRole("button", { name: "재발급" }));
    const customerDialog = await screen.findByRole("dialog", { name: "고객 링크" });
    const customerUrl = (within(customerDialog).getByLabelText("발급된 링크") as HTMLInputElement)
      .value;
    expect(customerUrl).toContain("/visit-responses/");
    await user.click(within(customerDialog).getByRole("button", { name: "링크 복사" }));
    expect(writeText).toHaveBeenLastCalledWith(customerUrl);

    expect(approverUrl).not.toBe(customerUrl);
    expect(approverUrl).not.toContain("/visit-responses/");
    expect(customerUrl).not.toContain("/approver/");
  });

  it("승인자 링크를 재발급하기 전에 이전 링크가 막힌다고 확인한다", async () => {
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();
    await user.click(
      await within(delivery).findByRole("button", { name: "박점유 승인자 링크 발급" }),
    );
    const first = await screen.findByRole("dialog", { name: "승인자 링크 · 박점유" });
    await user.click(within(first).getByRole("button", { name: "닫기" }));
    // 같은 버튼의 더블 클릭 방지 시간이 지난 뒤 다시 누른다.
    vi.setSystemTime(Date.now() + 400);

    await user.click(
      await within(delivery).findByRole("button", { name: "박점유 승인자 링크 재발급" }),
    );
    const confirm = await screen.findByRole("dialog", {
      name: "승인자 링크를 재발급하시겠습니까?",
    });
    expect(within(confirm).getByText(/이전에 전달한 승인자 링크는 즉시/)).not.toBeNull();
  });

  it("승인자가 여러 명이면 한 명마다 따로 링크를 발급한다", async () => {
    setMockVisitState({
      approvals: [
        buildMockApproval({ approvalId: 7001, propertyId: 501, approverName: "박점유" }),
        buildMockApproval({
          approvalId: 7002,
          propertyId: 501,
          approverName: "최소유",
          approverType: "OWNER",
          approvalRole: "CO_APPROVER",
        }),
      ],
    });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();
    expect(
      await within(delivery).findByRole("button", { name: "박점유 승인자 링크 발급" }),
    ).not.toBeNull();
    expect(
      within(delivery).getByRole("button", { name: "최소유 승인자 링크 발급" }),
    ).not.toBeNull();
    expect(within(delivery).getByText("공동 승인자 링크는 읽기 전용입니다.")).not.toBeNull();
  });

  it("다른 사무소 매물은 승인자 지정을 요구하지 않고 해당 사무소가 전달한다고 안내한다", async () => {
    setMockVisitState({
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          status: "COORDINATABLE",
          candidateProperties: [
            buildMockCandidate({
              candidatePropertyId: 8021,
              propertyId: 9001,
              propertyName: "타사무소 오피스텔",
              crossOffice: true,
              ownerOfficeId: 77,
              ownerOfficeName: "행복공인중개사",
            }),
          ],
        }),
      ],
    });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();
    expect(within(delivery).queryByText(/지정된 승인자가 없습니다/)).toBeNull();
    expect(within(delivery).queryByRole("link", { name: "승인자 지정하러 가기" })).toBeNull();
    expect(
      within(delivery).getByText(/해당 매물을 등록한 사무소가 승인자 링크를 전달/),
    ).not.toBeNull();
  });

  it("신청을 받는 중에는 고객 링크를 새로 보낼 수 없는 이유를 보여준다", async () => {
    setMockVisitState({
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          status: "APPLYING",
          candidateProperties: [buildMockCandidate({ candidatePropertyId: 8011, propertyId: 501 })],
        }),
      ],
    });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();
    const customer = within(delivery).getByRole("region", { name: "고객에게 보내기" });
    expect(
      within(customer).getByText(/방문 신청을 받는 단계라 고객 링크를 새로 보낼 수 없습니다/),
    ).not.toBeNull();
    expect(within(customer).queryByRole("link", { name: "고객 링크 발급하러 가기" })).toBeNull();
  });

  it("끝난 조율에는 링크 전달 구역이 없다", async () => {
    setMockVisitState({
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          status: "CANCELLED",
          candidateProperties: [buildMockCandidate({ candidatePropertyId: 8011, propertyId: 501 })],
        }),
      ],
    });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    await screen.findByRole("heading", { level: 1, name: "김수요 고객 방문 조율" });
    expect(screen.queryByRole("heading", { name: "링크 전달" })).toBeNull();
  });

  it("중개보조원 화면에는 링크 전달 구역이 없다", async () => {
    setMockVisitState({ callerRole: "DEPUTY", deputyAssignedIds: [801] });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "DEPUTY" });
    await screen.findByRole("heading", { level: 1, name: "방문 조율 상세" });
    expect(screen.queryByRole("heading", { name: "링크 전달" })).toBeNull();
  });

  it("승인 기간이 끝난 승인자는 지정된 승인자로 세지 않고 발급 버튼 대신 새로 등록하라고 안내한다", async () => {
    setMockVisitState({
      approvals: [
        buildMockApproval({
          approvalId: 7001,
          propertyId: 501,
          validFrom: "2020-01-01T09:00:00+09:00",
          validUntil: "2020-02-01T09:00:00+09:00",
        }),
      ],
    });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();
    expect(await within(delivery).findByText("기간 만료")).not.toBeNull();
    expect(
      within(delivery).getByText(/승인 기간이 끝나 이 화면에서는 링크를 만들 수 없습니다/),
    ).not.toBeNull();
    expect(within(delivery).queryByRole("button", { name: /박점유/ })).toBeNull();
    // 같은 화면으로 가는 버튼이 겹치지 않도록 지정 안내 버튼만 두 매물에 하나씩 보인다.
    expect(within(delivery).getAllByRole("link", { name: "승인자 지정하러 가기" })).toHaveLength(2);
    expect(
      within(delivery).queryByRole("link", { name: "출입승인 새로 등록하러 가기" }),
    ).toBeNull();
    // 두 매물 모두 사용할 수 있는 승인자가 없다.
    expect(within(delivery).getAllByText(/지정된 승인자가 없습니다/)).toHaveLength(2);
  });

  it("링크 상태를 불러오지 못하면 이미 전달한 링크를 모르고 바꾸지 않도록 발급을 막는다", async () => {
    server.use(
      http.get(
        "/api/properties/:propertyId/access-approvals/:approvalId/approver-property-link",
        () => errorResponse(500, "INTERNAL_ERROR", "서버 오류"),
      ),
    );
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();
    expect(await within(delivery).findByText("링크 상태를 불러오지 못했습니다.")).not.toBeNull();
    const button = within(delivery).getByRole("button", { name: "박점유 승인자 링크 발급" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });

  it("읽기 전용 사무소에서는 승인자 링크 발급 버튼이 막힌다", async () => {
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, {
      role: "OWNER",
      isReadOnly: true,
    });
    const delivery = await findDelivery();
    const button = await within(delivery).findByRole("button", {
      name: "박점유 승인자 링크 발급",
    });
    expect(button.getAttribute("aria-disabled")).toBe("true");
  });

  it("방문이 확정되어 살아 있는 고객 링크가 있으면 발급하러 가라고 하지 않고 이유를 알려준다", async () => {
    setMockVisitState({
      coordinations: [
        buildMockCoordination({
          coordinationId: 801,
          status: "CONFIRMED",
          candidateProperties: [buildMockCandidate({ candidatePropertyId: 8011, propertyId: 501 })],
          customerLink: {
            linkId: 9001,
            issuedAt: "2026-11-10T09:00:00+09:00",
            expiresAt: "2099-01-01T00:00:00+09:00",
            revokedAt: null,
            responseVersion: 1,
          },
        }),
      ],
    });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();
    const customer = within(delivery).getByRole("region", { name: "고객에게 보내기" });
    expect(within(customer).getByText(/지금 쓸 수 있는 고객 링크가 있습니다/)).not.toBeNull();
    expect(within(customer).queryByRole("link", { name: "고객 링크 발급하러 가기" })).toBeNull();
  });

  it("승인자 링크를 재발급하면 이전과 다른 새 승인자 링크가 나온다", async () => {
    const user = userEvent.setup();
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();
    await user.click(
      await within(delivery).findByRole("button", { name: "박점유 승인자 링크 발급" }),
    );
    const first = await screen.findByRole("dialog", { name: "승인자 링크 · 박점유" });
    const firstUrl = (within(first).getByLabelText("발급된 링크") as HTMLInputElement).value;
    await user.click(within(first).getByRole("button", { name: "닫기" }));
    vi.setSystemTime(Date.now() + 400);

    await user.click(
      await within(delivery).findByRole("button", { name: "박점유 승인자 링크 재발급" }),
    );
    const confirm = await screen.findByRole("dialog", {
      name: "승인자 링크를 재발급하시겠습니까?",
    });
    await user.click(within(confirm).getByRole("button", { name: "재발급" }));
    const second = await screen.findByRole("dialog", { name: "승인자 링크 · 박점유" });
    const secondUrl = (within(second).getByLabelText("발급된 링크") as HTMLInputElement).value;
    expect(secondUrl).toContain("/approver/");
    expect(secondUrl).not.toBe(firstUrl);
  });

  it("사용할 수 있는 승인자와 기간이 끝난 승인자가 함께 있으면 끝난 쪽에만 새로 등록 안내를 붙인다", async () => {
    setMockVisitState({
      approvals: [
        buildMockApproval({ approvalId: 7001, propertyId: 501, approverName: "박점유" }),
        buildMockApproval({
          approvalId: 7002,
          propertyId: 501,
          approverName: "최이전",
          validFrom: "2020-01-01T09:00:00+09:00",
          validUntil: "2020-02-01T09:00:00+09:00",
        }),
      ],
    });
    renderOffice(<CoordinationDetailScreen coordinationId={801} />, { role: "OWNER" });
    const delivery = await findDelivery();
    expect(
      await within(delivery).findByRole("button", { name: "박점유 승인자 링크 발급" }),
    ).not.toBeNull();
    expect(within(delivery).queryByRole("button", { name: /최이전/ })).toBeNull();
    expect(
      within(delivery).getByRole("link", { name: "출입승인 새로 등록하러 가기" }),
    ).not.toBeNull();
  });
});
