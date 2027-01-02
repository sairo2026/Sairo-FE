// @vitest-environment jsdom
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { resetMockRegistrations } from "@/mocks/handlers/ops-registrations";
import { resetMockOpsSession } from "@/mocks/handlers/ops-session";
import { server, startMockServer } from "@/mocks/server";
import { setStepUpHandler } from "@/shared/api/auth-events";
import { createQueryClient } from "@/shared/api/query-client";
import { OpsSessionProvider } from "../model/ops-session";
import type { OpsRole } from "../model/roles";
import { RegistrationDetailScreen } from "./registration-detail";
import { RegistrationQueueScreen } from "./registration-queue";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/ops/registrations",
  useSearchParams: () => new URLSearchParams(),
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  setStepUpHandler(null);
  server.resetHandlers();
  resetMockOpsSession();
  resetMockRegistrations();
  vi.restoreAllMocks();
});
afterAll(() => stopServer());

function renderOps(ui: ReactNode, roles: OpsRole[] = ["REVIEW"]) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <OpsSessionProvider value={{ operatorId: 1, name: "운영 김사이", roles }}>
        {ui}
      </OpsSessionProvider>
    </QueryClientProvider>,
  );
}

describe("인증 심사 큐", () => {
  it("로딩 뒤 심사 대기 신청만 보인다", async () => {
    renderOps(<RegistrationQueueScreen />);
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(await screen.findByText("한강공인중개사사무소")).toBeTruthy();
    expect(screen.getByText("북악부동산")).toBeTruthy();
    expect(screen.queryByText("남산공인중개사")).toBeNull();
  });

  it("상태를 고르지 않으면 오래된 신청이 먼저 나온다", async () => {
    renderOps(<RegistrationQueueScreen />);
    await screen.findByText("한강공인중개사사무소");
    const names = screen.getAllByRole("link").map((link) => link.textContent);
    expect(names).toEqual(["101", "102"]);
  });

  it("접수 후 72시간이 지난 심사 대기 건에만 기한 초과를 표시한다", async () => {
    renderOps(<RegistrationQueueScreen />);
    await screen.findByText("한강공인중개사사무소");
    expect(screen.getAllByText("기한 초과")).toHaveLength(1);
  });

  it("상태 필터로 보완 요청 건을 조회한다", async () => {
    const user = userEvent.setup();
    renderOps(<RegistrationQueueScreen />);
    await screen.findByText("한강공인중개사사무소");
    await user.selectOptions(screen.getByLabelText("상태"), "SUPPLEMENT_REQUESTED");
    await user.click(screen.getByRole("button", { name: "조회" }));
    expect(await screen.findByText("남산공인중개사")).toBeTruthy();
    expect(screen.queryByText("한강공인중개사사무소")).toBeNull();
  });

  it("해당 신청이 없으면 빈 목록 안내를 보인다", async () => {
    const user = userEvent.setup();
    renderOps(<RegistrationQueueScreen />);
    await screen.findByText("한강공인중개사사무소");
    await user.selectOptions(screen.getByLabelText("상태"), "CANCELLED");
    await user.click(screen.getByRole("button", { name: "조회" }));
    expect(await screen.findByText("심사할 인증 신청이 없습니다.")).toBeTruthy();
  });

  it("서버 오류는 안내하고 다시 시도하면 불러온다", async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(
      http.get("/api/ops/office-registrations", () => (fail ? mockErrors.server() : undefined)),
    );
    renderOps(<RegistrationQueueScreen />);
    expect(await screen.findByText(/서버에서 요청을 처리하지 못했습니다/)).toBeTruthy();
    fail = false;
    await user.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("한강공인중개사사무소")).toBeTruthy();
  });

  it("요청 한도를 넘으면 안내한다", async () => {
    server.use(http.get("/api/ops/office-registrations", () => mockErrors.rateLimited(30)));
    renderOps(<RegistrationQueueScreen />);
    expect(await screen.findByText(/요청이 너무 많습니다/)).toBeTruthy();
  });

  it("심사담당이 아니면 화면 대신 접근 불가 안내를 보인다", () => {
    renderOps(<RegistrationQueueScreen />, ["SUPPORT"]);
    expect(screen.getByRole("alert").textContent).toContain("심사담당");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("서버가 403을 돌려주면 접근 불가를 알린다", async () => {
    server.use(http.get("/api/ops/office-registrations", () => mockErrors.forbidden()));
    renderOps(<RegistrationQueueScreen />);
    expect(await screen.findByText("이 처리를 할 수 있는 운영 역할이 아닙니다.")).toBeTruthy();
  });
});

