// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { errorResponse, mockErrors } from "@/mocks/error-responses";
import { migrationState, resetMigrationState } from "@/mocks/handlers/migration";
import { resetSupportState, supportState } from "@/mocks/handlers/migration-support";
import { resetMockWorkFeatures, setMockWorkFeatures } from "@/mocks/handlers/work-features";
import { server, startMockServer } from "@/mocks/server";
import {
  pauseSessionPrincipalCheck,
  resetConfirmedSessionPrincipalsForTest,
} from "@/shared/session/session-principal";
import { renderOffice } from "@/shared/testing/office-render";
import { ExportsScreen } from "./exports-screen";

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

// 이 파일은 기간·취소·다시 만들기가 없는 서버에서 화면이 전과 같은지 본다. 새 기능은 export-options.test.tsx가 본다.
beforeEach(() => {
  setMockWorkFeatures(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  server.resetHandlers();
  resetMigrationState();
  resetSupportState();
  resetConfirmedSessionPrincipalsForTest();
  resetMockWorkFeatures();
});

afterAll(() => stopServer());

function downloads() {
  const urls: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    expect(this.referrerPolicy).toBe("no-referrer");
    urls.push(this.href);
  });
  return urls;
}

describe("데이터 내보내기", () => {
  it("안내 문구와 최근 내보내기 이력을 보여준다", async () => {
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    expect(
      await screen.findByText(/내려받은 파일에는 고객과 매물 소유자의 개인정보가 포함됩니다/),
    ).not.toBeNull();
    const table = await screen.findByRole("table", { name: "최근 내보내기" });
    expect(await within(table).findByText("완료")).not.toBeNull();
    expect(screen.getByText(/파일은 24시간 뒤 삭제되므로/)).not.toBeNull();
  });

  it("이력이 없으면 빈 안내를 보여준다", async () => {
    supportState.exports = [];
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    expect(await screen.findByText("최근 24시간 안에 만든 내보내기가 없습니다.")).not.toBeNull();
  });

  it("표 목록 조회가 실패하면 다시 시도할 수 있다", async () => {
    server.use(http.get("/api/exports/allowed-tables", () => mockErrors.server()));
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    expect(await screen.findByText("문제가 발생했습니다")).not.toBeNull();
  });

  it("대표는 전체 내보내기를 만들고 진행 상태 뒤 내려받기 주소를 받는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "내보내기 만들기" }));
    expect(
      await screen.findByText(
        "내보내기를 만들고 있습니다. 완료되면 이 화면에서 내려받을 수 있습니다.",
      ),
    ).not.toBeNull();
    const link = await screen.findByRole("button", { name: "파일 내려받기" }, { timeout: 8000 });
    expect(link.hasAttribute("href")).toBe(false);
    expect(await screen.findByText("전체 회수본의 재반입 건수 확인")).not.toBeNull();
    const urls = downloads();
    await user.click(link);
    await waitFor(() => expect(urls).toEqual(["https://files.example.test/signed/910"]));
    expect(screen.getByText(/현재 권한과 유효 기간/)).not.toBeNull();
  }, 15000);

  it.each([false, true])(
    "전체 내보내기는 읽기 전용 여부(%s)와 관계없이 본인 확인을 요구한다",
    async (isReadOnly) => {
      supportState.stepUpValid = false;
      server.use(
        http.post("/api/exports", () => errorResponse(401, "STEP_UP_REQUIRED", "본인 확인")),
      );
      const user = userEvent.setup();
      renderOffice(<ExportsScreen />, {
        role: "OWNER",
        isReadOnly,
        context: { accessCondition: isReadOnly ? "PAYMENT_OVERDUE" : "ACTIVE" },
      });
      await user.click(await screen.findByRole("button", { name: "내보내기 만들기" }));
      expect(await screen.findByText(/본인 확인이 필요합니다/)).not.toBeNull();
    },
  );

  it("표를 고르지 않으면 오류를 보여주고 고르면 만든다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByLabelText(/표 선택/));
    await user.click(screen.getByRole("button", { name: "내보내기 만들기" }));
    expect(screen.getByText("내보낼 표를 하나 이상 선택해 주세요.")).not.toBeNull();
    await user.click(screen.getAllByLabelText("고객")[0] as HTMLElement);
    await user.click(screen.getByRole("button", { name: "내보내기 만들기" }));
    expect(await screen.findByText(/내보내기를 만들고 있습니다/)).not.toBeNull();
    expect(supportState.exports[0]?.scope).toBe("TABLES");
  });

  it("소속공인중개사는 허용된 표만 보고 전체 범위와 허용 설정은 보지 못한다", async () => {
    migrationState.callerRole = "AGENT";
    supportState.exportPolicy = ["CUSTOMER", "VISIT"];
    renderOffice(<ExportsScreen />, { role: "AGENT" });
    expect(await screen.findByLabelText("고객")).not.toBeNull();
    expect(screen.getByLabelText("방문")).not.toBeNull();
    expect(screen.queryByLabelText("계약")).toBeNull();
    expect(screen.queryByText(/전체 자료와 첨부 \(대표 전용/)).toBeNull();
    expect(screen.queryByText(/에게 허용할 표/)).toBeNull();
  });

  it.each([
    ["소속공인중개사에게 업무 표가 있으면", "AGENT", ["CUSTOMER", "TASK"], true],
    ["소속공인중개사에게 업무 표가 없으면", "AGENT", ["CUSTOMER"], false],
    ["대표에게는", "OWNER", ["CUSTOMER", "TASK"], false],
  ] as const)(
    "%s 공유 업무가 빠질 수 있다는 안내를 맞게 보인다",
    async (_name, role, policy, shown) => {
      migrationState.callerRole = role;
      supportState.exportPolicy = [...policy];
      renderOffice(<ExportsScreen />, { role });
      if (role === "OWNER") await userEvent.setup().click(await screen.findByLabelText("표 선택"));
      expect((await screen.findAllByLabelText("고객")).length).toBeGreaterThan(0);
      expect(screen.queryByText(/내가 참여하지 않은 공유 업무가 빠질 수 있습니다/) !== null).toBe(
        shown,
      );
    },
  );

  it("직원에게 회수된 표는 선택에서 지우고 다시 허용되어도 몰래 내보내지 않는다", async () => {
    migrationState.callerRole = "AGENT";
    supportState.exportPolicy = ["CUSTOMER", "PROPERTY"];
    const view = renderOffice(<ExportsScreen />, { role: "AGENT" });
    const user = userEvent.setup();
    await user.click(await screen.findByLabelText("고객"));
    await user.click(screen.getByLabelText("매물"));
    const refresh = () =>
      act(() =>
        view.queryClient.invalidateQueries({
          queryKey: ["migration", "exports", "allowed-tables"],
        }),
      );
    supportState.exportPolicy = ["PROPERTY"];
    await refresh();
    await screen.findByText(/일부 선택을 해제했습니다/);
    expect(screen.queryByLabelText("고객")).toBeNull();
    supportState.exportPolicy = ["CUSTOMER", "PROPERTY"];
    await refresh();
    expect((await screen.findByLabelText<HTMLInputElement>("고객")).checked).toBe(false);
    expect(screen.getByLabelText<HTMLInputElement>("매물").checked).toBe(true);
    const sent: unknown[] = [];
    server.use(
      http.post("/api/exports", async ({ request }) => {
        sent.push(await request.json());
        return undefined;
      }),
    );
    await user.click(screen.getByRole("button", { name: "내보내기 만들기" }));
    await waitFor(() => expect(sent).toEqual([{ scope: "TABLES", tables: ["PROPERTY"] }]));
  });

  it("허용된 표가 없으면 안내하고 만들기를 막는다", async () => {
    migrationState.callerRole = "AGENT";
    supportState.exportPolicy = [];
    renderOffice(<ExportsScreen />, {
      role: "AGENT",
      isReadOnly: true,
      context: { accessCondition: "PAYMENT_OVERDUE" },
    });
    expect(
      await screen.findByText(/대표가 허용한 표가 없어 내려받을 수 있는 데이터가 없습니다/),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "내보내기 만들기" }).getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("중개보조원은 접근할 수 없다", () => {
    renderOffice(<ExportsScreen />, { role: "DEPUTY" });
    expect(screen.getByText("접근 권한이 없습니다")).not.toBeNull();
  });

  it("서버가 403으로 거절하면 권한 문구를 보여준다", async () => {
    server.use(http.post("/api/exports", () => mockErrors.forbidden()));
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "내보내기 만들기" }));
    expect(await screen.findByText(/이 작업을 할 권한이 없습니다/)).not.toBeNull();
  });

  it("429를 받으면 기다리라는 안내를 보여준다", async () => {
    server.use(http.post("/api/exports", () => mockErrors.rateLimited(20)));
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "내보내기 만들기" }));
    expect(await screen.findByText(/20초 뒤에 다시 시도/)).not.toBeNull();
  });

  it("선택하지 않은 이력의 완료 응답으로 다운로드나 대사를 열지 않는다", async () => {
    server.use(
      http.get("/api/exports/901", () =>
        HttpResponse.json({
          exportId: 902,
          status: "COMPLETED",
          downloadUrl: "https://files.example.test/signed/902",
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          fileExpiresAt: new Date(Date.now() + 86400000).toISOString(),
          failureReason: null,
        }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "파일 상태 보기" }));
    expect(await screen.findByText(/내보내기 상태를 확인하지 못했습니다/)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "파일 내려받기" })).toBeNull();
    expect(screen.queryByText("전체 회수본의 재반입 건수 확인")).toBeNull();
  });

  it("이력에서 새 내려받기 주소를 받는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "파일 상태 보기" }));
    const link = await screen.findByRole("button", { name: "파일 내려받기" });
    const urls = downloads();
    await user.click(link);
    await waitFor(() => expect(urls).toEqual(["https://files.example.test/signed/901"]));
  });

  it("같은 이력의 받기를 다시 누르면 새 내려받기 주소를 받는다", async () => {
    let calls = 0;
    server.use(
      http.get("/api/exports/:exportId", ({ params }) => {
        if (!/^\d+$/.test(String(params.exportId))) return undefined;
        calls += 1;
        return HttpResponse.json({
          exportId: 901,
          status: "COMPLETED",
          downloadUrl: `https://files.example.test/signed/901-${calls}`,
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          fileExpiresAt: new Date(Date.now() + 86400000).toISOString(),
          failureReason: null,
        });
      }),
    );
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "파일 상태 보기" }));
    const button = await screen.findByRole("button", { name: "파일 내려받기" });
    const urls = downloads();
    expect(document.querySelector("a[href*='/signed/']")).toBeNull();
    await user.click(button);
    await waitFor(() => expect(urls).toEqual(["https://files.example.test/signed/901-2"]));
    await user.click(screen.getByRole("button", { name: "파일 상태 보기" }));
    await waitFor(() => expect(calls).toBe(3));
    await user.click(button);
    await waitFor(() =>
      expect(urls).toEqual([
        "https://files.example.test/signed/901-2",
        "https://files.example.test/signed/901-4",
      ]),
    );
  });

  it("파일 완료 이후 권한이 회수되면 기존 주소를 사용하지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("button", { name: "파일 상태 보기" }));
    const button = await screen.findByRole("button", { name: "파일 내려받기" });
    const urls = downloads();
    server.use(http.get("/api/exports/901", () => mockErrors.forbidden()));
    await user.click(button);
    await screen.findByText(/이 작업을 할 권한이 없습니다/);
    expect(urls).toEqual([]);
  });

  it.each([
    { exportId: 902 },
    { status: "PROCESSING" },
    { expiresAt: new Date(0).toISOString() },
    { fileExpiresAt: new Date(0).toISOString() },
    { downloadUrl: "http://files.example.test/file" },
    { downloadUrl: null },
    { expiresAt: null },
  ])("내려받기 직전 결과와 번호 및 유효 기간을 확인한다 %j", async (patch) => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "파일 상태 보기" }));
    const button = await screen.findByRole("button", { name: "파일 내려받기" });
    const urls = downloads();
    server.use(
      http.get("/api/exports/901", () =>
        HttpResponse.json({
          exportId: 901,
          status: "COMPLETED",
          downloadUrl: "https://files.example.test/signed/901",
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          fileExpiresAt: new Date(Date.now() + 86400000).toISOString(),
          ...patch,
        }),
      ),
    );
    await user.click(button);
    await screen.findByText(/현재 이 파일을 받을 수 없습니다/);
    expect(urls).toEqual([]);
  });

  it("내려받기 재인가 중 로그인 확인이 시작되면 이전 주소로 이동하지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "파일 상태 보기" }));
    const button = await screen.findByRole("button", { name: "파일 내려받기" });
    const urls = downloads();
    server.use(
      http.get("/api/exports/901", () => {
        pauseSessionPrincipalCheck("member");
        return undefined;
      }),
    );
    await user.click(button);
    await screen.findByText(/현재 이 파일을 받을 수 없습니다/);
    expect(urls).toHaveLength(0);
  });
  it.each(["pagehide", "visibilitychange"])(
    "%s 시 재확인을 중단하고 복귀 후 직접 요청할 때만 다시 받는다",
    async (event) => {
      const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      const user = userEvent.setup();
      renderOffice(<ExportsScreen />, { role: "OWNER" });
      await user.click(await screen.findByRole("button", { name: "파일 상태 보기" }));
      const button = await screen.findByRole("button", { name: "파일 내려받기" });
      const urls = downloads();
      let attempts = 0;
      let aborted = false;
      server.use(
        http.get("/api/exports/901", async ({ request }) => {
          attempts += 1;
          if (attempts > 1) return undefined;
          await new Promise<void>((resolve) =>
            request.signal.addEventListener(
              "abort",
              () => {
                aborted = true;
                resolve();
              },
              { once: true },
            ),
          );
          return mockErrors.server();
        }),
      );
      await user.dblClick(button);
      await waitFor(() => expect(attempts).toBe(1));
      if (event === "pagehide") window.dispatchEvent(new Event("pagehide"));
      else {
        visibility.mockReturnValue("hidden");
        document.dispatchEvent(new Event("visibilitychange"));
      }
      await waitFor(() => expect(aborted).toBe(true));
      await screen.findByText(/화면을 떠나 내려받기를 중단/);
      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(urls).toEqual([]);
      expect(attempts).toBe(1);
      await user.click(button);
      await waitFor(() => expect(urls).toEqual(["https://files.example.test/signed/901"]));
    },
  );

  it("진행 중이던 내보내기가 끝나면 이력도 다시 불러온다", async () => {
    supportState.nextExportId = 920;
    let detailCalls = 0;
    let finished = false;
    server.use(
      http.get("/api/exports/:exportId", ({ params }) => {
        if (!/^\d+$/.test(String(params.exportId))) return undefined;
        detailCalls += 1;
        finished = detailCalls >= 2;
        return HttpResponse.json({
          exportId: 920,
          status: finished ? "COMPLETED" : "PROCESSING",
          downloadUrl: finished ? "https://files.example.test/signed/920" : null,
          expiresAt: finished ? "2026-11-10T09:10:00+09:00" : null,
          fileExpiresAt: new Date(Date.now() + 86400000).toISOString(),
          failureReason: null,
        });
      }),
      http.get("/api/exports", () =>
        HttpResponse.json({
          items: finished
            ? [
                {
                  exportId: 920,
                  scope: "FULL",
                  status: "COMPLETED",
                  createdAt: "2026-11-10T09:00:00+09:00",
                  fileExpiresAt: new Date(Date.now() + 86400000).toISOString(),
                },
              ]
            : [],
          page: 0,
          size: 25,
          totalElements: finished ? 1 : 0,
        }),
      ),
    );
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "내보내기 만들기" }));
    await screen.findByRole("button", { name: "파일 내려받기" }, { timeout: 8000 });
    const table = await screen.findByRole("table", { name: "최근 내보내기" });
    expect(await within(table).findByText("완료")).not.toBeNull();
  }, 15000);

  it("만료된 내보내기는 다시 만들라고 안내한다", async () => {
    const first = supportState.exports[0];
    if (first) first.status = "EXPIRED";
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "파일 상태 보기" }));
    expect(await screen.findByText(/내보내기 파일이 만료되어 삭제되었습니다/)).not.toBeNull();
  });

  it("생성에 실패한 내보내기는 사유와 함께 다시 만들라고 안내한다", async () => {
    const first = supportState.exports[0];
    if (first) {
      first.status = "FAILED";
      first.failureReason = "파일 생성 중 오류";
      first.downloadUrl = null;
    }
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "파일 상태 보기" }));
    expect(
      await screen.findByText(/내보내기를 만들지 못했습니다. 파일 생성 중 오류/),
    ).not.toBeNull();
  });

  it("대표는 현재 허용 목록에서 시작해 소속공인중개사에게 허용할 표를 저장한다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    const customer = await screen.findByLabelText("고객 허용");
    expect((customer as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByLabelText("매물 허용"));
    await user.click(screen.getByLabelText("방문 허용"));
    await user.click(screen.getByRole("button", { name: "허용 목록 저장" }));
    expect(
      await screen.findByText("허용 목록을 저장했습니다. 현재 허용: 매물, 고객, 방문"),
    ).not.toBeNull();
    await waitFor(() =>
      expect(supportState.exportPolicy).toEqual(["CUSTOMER", "PROPERTY", "VISIT"]),
    );
  });

  it("다른 탭에서 회수한 표를 낡은 화면이 다시 허용하지 않는다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    const customer = await screen.findByLabelText<HTMLInputElement>("고객 허용");
    expect(customer.checked).toBe(true);
    await user.click(screen.getByLabelText("매물 허용"));
    supportState.exportPolicy = [];
    let changes = 0;
    server.use(
      http.put("/api/offices/current/export-policy", () => {
        changes += 1;
        return undefined;
      }),
    );
    const save = screen.getByRole("button", { name: "허용 목록 저장" });
    await user.click(save);
    await screen.findByText(/허용 목록이 바뀌어 저장하지 않았습니다/);
    const fresh = await screen.findByRole("button", { name: "최신 허용 목록 사용" });
    expect(save.getAttribute("aria-disabled")).toBe("true");
    expect(changes).toBe(0);
    await user.click(fresh);
    expect(customer.checked).toBe(false);
    expect(supportState.exportPolicy).toEqual([]);
  });

  it.each([403, 503])(
    "허용 목록 재조회가 %i로 실패하면 캐시가 남아 있어도 저장하지 않는다",
    async (status) => {
      const view = renderOffice(<ExportsScreen />, { role: "OWNER" });
      const save = await screen.findByRole("button", { name: "허용 목록 저장" });
      let changes = 0;
      server.use(
        http.get("/api/exports/allowed-tables", () => new HttpResponse(null, { status })),
        http.put("/api/offices/current/export-policy", () => {
          changes += 1;
          return undefined;
        }),
      );
      await act(() =>
        view.queryClient.invalidateQueries({
          queryKey: ["migration", "exports", "allowed-tables"],
        }),
      );
      await waitFor(() => expect(save.getAttribute("aria-disabled")).toBe("true"));
      await userEvent.setup().click(save);
      expect(changes).toBe(0);
    },
  );

  it("허용 목록 저장이 거절되면 문구를 보여준다", async () => {
    server.use(http.put("/api/offices/current/export-policy", () => mockErrors.server()));
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "OWNER" });
    await user.click(await screen.findByRole("button", { name: "허용 목록 저장" }));
    expect(await screen.findByText(/서버에서 요청을 처리하지 못했습니다/)).not.toBeNull();
  });

  it("읽기 전용 사무소에서도 대표는 내보내기를 만들 수 있다", async () => {
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, {
      role: "OWNER",
      isReadOnly: true,
      context: { accessCondition: "PAYMENT_OVERDUE" },
    });
    const exportButton = await screen.findByRole("button", { name: "내보내기 만들기" });
    await user.click(exportButton);
    expect(await screen.findByText(/내보내기를 만들고 있습니다/)).not.toBeNull();
    expect(supportState.exports[0]?.scope).toBe("FULL");
    expect(
      screen.getByRole("button", { name: "허용 목록 저장" }).getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("인증 회수가 내보내기 예외로 취급되지 않는다", async () => {
    renderOffice(<ExportsScreen />, {
      role: "OWNER",
      isReadOnly: true,
      context: { accessCondition: "AUTH_REVOKED" },
    });
    expect(
      (await screen.findByRole("button", { name: "내보내기 만들기" })).getAttribute(
        "aria-disabled",
      ),
    ).toBe("true");
  });

  it("직원은 허용된 표를 받은 뒤에도 전체 회수본 확인이 보이지 않는다", async () => {
    migrationState.callerRole = "AGENT";
    supportState.exportPolicy = ["CUSTOMER"];
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, { role: "AGENT" });
    await user.click(await screen.findByRole("checkbox", { name: "고객" }));
    await user.click(screen.getByRole("button", { name: "내보내기 만들기" }));
    await screen.findByRole("button", { name: "파일 내려받기" }, { timeout: 8000 });
    expect(screen.queryByText("전체 회수본의 재반입 건수 확인")).toBeNull();
  }, 15000);

  it("읽기 전용 사무소의 소속공인중개사는 허용된 표를 내보낼 수 있다", async () => {
    migrationState.callerRole = "AGENT";
    supportState.exportPolicy = ["CUSTOMER"];
    const user = userEvent.setup();
    renderOffice(<ExportsScreen />, {
      role: "AGENT",
      isReadOnly: true,
      context: { accessCondition: "PAYMENT_OVERDUE" },
    });
    await user.click(await screen.findByRole("checkbox", { name: "고객" }));
    await user.click(screen.getByRole("button", { name: "내보내기 만들기" }));
    expect(await screen.findByText(/내보내기를 만들고 있습니다/)).not.toBeNull();
    expect(supportState.exports[0]?.scope).toBe("TABLES");
    expect(screen.queryByRole("checkbox", { name: "계약" })).toBeNull();
  });
});
