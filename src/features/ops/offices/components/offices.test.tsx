// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { OpsSessionProvider } from "../../model/ops-session";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { mockOffices, resetOpsHomeMock } from "@/mocks/handlers/ops-home";
import { resetMockOpsSession, setMockOperatorRoles } from "@/mocks/handlers/ops-session";
import { server, startMockServer } from "@/mocks/server";
import { renderOpsScreen } from "../../home/testing/render-ops-screen";
import type { OpsRole } from "../../model/roles";
import { OfficeDetailWireSchema, OfficeListWireSchema } from "../api/wire";
import { OfficeDetailScreen } from "./office-detail-screen";
import { OfficesListScreen } from "./offices-list-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/ops/offices",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetMockOpsSession();
  resetOpsHomeMock();
});
afterAll(() => stopServer());

function renderList(roles: OpsRole[]) {
  setMockOperatorRoles(roles);
  return renderOpsScreen(<OfficesListScreen />, roles);
}

function renderDetail(roles: OpsRole[], officeId = 501) {
  setMockOperatorRoles(roles);
  return renderOpsScreen(<OfficeDetailScreen officeId={officeId} />, roles);
}

function emptyPage() {
  return HttpResponse.json({ items: [], page: 0, size: 25, totalElements: 0 });
}