describe("사무소 정보 변경 신청 탭", () => {
  async function openTab() {
    const user = userEvent.setup();
    renderOps(<RegistrationQueueScreen />);
    await user.click(await screen.findByRole("tab", { name: "사무소 정보 변경 신청" }));
    return user;
  }

  it("변경 종류와 신청 값을 보인다", async () => {
    await openTab();
    expect(await screen.findByText("주소")).toBeTruthy();
    expect(screen.getByText(/서울특별시 종로구 새주소 1/)).toBeTruthy();
    expect(screen.getByText("대표자")).toBeTruthy();
  });

  it("승인하면 목록에서 사라지고 안내한다", async () => {
    const user = await openTab();
    await screen.findByText(/새주소 1/);
    await user.click(screen.getByRole("button", { name: "변경 신청 301 승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "승인" }));
    expect(await screen.findByText("변경 신청을 승인했습니다.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText(/새주소 1/)).toBeNull());
  });

  it("반려는 사유가 있어야 하고 처리하면 안내한다", async () => {
    const user = await openTab();
    await screen.findByText(/새주소 1/);
    await user.click(screen.getByRole("button", { name: "변경 신청 301 반려" }));
    const dialog = screen.getByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "반려" });
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    expect(
      within(dialog).getByText("반려 사유는 해당 사무소 대표가 확인할 수 있습니다."),
    ).toBeTruthy();
    await user.type(
      within(dialog).getByLabelText("반려 사유(사무소 대표에게 표시)"),
      "증빙이 부족합니다",
    );
    await user.click(submit);
    expect(await screen.findByText("변경 신청을 반려했습니다.")).toBeTruthy();
  });

  it("이미 처리된 신청을 승인하면 상태 전이 오류를 안내한다", async () => {
    server.use(
      http.post("/api/ops/office-change-requests/:id/approve", () =>
        errorResponse(409, "INVALID_TRANSITION", "처리됨"),
      ),
    );
    const user = await openTab();
    await screen.findByText(/새주소 1/);
    await user.click(screen.getByRole("button", { name: "변경 신청 301 승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "승인" }));
    expect(await screen.findByText(/지금 상태에서는 할 수 없는 처리/)).toBeTruthy();
  });

  it("승인된 상태로 조회하면 처리 버튼이 없다", async () => {
    const user = await openTab();
    await screen.findByText(/새주소 1/);
    await user.selectOptions(screen.getByLabelText("처리 상태"), "APPROVED");
    await user.click(screen.getByRole("button", { name: "조회" }));
    expect(await screen.findByText("등록정보")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /변경 신청 .* 승인/ })).toBeNull();
  });
});

describe("인증 심사 상세", () => {
  it("신청 정보와 증빙 종류와 확인 항목 다섯 개를 보인다", async () => {
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    expect(await screen.findByText("한강공인중개사사무소")).toBeTruthy();
    expect(screen.getByText("중개사무소 개설등록증")).toBeTruthy();
    expect(screen.getAllByRole("checkbox")).toHaveLength(5);
    expect(screen.getByText(/조회 결과는 저장하지 않고/)).toBeTruthy();
  });

  it("없는 신청은 찾을 수 없음 화면을 보인다", async () => {
    renderOps(<RegistrationDetailScreen registrationId={999} />);
    expect(await screen.findByText("페이지를 찾을 수 없습니다")).toBeTruthy();
  });

  it("확인 상태는 서버에 저장돼 다시 열어도 유지된다", async () => {
    const user = userEvent.setup();
    const first = renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByLabelText("제출 버전 확인"));
    await waitFor(() =>
      expect((screen.getByLabelText("제출 버전 확인") as HTMLInputElement).checked).toBe(true),
    );
    first.unmount();
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    expect((screen.getByLabelText("제출 버전 확인") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("고용명부 대조") as HTMLInputElement).checked).toBe(false);
  });

  it("다섯 항목을 모두 확인하기 전에는 승인 버튼이 꺼져 있다", async () => {
    const user = userEvent.setup();
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    const approve = screen.getByRole("button", { name: "승인" });
    expect(approve.getAttribute("aria-disabled")).toBe("true");
    for (const label of ["제출 버전 확인", "확인 출처 조회", "등록관계 확인", "자격·교육 확인"]) {
      await user.click(screen.getByLabelText(label));
      await waitFor(() =>
        expect((screen.getByLabelText(label) as HTMLInputElement).checked).toBe(true),
      );
    }
    expect(screen.getByRole("button", { name: "승인" }).getAttribute("aria-disabled")).toBe("true");
    await user.click(screen.getByLabelText("고용명부 대조"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "승인" }).getAttribute("aria-disabled")).toBeNull(),
    );
  });

  it("확인을 마친 신청은 승인할 수 있다", async () => {
    const user = userEvent.setup();
    renderOps(<RegistrationDetailScreen registrationId={102} />);
    await screen.findByText("북악부동산");
    await user.click(screen.getByRole("button", { name: "승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "승인" }));
    expect(await screen.findByText("인증 신청을 승인했습니다.")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("승인").length).toBeGreaterThan(0));
    expect(await screen.findByRole("button", { name: "사무소 인증 회수" })).toBeTruthy();
  });

  it("서버가 필수 확인 미완료로 막으면 안내한다", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/ops/office-registrations/:id/approve", () =>
        errorResponse(403, "REVIEW_CHECKLIST_INCOMPLETE", "미완료"),
      ),
    );
    renderOps(<RegistrationDetailScreen registrationId={102} />);
    await screen.findByText("북악부동산");
    await user.click(screen.getByRole("button", { name: "승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "승인" }));
    expect(await screen.findByText(/필수 확인 항목을 모두 확인한 뒤/)).toBeTruthy();
  });

  it("승인 중 상태 전이 충돌은 안내한다", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/ops/office-registrations/:id/approve", () =>
        errorResponse(409, "INVALID_TRANSITION", "충돌"),
      ),
    );
    renderOps(<RegistrationDetailScreen registrationId={102} />);
    await screen.findByText("북악부동산");
    await user.click(screen.getByRole("button", { name: "승인" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "승인" }));
    expect(await screen.findByText(/지금 상태에서는 할 수 없는 처리/)).toBeTruthy();
  });

  it("확인 항목 저장이 429로 막히면 안내한다", async () => {
    const user = userEvent.setup();
    server.use(
      http.put("/api/ops/office-registrations/:id/checklist", () => mockErrors.rateLimited(10)),
    );
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByLabelText("제출 버전 확인"));
    expect(await screen.findByText(/요청이 너무 많습니다/)).toBeTruthy();
  });

  it("보완 요청 상태의 신청은 확인 항목을 바꿀 수 없다", async () => {
    renderOps(<RegistrationDetailScreen registrationId={103} />);
    await screen.findByText("남산공인중개사");
    expect((screen.getByLabelText("제출 버전 확인") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "승인" }).getAttribute("aria-disabled")).toBe("true");
  });
});