describe("고객사 목록", () => {
  it("불러오는 동안 표를 로딩 상태로 보인다", () => {
    renderList(["OPS"]);
    expect(document.querySelector("[aria-busy='true']")).not.toBeNull();
  });

  it("사무소 정보와 인증·구독 상태와 구성원 수를 보인다", async () => {
    renderList(["OPS"]);
    expect(await screen.findByText("사이로중개")).not.toBeNull();
    expect(screen.getByText("한강공인중개사사무소")).not.toBeNull();
    expect(screen.getAllByText("인증 완료").length).toBeGreaterThan(0);
    const table = within(screen.getByRole("table"));
    expect(table.getByText("회수")).not.toBeNull();
    expect(table.getByText("유료 정상")).not.toBeNull();
    expect(table.getByText("체험")).not.toBeNull();
    expect(table.getByText("구독 없음")).not.toBeNull();
    expect(screen.getAllByText("3명").length).toBeGreaterThan(0);
  });

  it("업무 역할이면 사무소명이 상세 링크다", async () => {
    renderList(["SUPPORT"]);
    const link = await screen.findByRole("link", { name: "사이로중개" });
    expect(link.getAttribute("href")).toBe("/ops/offices/501");
  });

  it("경영조회는 목록만 보고 상세 링크는 없다", async () => {
    renderList(["EXEC_VIEW"]);
    expect(await screen.findByText("사이로중개")).not.toBeNull();
    expect(screen.queryByRole("link", { name: "사이로중개" })).toBeNull();
    expect(screen.getByText(/상세는 열 수 없습니다/)).not.toBeNull();
  });

  it("검색어를 적용하면 서버에 검색어를 보내 걸러진 결과를 보인다", async () => {
    const seen: string[] = [];
    server.use(
      http.get("/api/ops/offices", ({ request }) => {
        seen.push(new URL(request.url).search);
        return emptyPage();
      }),
    );
    renderList(["OPS"]);
    await waitFor(() => expect(seen.length).toBe(1));
    await userEvent.type(screen.getByLabelText("검색어"), "나눔");
    await userEvent.click(screen.getByRole("button", { name: "조회" }));
    await waitFor(() => expect(seen.length).toBe(2));
    expect(seen[1]).toContain("keyword=%EB%82%98%EB%88%94");
    expect(seen[0]).not.toContain("keyword");
  });

  it("하이픈이 든 사업자등록번호는 숫자 10자리로 바꿔 보낸다", async () => {
    const seen: string[] = [];
    server.use(
      http.get("/api/ops/offices", ({ request }) => {
        seen.push(new URL(request.url).searchParams.get("keyword") ?? "");
        return emptyPage();
      }),
    );
    renderList(["OPS"]);
    await waitFor(() => expect(seen.length).toBe(1));
    await userEvent.type(screen.getByLabelText("검색어"), " 123-45-67890 ");
    await userEvent.click(screen.getByRole("button", { name: "조회" }));
    await waitFor(() => expect(seen.length).toBe(2));
    expect(seen[1]).toBe("1234567890");
  });

  it("개설등록번호와 이름 속 숫자, 일부만 쓴 번호는 하이픈을 지우지 않고 보낸다", async () => {
    const seen: string[] = [];
    server.use(
      http.get("/api/ops/offices", ({ request }) => {
        seen.push(new URL(request.url).searchParams.get("keyword") ?? "");
        return emptyPage();
      }),
    );
    renderList(["OPS"]);
    await waitFor(() => expect(seen.length).toBe(1));
    const field = screen.getByLabelText("검색어");
    for (const [index, text] of ["11110-2026-00001", "1-2호점", "123-45", "1234567890"].entries()) {
      await userEvent.clear(field);
      await userEvent.type(field, text);
      await userEvent.click(screen.getByRole("button", { name: "조회" }));
      await waitFor(() => expect(seen.length).toBe(index + 2));
    }
    expect(seen.slice(1)).toEqual(["11110-2026-00001", "1-2호점", "123-45", "1234567890"]);
  });

  it("검색 결과가 없으면 빈 목록 안내를 보인다", async () => {
    renderList(["OPS"]);
    await screen.findByText("사이로중개");
    await userEvent.type(screen.getByLabelText("검색어"), "없는사무소");
    await userEvent.click(screen.getByRole("button", { name: "조회" }));
    expect(await screen.findByText("조건에 맞는 사무소가 없습니다.")).not.toBeNull();
  });

  it("인증 상태와 구독 상태 필터를 적용한다", async () => {
    renderList(["OPS"]);
    await screen.findByText("사이로중개");
    await userEvent.selectOptions(screen.getByLabelText("인증 상태"), "REVOKED");
    await userEvent.click(screen.getByRole("button", { name: "조회" }));
    await waitFor(() => expect(screen.queryByText("사이로중개")).toBeNull());
    expect(screen.getByText("한강공인중개사사무소")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "초기화" }));
    expect(await screen.findByText("사이로중개")).not.toBeNull();
    await userEvent.selectOptions(screen.getByLabelText("구독 상태"), "TRIAL");
    await userEvent.click(screen.getByRole("button", { name: "조회" }));
    await waitFor(() => expect(screen.queryByText("사이로중개")).toBeNull());
    expect(screen.getByText("나눔공인중개사사무소")).not.toBeNull();
  });

  it("서버 오류가 나면 오류와 다시 시도를 보이고 다시 시도하면 불러온다", async () => {
    server.use(http.get("/api/ops/offices", () => mockErrors.server(), { once: true }));
    renderList(["OPS"]);
    await userEvent.click(await screen.findByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("사이로중개")).not.toBeNull();
  });

  it("권한이 없다는 응답은 역할 안내 문구로 보인다", async () => {
    server.use(http.get("/api/ops/offices", () => mockErrors.forbidden()));
    renderList(["OPS"]);
    expect((await screen.findByRole("alert")).textContent).toContain("운영 역할이 아닙니다");
  });

  it("조회 조건에 맞는 건이 하나도 없으면 빈 목록 안내를 보인다", async () => {
    server.use(http.get("/api/ops/offices", () => emptyPage()));
    renderList(["OPS"]);
    expect(await screen.findByText("조건에 맞는 사무소가 없습니다.")).not.toBeNull();
  });
});

describe("고객사 상세", () => {
  it("마스킹된 기본 정보와 원문 조회 요청 링크를 보인다", async () => {
    renderDetail(["SUPPORT"]);
    expect(await screen.findByText("123-45-*****")).not.toBeNull();
    expect(screen.getByText("010-****-1234")).not.toBeNull();
    expect(screen.getByText(/마스킹된 운영 메타데이터만/)).not.toBeNull();
    const link = screen.getByRole("link", { name: "원문 조회 요청" });
    expect(link.getAttribute("href")).toBe(
      "/ops/raw-access/new?targetType=OFFICE&targetId=501&officeId=501",
    );
  });

  it("구독과 반환·보관 권한 요약을 보인다", async () => {
    const office = mockOffices.items[0];
    if (!office) throw new Error("모의 사무소가 없습니다.");
    office.detail.returnGrant = {
      grantId: 1,
      grantedAt: "2026-10-01T09:00:00+09:00",
      expiresAt: "2026-10-31T09:00:00+09:00",
      revokedAt: null,
    };
    renderDetail(["SUPPORT"]);
    expect(await screen.findByText("유료 정상")).not.toBeNull();
    expect(screen.getByText("요금제").nextElementSibling?.textContent).toBe(
      "다인 구간(현재 이용 인원 기준)",
    );
    expect(screen.getByText(/2026-10-01 09:00 발급, 2026-10-31 09:00 만료/)).not.toBeNull();
    expect(screen.getByText("보관 권한").nextElementSibling?.textContent).toBe("발급 이력 없음");
  });

  it("구독이 없는 사무소는 구독 없음으로 보인다", async () => {
    renderDetail(["SUPPORT"], 502);
    expect(await screen.findByText("구독 없음")).not.toBeNull();
    expect(screen.getByText("회수")).not.toBeNull();
    expect(screen.getByText("요금제").nextElementSibling?.textContent).toBe("-");
  });

  it.each([
    ["SOLO", "1인 구간(현재 이용 인원 기준)"],
    ["ENTERPRISE", "기업"],
    ["UNRECOGNIZED_PLAN", "확인 필요"],
  ])("요금제 %s는 고객사 상세에서 %s로 보인다", async (plan, label) => {
    const office = mockOffices.items[0];
    if (!office?.detail.subscription) throw new Error("모의 구독이 없습니다.");
    office.detail.subscription.plan = plan;
    renderDetail(["BILLING"]);
    const term = await screen.findByText("요금제");
    expect(term.nextElementSibling?.textContent).toBe(label);
  });

  it("결제 전 구독은 현재 기간 종료가 없어도 상세를 열고 미정으로 보인다", async () => {
    const office = mockOffices.items[0];
    if (!office?.detail.subscription) throw new Error("모의 구독이 없습니다.");
    office.detail.subscription = {
      ...office.detail.subscription,
      status: "PRE_PAYMENT",
      plan: "SOLO",
      currentPeriodEnd: null,
    };
    renderDetail(["SUPPORT"]);
    await screen.findByText("현재 기간 종료");
    expect(screen.getByText("요금제").nextElementSibling?.textContent).toBe(
      "결제 전이라 확정되지 않음",
    );
    expect(screen.getByText("현재 기간 종료").nextElementSibling?.textContent).toBe("미정");
  });

  it("심사담당은 인증 완료 사무소의 인증을 고객사 상세에서 회수한다", async () => {
    server.use(
      http.post("/api/ops/offices/501/revoke", () =>
        HttpResponse.json({ officeId: 501, registrationId: 9, registrationStatus: "REVOKED" }),
      ),
    );
    renderDetail(["REVIEW", "OPS"]);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "사무소 인증 회수" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("회수 사유"), "허위 서류 확인");
    await user.click(within(dialog).getByLabelText("되돌릴 수 없음을 확인했습니다"));
    await user.click(within(dialog).getByRole("button", { name: "인증 회수" }));
    expect(await screen.findByText("사무소 인증을 회수했습니다.")).not.toBeNull();
  });

  it("심사담당이 아니면 인증 회수 버튼이 없다", async () => {
    renderDetail(["SUPPORT"]);
    await screen.findByText("현재 기간 종료");
    expect(screen.queryByRole("button", { name: "사무소 인증 회수" })).toBeNull();
  });

  it("인증 이력 탭이 기본이고 구성원과 고용명부 탭으로 바꿀 수 있다", async () => {
    renderDetail(["SUPPORT"]);
    expect(await screen.findByRole("list", { name: "인증 이력" })).not.toBeNull();
    expect(screen.getByText("서류 확인 완료")).not.toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "구성원" }));
    expect(screen.getByRole("table", { name: "구성원 목록" })).not.toBeNull();
    expect(screen.getByText("대표")).not.toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "고용명부 현황" }));
    expect(screen.getByText("2명")).not.toBeNull();
    expect(screen.getByText(/개인 식별 값은 보이지 않습니다/)).not.toBeNull();
  });

  it("해당 역할이 없으면 청구·문의·이전·운영이력 탭을 숨기고 목록 API도 부르지 않는다", async () => {
    let called = 0;
    const count = () => {
      called += 1;
      return emptyPage();
    };
    server.use(
      http.get("/api/ops/billing/invoices", count),
      http.get("/api/ops/support-inquiries", count),
      http.get("/api/ops/import-support-requests", count),
      http.get("/api/ops/audit-log", count),
    );
    renderDetail(["REVIEW"]);
    await screen.findByText("123-45-*****");
    const tabs = screen.getAllByRole("tab").map((tab) => tab.textContent);
    expect(tabs).toEqual(["인증 이력", "구성원", "고용명부 현황"]);
    expect(called).toBe(0);
  });

  it("결제담당에게만 청구 탭이 보이고 청구서 목록을 불러온다", async () => {
    const seen: string[] = [];
    server.use(
      http.get("/api/ops/billing/invoices", ({ request }) => {
        seen.push(new URL(request.url).search);
        return HttpResponse.json({
          items: [
            {
              invoiceId: 31,
              officeId: 501,
              subscriptionId: 1,
              billingPeriodStart: "2026-10-01T00:00:00+09:00",
              billingPeriodEnd: "2026-11-01T00:00:00+09:00",
              amount: 30000,
              memberCountSnapshot: 3,
              unitPriceSnapshot: 10000,
              vatIncludedAmount: 33000,
              priceVersion: "A",
              consentVersion: "A",
              consentAmountLimit: 40000,
              consentedAt: "2026-09-30T09:00:00+09:00",
              purchaseConsentId: 5,
              status: "PAID",
              dueAt: "2026-10-05T00:00:00+09:00",
              paidAt: "2026-10-02T00:00:00+09:00",
              createdAt: "2026-10-01T00:00:00+09:00",
            },
          ],
          page: 0,
          size: 25,
          totalElements: 1,
        });
      }),
    );
    renderDetail(["BILLING"]);
    await userEvent.click(await screen.findByRole("tab", { name: "청구" }));
    expect(await screen.findByText("33,000원")).not.toBeNull();
    expect(screen.getByText("결제 완료")).not.toBeNull();
    expect(seen[0]).toContain("officeId=501");
    expect(screen.queryByRole("tab", { name: "문의" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "운영이력" })).toBeNull();
  });

  it("청구 탭이 비어 있으면 빈 목록 안내를 보인다", async () => {
    server.use(http.get("/api/ops/billing/invoices", () => emptyPage()));
    renderDetail(["BILLING"]);
    await userEvent.click(await screen.findByRole("tab", { name: "청구" }));
    expect(await screen.findByText("이 사무소의 청구서가 없습니다.")).not.toBeNull();
  });

  it("고객지원에게는 문의 탭이 보이고 사무소 조건으로 불러온다", async () => {
    const seen: string[] = [];
    server.use(
      http.get("/api/ops/support-inquiries", ({ request }) => {
        seen.push(new URL(request.url).search);
        return emptyPage();
      }),
    );
    renderDetail(["SUPPORT"]);
    await userEvent.click(await screen.findByRole("tab", { name: "문의" }));
    expect(await screen.findByText("이 사무소의 문의가 없습니다.")).not.toBeNull();
    expect(seen[0]).toContain("officeId=501");
    expect(screen.queryByRole("tab", { name: "청구" })).toBeNull();
  });

  it("이전담당에게는 이전 탭이 보인다", async () => {
    const seen: string[] = [];
    server.use(
      http.get("/api/ops/import-support-requests", ({ request }) => {
        seen.push(new URL(request.url).search);
        return emptyPage();
      }),
    );
    renderDetail(["MIGRATION"]);
    await userEvent.click(await screen.findByRole("tab", { name: "이전" }));
    expect(await screen.findByText("이 사무소의 이전 지원 신청이 없습니다.")).not.toBeNull();
    expect(seen[0]).toContain("officeId=501");
  });

  it("보안관리자에게는 운영이력 탭이 보이고 사무소 대상 감사 이력을 불러온다", async () => {
    const seen: string[] = [];
    server.use(
      http.get("/api/ops/audit-log", ({ request }) => {
        seen.push(new URL(request.url).search);
        return HttpResponse.json({
          items: [
            {
              auditId: 1,
              operatorAccountId: 1,
              operatorName: "운영 김사이",
              actionType: "OFFICE_REVOKED",
              targetType: "OFFICE",
              targetId: 501,
              detail: "허위 확인",
              createdAt: "2026-11-01T09:00:00+09:00",
            },
          ],
          page: 0,
          size: 25,
          totalElements: 1,
        });
      }),
    );
    renderDetail(["SECURITY_ADMIN"]);
    await userEvent.click(await screen.findByRole("tab", { name: "운영이력" }));
    expect(await screen.findByText("OFFICE_REVOKED")).not.toBeNull();
    expect(seen[0]).toContain("targetType=OFFICE");
    expect(seen[0]).toContain("targetId=501");
  });

  it("탭 목록을 불러오지 못하면 탭 안에서 오류와 다시 시도를 보인다", async () => {
    server.use(http.get("/api/ops/billing/invoices", () => emptyPage()));
    server.use(http.get("/api/ops/billing/invoices", () => mockErrors.server(), { once: true }));
    renderDetail(["BILLING"]);
    await userEvent.click(await screen.findByRole("tab", { name: "청구" }));
    const panel = await screen.findByRole("tabpanel");
    expect(await within(panel).findByRole("button", { name: "다시 시도" })).not.toBeNull();
  });

  it("경영조회만 있으면 상세를 열 수 없고 상세 API도 부르지 않는다", async () => {
    let called = false;
    server.use(
      http.get("/api/ops/offices/:officeId", () => {
        called = true;
        return mockErrors.forbidden();
      }),
    );
    renderDetail(["EXEC_VIEW"]);
    expect(screen.getByRole("alert").textContent).toContain(
      "이 화면을 볼 수 있는 운영 역할이 아닙니다",
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(called).toBe(false);
  });

  it("없는 사무소는 찾을 수 없다고 안내한다", async () => {
    renderDetail(["SUPPORT"], 999);
    expect(
      await screen.findByRole("heading", { name: "페이지를 찾을 수 없습니다" }),
    ).not.toBeNull();
  });

  it("서버 오류는 다시 시도로 복구할 수 있다", async () => {
    server.use(http.get("/api/ops/offices/:officeId", () => mockErrors.server(), { once: true }));
    renderDetail(["SUPPORT"]);
    await userEvent.click(await screen.findByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("123-45-*****")).not.toBeNull();
  });

  it("불러오는 동안 로딩 안내를 보인다", () => {
    renderDetail(["SUPPORT"]);
    expect(screen.getByText("사무소 정보를 불러오는 중입니다.")).not.toBeNull();
  });
});