describe("증빙 서류 받기", () => {
  it("심사 대기 상태에서는 받을 수 있고 새 창으로만 연다", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByRole("button", { name: "중개사무소 개설등록증 받기" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(open).toHaveBeenCalledWith(
      "https://files.example.test/evidence/101/BROKERAGE_LICENSE",
      "_blank",
      "noopener,noreferrer",
    );
    expect(screen.queryByText(/files\.example\.test/)).toBeNull();
  });

  const EVIDENCE_PATH = "/api/ops/office-registrations/:id/evidence/download-url";
  const LICENSE_URL = "https://files.example.test/evidence/101/BROKERAGE_LICENSE";
  const openLink = () => screen.queryByRole("link", { name: /중개사무소 개설등록증 서류 받기/ });

  /** 재인증 전에는 401로 거절하고, 재인증한 뒤에는 기존 모의 서버가 주소를 준다. */
  function requireStepUp(confirm: () => Promise<boolean>) {
    const calls = { rejected: 0, issued: 0 };
    let isVerified = false;
    server.use(
      http.post(EVIDENCE_PATH, () => {
        if (!isVerified) {
          calls.rejected += 1;
          return mockErrors.stepUpRequired();
        }
        calls.issued += 1;
        return undefined;
      }),
    );
    setStepUpHandler(async () => {
      isVerified = await confirm();
      return isVerified;
    });
    return calls;
  }

  function detailScreen(
    client: ReturnType<typeof createQueryClient>,
    registrationId: number,
    operatorId = 1,
  ) {
    return (
      <QueryClientProvider client={client}>
        <OpsSessionProvider value={{ operatorId, name: "운영 김사이", roles: ["REVIEW"] }}>
          <RegistrationDetailScreen registrationId={registrationId} />
        </OpsSessionProvider>
      </QueryClientProvider>
    );
  }

  it("재인증을 거쳐 새 창이 막혀도 서류 받기 링크로 이어서 연다", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "open").mockReturnValue(null);
    const calls = requireStepUp(async () => true);
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    expect(openLink()).toBeNull();
    await user.click(screen.getByRole("button", { name: "중개사무소 개설등록증 받기" }));
    const link = await screen.findByRole("link", { name: /중개사무소 개설등록증 서류 받기/ });
    expect(link.getAttribute("href")).toBe(LICENSE_URL);
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText(/새 창이 열리지 않았거나/)).toBeTruthy();
    expect(calls).toEqual({ rejected: 1, issued: 1 });
  });

  it("재인증을 취소하면 주소를 받지 않고 링크도 만들지 않는다", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const calls = requireStepUp(async () => false);
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByRole("button", { name: "중개사무소 개설등록증 받기" }));
    expect(await screen.findByText(/본인 확인이 필요합니다/)).toBeTruthy();
    expect(calls).toEqual({ rejected: 1, issued: 0 });
    expect(open).not.toHaveBeenCalled();
    expect(openLink()).toBeNull();
  });

  it.each([
    ["다른 신청", 103, 1, "남산공인중개사"],
    ["다른 운영자", 101, 2, "한강공인중개사사무소"],
  ])("%s로 바뀌면 받은 링크를 비운다", async (_name, nextId, nextOperator, officeName) => {
    const user = userEvent.setup();
    vi.spyOn(window, "open").mockReturnValue(null);
    const client = createQueryClient();
    const view = render(detailScreen(client, 103));
    // 두 신청을 모두 받아 둬, 불러오는 화면 없이 바로 바뀌는 경우를 확인한다.
    await screen.findByText("남산공인중개사");
    view.rerender(detailScreen(client, 101));
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByRole("button", { name: "중개사무소 개설등록증 받기" }));
    await waitFor(() => expect(openLink()).not.toBeNull());
    view.rerender(detailScreen(client, nextId, nextOperator));
    expect(await screen.findByText(officeName)).toBeTruthy();
    expect(openLink()).toBeNull();
  });

  it("재인증을 기다리는 사이 다른 신청으로 바뀌면 받은 주소를 열거나 보이지 않는다", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    let confirm: (verified: boolean) => void = () => undefined;
    const waiting = new Promise<boolean>((resolve) => {
      confirm = resolve;
    });
    const calls = requireStepUp(() => waiting);
    const client = createQueryClient();
    const view = render(detailScreen(client, 101));
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByRole("button", { name: "중개사무소 개설등록증 받기" }));
    await waitFor(() => expect(calls.rejected).toBe(1));
    view.rerender(detailScreen(client, 103));
    await screen.findByText("남산공인중개사");
    confirm(true);
    await waitFor(() => expect(calls.issued).toBe(1));
    // 응답을 받은 뒤의 처리까지 끝나기를 기다린다.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(open).not.toHaveBeenCalled();
    expect(openLink()).toBeNull();
  });

  it.each<[string, Record<string, unknown>]>([
    ["다시 제출되면", { currentRevisionNo: 2 }],
    ["심사가 끝나면", { status: "REJECTED" }],
    ["그 서류가 빠지면", { evidenceTypes: ["BUSINESS_REGISTRATION"] }],
  ])(
    "재인증을 기다리는 사이 같은 신청이 %s 받은 주소를 열거나 보이지 않는다",
    async (_, change) => {
      const user = userEvent.setup();
      const open = vi.spyOn(window, "open").mockReturnValue(null);
      let answer: Record<string, unknown> = {};
      const calls = requireStepUp(async () => {
        const { evidenceTypes, ...fields } = change;
        const revisions = answer.revisions as Record<string, unknown>[];
        const next = revisions.map((rev) => (evidenceTypes ? { ...rev, evidenceTypes } : rev));
        if (fields.currentRevisionNo)
          next.push({ ...next[0], revisionNo: fields.currentRevisionNo });
        server.use(
          http.get("/api/ops/office-registrations/101", () =>
            HttpResponse.json({ ...answer, ...fields, revisions: next }),
          ),
        );
        return true;
      });
      answer = await (await fetch("/api/ops/office-registrations/101")).json();
      renderOps(<RegistrationDetailScreen registrationId={101} />);
      await screen.findByText("한강공인중개사사무소");
      await user.click(screen.getByRole("button", { name: "중개사무소 개설등록증 받기" }));
      expect(await screen.findByText(/신청 내용이 그사이 바뀌어/)).toBeTruthy();
      expect(calls.issued).toBe(1);
      expect(open).not.toHaveBeenCalled();
      expect(openLink()).toBeNull();
    },
  );

  it("주소를 받은 뒤 연결이 끊기면 전에 읽은 신청으로 판단해 열지 않는다", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const calls = requireStepUp(async () => {
      server.use(
        http.get("/api/ops/office-registrations/101", () => {
          onlineManager.setOnline(false);
          return HttpResponse.error();
        }),
      );
      return true;
    });
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    server.events.on("request:start", ({ request }) => {
      if (request.url.endsWith("/evidence/download-url") && calls.rejected > 0) {
        onlineManager.setOnline(false);
      }
    });
    try {
      await user.click(screen.getByRole("button", { name: "중개사무소 개설등록증 받기" }));
      expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toBeTruthy();
      expect(calls.issued).toBe(1);
      expect(open).not.toHaveBeenCalled();
      expect(openLink()).toBeNull();
    } finally {
      server.events.removeAllListeners();
      onlineManager.setOnline(true);
    }
  });

  it("신청의 최신 상태를 읽지 못하면 받은 주소를 열지 않는다", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const calls = requireStepUp(async () => {
      server.use(
        http.get("/api/ops/office-registrations/101", () =>
          errorResponse(500, "INTERNAL_ERROR", "서버 오류"),
        ),
      );
      return true;
    });
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByRole("button", { name: "중개사무소 개설등록증 받기" }));
    expect(await screen.findByRole("alert", {}, { timeout: 5000 })).toBeTruthy();
    expect(calls.issued).toBe(1);
    expect(open).not.toHaveBeenCalled();
    expect(openLink()).toBeNull();
  });

  it("주소의 유효 시간이 지나면 링크를 지운다", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "open").mockReturnValue(null);
    server.use(
      http.post(EVIDENCE_PATH, () =>
        HttpResponse.json({
          downloadUrl: LICENSE_URL,
          expiresAt: new Date(Date.now() + 700).toISOString(),
        }),
      ),
    );
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByRole("button", { name: "중개사무소 개설등록증 받기" }));
    await waitFor(() => expect(openLink()).not.toBeNull());
    await waitFor(() => expect(openLink()).toBeNull(), { timeout: 3000 });
    expect(screen.queryByText(/새 창이 열리지 않았거나/)).toBeNull();
  });

  it("보완 요청 상태에서도 받을 수 있다", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    renderOps(<RegistrationDetailScreen registrationId={103} />);
    await screen.findByText("남산공인중개사");
    await user.click(screen.getByRole("button", { name: "중개사무소 개설등록증 받기" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
  });

  it("승인된 신청은 서류 받기가 꺼져 있다", async () => {
    renderOps(<RegistrationDetailScreen registrationId={104} />);
    await screen.findByText("청계공인중개사");
    const button = screen.getByRole("button", { name: "중개사무소 개설등록증 받기" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("note").textContent).toContain("받을 수 없습니다");
  });

  it("증빙이 없는 신청은 안내한다", async () => {
    renderOps(<RegistrationDetailScreen registrationId={105} />);
    await screen.findByText("서촌부동산");
    expect(screen.getByRole("note").textContent).toContain("제출된 증빙 서류가 없습니다");
  });

  it("증빙을 찾지 못하면 안내한다", async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    server.use(
      http.post("/api/ops/office-registrations/:id/evidence/download-url", () =>
        errorResponse(404, "EVIDENCE_NOT_FOUND", "없음"),
      ),
    );
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByRole("button", { name: "사업자등록증 받기" }));
    expect(await screen.findByText(/증빙 서류를 찾을 수 없습니다/)).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
  });

  it("상태가 바뀌어 409가 오면 안내한다", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/ops/office-registrations/:id/evidence/download-url", () =>
        errorResponse(409, "INVALID_TRANSITION", "상태"),
      ),
    );
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByRole("button", { name: "사업자등록증 받기" }));
    expect(await screen.findByText(/지금 상태에서는 할 수 없는 처리/)).toBeTruthy();
  });
});

describe("보완 요청·반려·회수", () => {
  it("보완 요청은 사유와 지금 이후의 기한이 있어야 한다", async () => {
    const user = userEvent.setup();
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByRole("button", { name: "보완 요청" }));
    const dialog = screen.getByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "보완 요청" });
    await user.type(
      within(dialog).getByLabelText("보완 사유(등록 신청자에게 표시)"),
      "서류를 다시 올려 주세요",
    );
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    fireEvent.change(within(dialog).getByLabelText("보완 기한 날짜"), {
      target: { value: "2020-01-01" },
    });
    expect(await within(dialog).findByText("보완 기한은 지금 이후여야 합니다.")).toBeTruthy();
    expect(submit.getAttribute("aria-disabled")).toBe("true");
  });

  it("사유와 미래 기한을 넣으면 보완을 요청한다", async () => {
    const user = userEvent.setup();
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByRole("button", { name: "보완 요청" }));
    const dialog = screen.getByRole("dialog");
    await user.type(
      within(dialog).getByLabelText("보완 사유(등록 신청자에게 표시)"),
      "서류를 다시 올려 주세요",
    );
    fireEvent.change(within(dialog).getByLabelText("보완 기한 날짜"), {
      target: { value: "2099-12-31" },
    });
    await user.click(within(dialog).getByRole("button", { name: "보완 요청" }));
    expect(await screen.findByText("보완을 요청했습니다.")).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("보완 요청").length).toBeGreaterThan(0));
  });

  it("반려는 등록 신청자에게 표시할 사유가 있어야 한다", async () => {
    const user = userEvent.setup();
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    expect(screen.getByText("대표 본인")).toBeTruthy();
    expect(screen.queryByText("REPRESENTATIVE", { exact: true })).toBeNull();
    await user.click(screen.getByRole("button", { name: "반려" }));
    const dialog = screen.getByRole("dialog");
    const submit = within(dialog).getByRole("button", { name: "반려" });
    expect(submit.getAttribute("aria-disabled")).toBe("true");
    await user.type(
      within(dialog).getByLabelText("반려 사유(등록 신청자에게 표시)"),
      "등록증이 확인되지 않습니다",
    );
    await user.click(submit);
    expect(await screen.findByText("인증 신청을 반려했습니다.")).toBeTruthy();
    expect((await screen.findAllByText(/등록증이 확인되지 않습니다/)).length).toBeGreaterThan(0);
  });

  it("반려 처리 중 서버 검증 실패는 대화상자에 보인다", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/ops/office-registrations/:id/reject", () =>
        mockErrors.validation([{ field: "reason", message: "사유가 너무 깁니다." }]),
      ),
    );
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    await user.click(screen.getByRole("button", { name: "반려" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("반려 사유(등록 신청자에게 표시)"), "사유");
    await user.click(within(dialog).getByRole("button", { name: "반려" }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
  });

  it("승인된 신청은 응답의 사무소 번호로 심사 화면에서 인증을 회수할 수 있다", async () => {
    renderOps(<RegistrationDetailScreen registrationId={104} />);
    await screen.findByText("청계공인중개사");
    expect(screen.getByRole("button", { name: "사무소 인증 회수" })).toBeTruthy();
    expect(screen.queryByText("인증 회수는 고객사 상세에서 합니다.")).toBeNull();
  });

  it("심사 대기 신청은 심사 기한을 보인다", async () => {
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    expect(screen.getByText("심사 기한")).toBeTruthy();
  });

  it("승인되지 않은 신청에는 회수 버튼이 없다", async () => {
    renderOps(<RegistrationDetailScreen registrationId={101} />);
    await screen.findByText("한강공인중개사사무소");
    expect(screen.queryByRole("button", { name: "사무소 인증 회수" })).toBeNull();
  });

  it("이미 처리된 신청은 반려 버튼이 꺼져 있다", async () => {
    renderOps(<RegistrationDetailScreen registrationId={105} />);
    await screen.findByText("서촌부동산");
    expect(screen.getByRole("button", { name: "반려" }).hasAttribute("disabled")).toBe(true);
  });
});