describe("사무소별 실결제", () => {
  const path = "/api/ops/billing/live-billing-offices/501";
  const closed = {
    officeId: 501,
    officeName: "사이로중개",
    open: false,
    allowedByEnvironment: false,
    firstPaymentCompleted: false,
    lastAction: null,
    recordedAt: null,
  };
  const open = {
    ...closed,
    open: true,
    lastAction: "OPEN",
    recordedAt: "2026-12-01T09:00:00+09:00",
  };
  async function lookup() {
    server.use(http.get("/api/ops/billing/invoices", () => emptyPage()));
    renderDetail(["BILLING"]);
    await userEvent.click(await screen.findByRole("tab", { name: "청구" }));
    await userEvent.click(await screen.findByRole("button", { name: "실결제 상태 조회" }));
  }
  async function review(action = "개방") {
    await userEvent.type(
      await screen.findByRole("textbox", { name: /변경 사유/ }),
      "  승인 확인  ",
    );
    await userEvent.click(screen.getByRole("button", { name: action + " 검토" }));
    expect(screen.getByText(/사무소 ID 501/)).toBeTruthy();
    expect(screen.queryByText(/비공개 원본명/)).toBeNull();
    const button = screen.getByRole("button", { name: action + " 확정" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await userEvent.click(screen.getByRole("checkbox", { name: /확인했습니다/ }));
    return button;
  }
  it("개방 전후 상태를 재조회하고 대상 사무소에만 한 번 요청한다", async () => {
    const calls: unknown[] = [];
    let reads = 0;
    server.use(
      http.get(path, () => {
        reads++;
        return HttpResponse.json(calls.length ? open : closed);
      }),
      http.post(path + "/open", async ({ request }) => {
        calls.push(await request.json());
        return HttpResponse.json(open);
      }),
    );
    await lookup();
    await userEvent.dblClick(await review());
    expect(await screen.findByText(/개별 실결제 설정을 열었습니다/)).toBeTruthy();
    expect(calls).toEqual([{ reason: "승인 확인" }]);
    expect(reads).toBe(3);
  });
  it("이미 결제한 사무소를 닫을 때 제한을 확인한 후 명시적 동의를 보낸다", async () => {
    const calls: unknown[] = [];
    const after = {
      ...closed,
      firstPaymentCompleted: true,
      lastAction: "CLOSE",
      recordedAt: "2026-12-01T10:00:00Z",
    };
    server.use(
      http.get(path, () =>
        HttpResponse.json(calls.length ? after : { ...open, firstPaymentCompleted: true }),
      ),
      http.post(path + "/close", async ({ request }) => {
        calls.push(await request.json());
        return HttpResponse.json(after);
      }),
    );
    await lookup();
    const button = await review("닫기");
    expect(screen.getByText(/카드 재등록이 제한/)).toBeTruthy();
    await userEvent.click(button);
    expect(await screen.findByText(/개별 개방 설정을 닫았습니다/)).toBeTruthy();
    expect(calls).toEqual([{ reason: "승인 확인", confirmOpenPaidSubscription: true }]);
  });
  it("다른 사무소의 응답은 거부한다", async () => {
    server.use(http.get(path, () => HttpResponse.json({ ...closed, officeId: 502 })));
    await lookup();
    expect(await screen.findByText(/개별 실결제 상태를 확인하지 못했습니다/)).toBeTruthy();
    expect(screen.queryByText("개방 검토")).toBeNull();
  });
  it("환경에서 이미 허용한 사무소는 중복 개방하지 않는다", async () => {
    server.use(http.get(path, () => HttpResponse.json({ ...closed, allowedByEnvironment: true })));
    await lookup();
    expect(await screen.findByText(/환경 설정으로 허용돼/)).toBeTruthy();
    expect(screen.queryByText("개방 검토")).toBeNull();
  });
  it("검토 중 대상 상태가 바뀌면 요청을 차단한다", async () => {
    let reads = 0;
    const post = vi.fn(() => HttpResponse.json(open));
    server.use(
      http.get(path, () => HttpResponse.json(reads++ ? open : closed)),
      http.post(path + "/open", post),
    );
    await lookup();
    await userEvent.click(await review());
    expect(await screen.findByText(/사무소 상태가 변경됐습니다/)).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
  it("운영자 계정이 바뀌면 기존 사유와 검토 확인을 지운다", async () => {
    server.use(
      http.get(path, () => HttpResponse.json(closed)),
      http.get("/api/ops/billing/invoices", () => emptyPage()),
    );
    const { rerender, queryClient } = renderDetail(["BILLING"]);
    await userEvent.click(await screen.findByRole("tab", { name: "청구" }));
    await userEvent.click(await screen.findByRole("button", { name: "실결제 상태 조회" }));
    await review();
    rerender(
      <QueryClientProvider client={queryClient}>
        <OpsSessionProvider value={{ operatorId: 2, name: "운영", roles: ["BILLING"] }}>
          <OfficeDetailScreen officeId={501} />
        </OpsSessionProvider>
      </QueryClientProvider>,
    );
    expect(screen.queryByText("개방 확정")).toBeNull();
    expect(screen.queryByText("승인 확인")).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "실결제 상태 조회" }));
    expect(
      ((await screen.findByRole("textbox", { name: /변경 사유/ })) as HTMLTextAreaElement).value,
    ).toBe("");
  });
  it("다른 운영자로 세션이 바뀌면 개방하지 않는다", async () => {
    const post = vi.fn(() => HttpResponse.json(open));
    server.use(
      http.get(path, () => HttpResponse.json(closed)),
      http.post(path + "/open", post),
    );
    await lookup();
    const button = await review();
    server.use(
      http.get("/api/ops/me", () =>
        HttpResponse.json({ operatorId: 2, name: "운영", roles: ["BILLING"] }),
      ),
    );
    await userEvent.click(button);
    expect(await screen.findByText(/운영자 권한 또는 사무소 정보/)).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
  it("승인이 회수되면 검토한 개방을 중단한다", async () => {
    const post = vi.fn(() => HttpResponse.json(open));
    server.use(
      http.get(path, () => HttpResponse.json(closed)),
      http.post(path + "/open", post),
    );
    await lookup();
    const button = await review();
    server.use(
      http.get("/api/ops/offices/501", () =>
        HttpResponse.json({ ...mockOffices.items[0]?.detail, registrationStatus: "REVOKED" }),
      ),
    );
    await userEvent.click(button);
    expect(await screen.findByText(/운영자 권한 또는 사무소 정보/)).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
  it("사무소 이름이 다르면 편집을 막고 응답의 이름은 노출하지 않는다", async () => {
    server.use(http.get(path, () => HttpResponse.json({ ...closed, officeName: "비공개 원본명" })));
    await lookup();
    expect(await screen.findByText(/사무소 정보가 다릅니다/)).toBeTruthy();
    expect(screen.queryByText("개방 검토")).toBeNull();
    expect(screen.queryByText(/비공개 원본명/)).toBeNull();
  });
  it("재인증 요청에서 저장을 재시도하지 않고 확인 창을 연다", async () => {
    const post = vi.fn(() =>
      HttpResponse.json({ code: "STEP_UP_REQUIRED", message: "step up" }, { status: 401 }),
    );
    server.use(
      http.get(path, () => HttpResponse.json(closed)),
      http.post(path + "/open", post),
    );
    await lookup();
    await userEvent.click(await review());
    expect(await screen.findByText("운영자 재인증")).toBeTruthy();
    expect(post).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("개방 확정")).toBeNull();
  });
  it("입력 거절을 미확정으로 안내하지 않는다", async () => {
    server.use(
      http.get(path, () => HttpResponse.json(closed)),
      http.post(path + "/open", () => HttpResponse.json({}, { status: 400 })),
    );
    await lookup();
    await userEvent.click(await review());
    expect(await screen.findByText(/요청이 거절됐습니다/)).toBeTruthy();
  });
  it.each(["응답 유실", "변경 후 재조회 불일치", "재인증 필요"])(
    "%s 시 재전송과 성공 안내를 막는다",
    async (kind) => {
      const post = vi.fn(() =>
        kind === "응답 유실"
          ? HttpResponse.error()
          : kind === "재인증 필요"
            ? HttpResponse.json({}, { status: 403 })
            : HttpResponse.json(open),
      );
      server.use(
        http.get(path, () => HttpResponse.json(closed)),
        http.post(path + "/open", post),
      );
      await lookup();
      await userEvent.click(await review());
      expect(
        await screen.findByText(
          kind === "재인증 필요" ? /다시 인증한 후/ : /변경 결과를 확인하지 못했습니다/,
        ),
      ).toBeTruthy();
      expect(post).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("개방 확정")).toBeNull();
      expect(screen.queryByText("개방 검토")).toBeNull();
    },
  );
});

describe("OPS 내부 시험 사무소 구분", () => {
  const blank = {
    representativeName: null,
    phone: null,
    businessRegistrationNumber: null,
    realEstateLicenseNumber: null,
    registrationAuthority: null,
    address: null,
  };
  function fixtures() {
    const example = mockOffices.items[0]?.detail;
    if (!example) throw new Error("모의 사무소가 없습니다.");
    return {
      ordinary: example,
      internal: {
        ...example,
        ...blank,
        name: "합성 사무소",
        internalTest: true,
        registrationHistory: [],
      },
    };
  }
  it("한 페이지의 일반 사무소와 내부 시험을 구분하고 실제 등록번호로 표시하지 않는다", async () => {
    const { ordinary, internal } = fixtures();
    server.use(
      http.get("/api/ops/offices", () =>
        HttpResponse.json({
          items: [ordinary, { ...internal, officeId: 911 }],
          page: 0,
          size: 25,
          totalElements: 2,
        }),
      ),
    );
    renderList(["OPS"]);
    const link = await screen.findByText(internal.name);
    expect(screen.getByText(ordinary.name)).toBeTruthy();
    const row = link.closest("tr");
    expect(row?.textContent).toContain("내부 시험");
    expect(row?.textContent).not.toContain("인증 완료");
    expect(row?.textContent).not.toContain(ordinary.businessRegistrationNumber);
  });
  it("내부 시험의 기본 정보와 개별 결제 안내를 구분하고 일반 인증 회수를 제공하지 않는다", async () => {
    const { internal } = fixtures();
    server.use(
      http.get("/api/ops/offices/501", () => HttpResponse.json(internal)),
      http.get("/api/ops/billing/invoices", () => emptyPage()),
    );
    renderDetail(["BILLING", "REVIEW"]);
    expect(await screen.findByText("내부 시험")).toBeTruthy();
    expect(screen.getAllByText("해당 없음").length).toBeGreaterThanOrEqual(6);
    expect(screen.queryByRole("button", { name: "사무소 인증 회수" })).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "청구" }));
    expect(await screen.findByText(/별도 결제 허용과 개별 개방/)).toBeTruthy();
  });
  it.each([
    [false, false],
    [false, true],
    [true, true],
    [true, false],
  ])("내부 시험 별도 결제 허용 %s, 개별 개방 %s 조합을 적용한다", async (allowed, open) => {
    const { internal } = fixtures();
    const path = "/api/ops/billing/live-billing-offices/501";
    server.use(
      http.get("/api/ops/offices/501", () => HttpResponse.json(internal)),
      http.get("/api/ops/billing/invoices", () => emptyPage()),
      http.get(path, () =>
        HttpResponse.json({
          officeId: 501,
          officeName: internal.name,
          open,
          allowedByEnvironment: allowed,
          firstPaymentCompleted: false,
          lastAction: open ? "OPEN" : null,
        }),
      ),
    );
    renderDetail(["BILLING"]);
    await userEvent.click(await screen.findByRole("tab", { name: "청구" }));
    await userEvent.click(await screen.findByRole("button", { name: "실결제 상태 조회" }));
    expect(await screen.findByText(/닫기 추가 확인/)).toBeTruthy();
    expect(!!screen.queryByRole("button", { name: "개방 검토" })).toBe(allowed && !open);
    expect(!!screen.queryByRole("button", { name: "닫기 검토" })).toBe(open);
    expect(screen.queryByText(/닫아도 수동 결제가 가능/)).toBeNull();
    if (!allowed) expect(screen.getByText(/별도 결제 허용이 없어/)).toBeTruthy();
    if (open) expect(screen.getByText(/수동 결제가 중단됩니다/)).toBeTruthy();
  });
  it("표식이 없거나 거짓인 경우 필수 등록 정보를 생략할 수 없다", () => {
    const { ordinary, internal } = fixtures();
    for (const marker of [false, undefined, "true", null]) {
      const invalid = { ...internal, internalTest: marker };
      expect(OfficeDetailWireSchema.safeParse(invalid).success).toBe(false);
      expect(
        OfficeListWireSchema.safeParse({ items: [invalid], page: 0, size: 25, totalElements: 1 })
          .success,
      ).toBe(false);
    }
    expect(OfficeDetailWireSchema.safeParse({ ...ordinary, internalTest: false }).success).toBe(
      true,
    );
  });
  it("내부 시험으로 분류한 기존 사무소가 섞여 있어도 목록 전체를 보여 준다", async () => {
    const { ordinary, internal } = fixtures();
    server.use(
      http.get("/api/ops/offices", () =>
        HttpResponse.json({
          items: [
            ordinary,
            { ...ordinary, officeId: 911, name: "분류한 기존 사무소", internalTest: true },
            { ...internal, officeId: 912 },
          ],
          page: 0,
          size: 25,
          totalElements: 3,
        }),
      ),
    );
    renderList(["OPS"]);
    const row = (await screen.findByText("분류한 기존 사무소")).closest("tr");
    expect(row?.textContent).toContain("내부 시험");
    expect(row?.textContent).toContain(ordinary.businessRegistrationNumber);
    expect(screen.getByText(ordinary.name)).toBeTruthy();
    expect(screen.getByText(internal.name)).toBeTruthy();
    expect(screen.queryByText("목록을 불러오지 못했습니다.")).toBeNull();
  });
  it("내부 시험으로 분류한 기존 사무소의 상세를 등록 정보와 함께 보여 준다", async () => {
    const { ordinary } = fixtures();
    server.use(
      http.get("/api/ops/offices/501", () =>
        HttpResponse.json({ ...ordinary, internalTest: true }),
      ),
      http.get("/api/ops/billing/invoices", () => emptyPage()),
    );
    renderDetail(["BILLING", "REVIEW"]);
    expect(await screen.findByText("내부 시험")).toBeTruthy();
    expect(screen.getByText(ordinary.businessRegistrationNumber)).toBeTruthy();
    expect(screen.queryByText("해당 없음")).toBeNull();
    expect(screen.queryByRole("button", { name: "사무소 인증 회수" })).toBeNull();
  });
});