describe("내부 시험 사무소 관리", () => {
  const path = "/api/ops/internal-test-office-applications";
  const invite = "/api/ops/internal-test-office-invitations";
  const application = {
    id: 35,
    officeName: "합성 시험 사무소",
    internalTest: true,
    status: "PENDING_REVIEW",
    officeId: null,
    expiresAt: "2030-01-01T00:00:00Z",
  };
  const item = { application, applicantUserId: 101, staffUserId: 102 };
  async function list() {
    renderOps(<RegistrationQueueScreen />);
    await userEvent.click(await screen.findByRole("tab", { name: "내부 시험" }));
    await userEvent.click(await screen.findByRole("button", { name: "내부 시험 신청 조회" }));
  }
  async function confirm(name: string) {
    const submit = (await screen.findByRole("button", {
      name: name + " 확정",
    })) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await userEvent.click(screen.getByRole("checkbox", { name: /승인 근거/ }));
    await userEvent.click(submit);
  }
  it("서버 비활성 시 일반 신청으로 보내거나 초대 버튼을 열지 않는다", async () => {
    server.use(http.get(path, () => mockErrors.notFound()));
    await list();
    expect(await screen.findByText(/일반 사무소 등록으로 진행하지/)).toBeTruthy();
    expect(screen.queryByText("사전 초대 검토")).toBeNull();
  });
  it("심사 권한이 없으면 내부 시험 도구를 표시하지 않는다", () => {
    renderOps(<RegistrationQueueScreen />, ["BILLING"]);
    expect(screen.queryByRole("tab", { name: "내부 시험" })).toBeNull();
  });
  it("내부 시험 표시가 없는 응답은 처리하지 않는다", async () => {
    server.use(
      http.get(path, () =>
        HttpResponse.json([{ ...item, application: { ...application, internalTest: false } }]),
      ),
    );
    await list();
    expect(await screen.findByText(/대기 목록을 확인하지 못했습니다/)).toBeTruthy();
    expect(screen.queryByText("승인 검토")).toBeNull();
    expect(screen.queryByText("사전 초대 검토")).toBeNull();
  });
  it("대표 단독이면 직원 키 없이 전송하고 다른 단독 신청과 충돌하지 않는다", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.get(path, () =>
        HttpResponse.json([{ ...item, applicantUserId: 201, staffUserId: null }]),
      ),
      http.post(invite, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({
          ...application,
          id: 36,
          officeName: "가상 단독 사무소",
          status: "INVITED",
        });
      }),
    );
    await list();
    await userEvent.type(await screen.findByLabelText("대표 회원 ID"), "101");
    await userEvent.type(screen.getByLabelText("내부 시험 사무소명"), "가상 단독 사무소");
    await userEvent.click(screen.getByRole("button", { name: "사전 초대 검토" }));
    expect(screen.getByText(/가상 단독 사무소.*대표 단독/)).toBeTruthy();
    await confirm("사전 초대");
    expect(await screen.findByText(/신청 기한/)).toBeTruthy();
    expect(bodies).toEqual([{ applicantUserId: 101, officeName: "가상 단독 사무소" }]);
  });
  it("직원 미지정 신청은 대표만 승인한다", async () => {
    const post = vi.fn(() =>
      HttpResponse.json({ ...application, status: "APPROVED", officeId: 508 }),
    );
    server.use(
      http.get(path, () => HttpResponse.json([{ application, applicantUserId: 101 }])),
      http.post(path + "/35/approve", post),
    );
    await list();
    await userEvent.click(await screen.findByRole("button", { name: "신청 35 승인 검토" }));
    expect(screen.getByText(/대표 한 명의 시험 사무소/)).toBeTruthy();
    await confirm("승인");
    expect(await screen.findByText(/사무소 ID 508/)).toBeTruthy();
    expect(post).toHaveBeenCalledTimes(1);
  });
  it("다른 두 회원과 확인한 사무소명만 담아 사전 초대한다", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.get(path, () => HttpResponse.json([])),
      http.post(invite, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ...application, status: "INVITED" });
      }),
    );
    await list();
    await userEvent.type(await screen.findByLabelText("대표 회원 ID"), "101");
    const staff = screen.getByLabelText("지정 직원 회원 ID (선택)");
    await userEvent.type(staff, "101");
    await userEvent.type(screen.getByLabelText("내부 시험 사무소명"), "합성 시험 사무소");
    const review = screen.getByRole("button", { name: "사전 초대 검토" }) as HTMLButtonElement;
    expect(review.disabled).toBe(true);
    await userEvent.clear(staff);
    await userEvent.type(staff, "102");
    await userEvent.click(review);
    expect(bodies).toHaveLength(0);
    await confirm("사전 초대");
    expect(await screen.findByText(/신청 기한/)).toBeTruthy();
    expect(bodies).toEqual([
      { applicantUserId: 101, staffUserId: 102, officeName: application.officeName },
    ]);
  });
  it.each(["승인", "반려"])(
    "%s 직전에 재조회한 신청에만 요청하고 처리 대상을 표시한다",
    async (name) => {
      const approved = name === "승인";
      const post = vi.fn(() =>
        HttpResponse.json({
          ...application,
          status: approved ? "APPROVED" : "REJECTED",
          officeId: approved ? 505 : null,
        }),
      );
      server.use(
        http.get(path, () => HttpResponse.json([item])),
        http.post(path + "/35/" + (approved ? "approve" : "reject"), post),
      );
      await list();
      await userEvent.click(
        await screen.findByRole("button", { name: "신청 35 " + name + " 검토" }),
      );
      await confirm(name);
      expect(await screen.findByText(approved ? /사무소 ID 505/ : /신청 35 · 반려/)).toBeTruthy();
      expect(post).toHaveBeenCalledTimes(1);
    },
  );
  it("다른 심사자가 처리하면 확인을 취소한다", async () => {
    let reads = 0;
    const post = vi.fn(() => HttpResponse.error());
    server.use(
      http.get(path, () => HttpResponse.json(reads++ ? [] : [item])),
      http.post(path + "/35/approve", post),
    );
    await list();
    await userEvent.click(await screen.findByRole("button", { name: "신청 35 승인 검토" }));
    await confirm("승인");
    expect(await screen.findByText(/대기 목록이 바뀌었거나/)).toBeTruthy();
    expect(post).not.toHaveBeenCalled();
  });
  it.each(["응답 유실", "다른 대상", "인증 만료"])(
    "%s 시 자동으로 다시 전송하지 않는다",
    async (kind) => {
      const post = vi.fn(() =>
        kind === "응답 유실"
          ? HttpResponse.error()
          : kind === "인증 만료"
            ? HttpResponse.json({ code: "STEP_UP_REQUIRED" }, { status: 401 })
            : HttpResponse.json({ ...application, id: 39, status: "APPROVED", officeId: 505 }),
      );
      server.use(
        http.get(path, () => HttpResponse.json([item])),
        http.post(path + "/35/approve", post),
      );
      await list();
      await userEvent.click(await screen.findByRole("button", { name: "신청 35 승인 검토" }));
      await confirm("승인");
      expect(
        await screen.findByText(
          kind === "인증 만료" ? /운영자 재인증/ : /처리 결과를 확인하지 못했습니다/,
        ),
      ).toBeTruthy();
      expect(post).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("승인 확정")).toBeNull();
    },
  );
});
