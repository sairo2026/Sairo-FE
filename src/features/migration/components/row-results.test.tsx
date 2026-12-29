// @vitest-environment jsdom
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { migrationState, resetMigrationState } from "@/mocks/handlers/migration";
import { server, startMockServer } from "@/mocks/server";
import { renderOffice } from "@/shared/testing/office-render";
import { saveBlob } from "@/shared/lib/save-blob";
import { announceSessionChange } from "@/shared/session/session-broadcast";
import * as migrationApi from "../api/migration.api";
import { ImportBatchScreen } from "./import-batch-screen";

vi.mock("@/shared/lib/save-blob", () => ({ saveBlob: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/import/301",
}));

let stopServer: () => void;

beforeAll(() => {
  stopServer = startMockServer();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  cleanup();
  vi.mocked(saveBlob).mockClear();
  server.resetHandlers();
  resetMigrationState();
});

afterAll(() => stopServer());

function openBatch(batchId = 301) {
  return renderOffice(<ImportBatchScreen batchId={batchId} />, { role: "OWNER" });
}

function readBytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

async function firstFailedRow(): Promise<HTMLElement> {
  const list = await screen.findByRole("list", { name: "실패한 줄" });
  return within(list).getAllByRole("listitem")[0] as HTMLElement;
}

describe("가져오기 결과 줄별 구분", () => {
  it("성공과 실패 건수를 한 문장으로 먼저 알려 준다", async () => {
    openBatch();
    expect(
      await screen.findByText("전체 60건 중 성공 55건, 실패 5건, 제외 0건입니다."),
    ).not.toBeNull();
    expect(screen.getByRole("tab", { name: "실패 5건" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByRole("tab", { name: "성공 55건" })).not.toBeNull();
  });

  it("실패한 줄마다 파일 줄 번호와 원인, 고치는 방법을 보여 준다", async () => {
    openBatch();
    const first = await firstFailedRow();
    expect(within(first).getByText("파일 8행")).not.toBeNull();
    expect(within(first).getByText(/이메일: 이메일 형식이 올바르지 않습니다/)).not.toBeNull();
    expect(within(first).getByText(/고치는 방법: name@example.com/)).not.toBeNull();
  });

  it("성공 탭은 성공한 줄과 만들어진 고객 링크를 보여 준다", async () => {
    const user = userEvent.setup();
    openBatch();
    await user.click(await screen.findByRole("tab", { name: "성공 55건" }));
    const list = await screen.findByRole("list", { name: "성공한 줄" });
    expect(within(list).getAllByRole("link", { name: "고객 보기" })[0]?.getAttribute("href")).toBe(
      "/customers/1002",
    );
  });

  it("앱에서 고친 값을 저장하면 고침 저장됨으로 바뀌고 다시 처리하면 실패가 줄어든다", async () => {
    const user = userEvent.setup();
    openBatch();
    const first = await firstFailedRow();
    const input = within(first).getByLabelText("이메일");
    await user.clear(input);
    await user.type(input, "fixed@example.com");
    await user.click(within(first).getByRole("button", { name: "고친 값 저장" }));
    expect(await within(first).findByText("고침 저장됨")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "실패한 줄만 다시 처리" }));
    expect(
      await screen.findByText("전체 60건 중 성공 56건, 실패 4건, 제외 0건입니다."),
    ).not.toBeNull();
    expect(migrationState.remainingThisMonth).toBe(3);
  });

  it("다시 처리해 마지막 실패 쪽이 사라져도 남은 실패 줄로 돌아갈 수 있다", async () => {
    const batch = migrationState.batches[0];
    if (!batch?.detail.counts) throw new Error("Missing import test fixture");
    batch.failedRows = Array.from({ length: 26 }, (_, index) => index + 2);
    batch.detail.counts = { ...batch.detail.counts, succeeded: 34, failed: 26 };
    batch.fixes[27] = {
      customerName: "고친 고객",
      customerEmail: "fixed@example.com",
      customerPhone: "010-1234-5678",
    };

    const user = userEvent.setup();
    openBatch();
    await user.click(await screen.findByRole("button", { name: "2쪽" }));
    expect(await screen.findByText("파일 27행")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "실패한 줄만 다시 처리" }));

    await user.click(await screen.findByRole("button", { name: "마지막 결과 쪽 보기" }));
    expect(await screen.findByText("파일 2행")).not.toBeNull();
    expect(screen.getByText("전체 60건 중 성공 35건, 실패 25건, 제외 0건입니다.")).not.toBeNull();
    expect(screen.queryByText("파일 27행")).toBeNull();
  });

  it("값을 바꾸지 않고 저장하면 서버에 보내지 않고 안내한다", async () => {
    const user = userEvent.setup();
    let called = false;
    server.use(
      http.put("/api/import-batches/:batchId/rows/:rowNumber/correction", () => {
        called = true;
        return HttpResponse.json({});
      }),
    );
    openBatch();
    const first = await firstFailedRow();
    await user.click(within(first).getByRole("button", { name: "고친 값 저장" }));
    expect(
      within(first).getByText("바꾼 값이 없습니다. 값을 고친 뒤 저장해 주세요."),
    ).not.toBeNull();
    expect(called).toBe(false);
  });

  it("여전히 틀린 값은 계속 실패로 남고 원인이 보인다", async () => {
    const user = userEvent.setup();
    openBatch();
    const first = await firstFailedRow();
    const input = within(first).getByLabelText("이메일");
    await user.clear(input);
    await user.type(input, "또틀림");
    await user.click(within(first).getByRole("button", { name: "고친 값 저장" }));
    await waitFor(() => expect(within(first).queryByText("고침 저장됨")).toBeNull());
    expect(within(first).getByText(/이메일 형식이 올바르지 않습니다/)).not.toBeNull();
  });

  it("저장이 실패하면 사유를 보여 준다", async () => {
    const user = userEvent.setup();
    server.use(
      http.put("/api/import-batches/:batchId/rows/:rowNumber/correction", () =>
        mockErrors.server(),
      ),
    );
    openBatch();
    const first = await firstFailedRow();
    const input = within(first).getByLabelText("이메일");
    await user.clear(input);
    await user.type(input, "a@b.co");
    await user.click(within(first).getByRole("button", { name: "고친 값 저장" }));
    expect(await within(first).findByRole("alert")).not.toBeNull();
  });

  // 링크 이동(<a href download>)은 시연의 모의 서버가 가로채지 못해 HTML이 .htm 파일로 저장됐다.
  // 요청으로 받아 파일로 저장하므로 링크가 아니라 버튼이다.
  it("실패한 줄을 CSV 파일로 저장한다(UTF-8 BOM 보존, 서버가 알려 준 파일 이름 이전_실패한_줄.csv)", async () => {
    const user = userEvent.setup();
    openBatch();
    const button = await screen.findByRole("button", { name: "실패한 줄 내려받기 (CSV)" });
    expect(screen.queryByRole("button", { name: /재업로드용/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "실패한 줄 내려받기 (CSV)" })).toBeNull();
    await user.click(button);
    await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1));
    const [blob, fileName] = vi.mocked(saveBlob).mock.calls[0] as [Blob, string];
    expect(fileName).toBe("이전_실패한_줄.csv");
    const bytes = await readBytes(blob);
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toContain("원본 행 번호,고객번호,성명,실패 원인");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each(["report", "retry"] as const)(
    "계정이 바뀌면 늦게 도착한 %s 파일을 저장하지 않는다",
    async (purpose) => {
      vi.stubEnv("NEXT_PUBLIC_IMPORT_RETRY_CSV", "enabled");
      const deferred = Promise.withResolvers<{ blob: Blob; fileName: string }>();
      const fetchFile = vi
        .spyOn(migrationApi, "fetchFailedRowsCsv")
        .mockReturnValue(deferred.promise);
      const user = userEvent.setup();
      openBatch();
      const name = purpose === "retry" ? "재업로드용 내려받기 (CSV)" : "실패한 줄 내려받기 (CSV)";
      await user.click(await screen.findByRole("button", { name }));
      const signal = fetchFile.mock.calls[0]?.[2];
      expect(signal?.aborted).toBe(false);
      act(() => announceSessionChange({ type: "signed-out", scope: "member" }));
      expect(signal?.aborted).toBe(true);
      await act(async () => {
        deferred.resolve({ blob: new Blob(["test"]), fileName: "synthetic.csv" });
        await deferred.promise;
      });
      expect(saveBlob).not.toHaveBeenCalled();
    },
  );

  it("재업로드용은 retry=true로 요청하고 확인용 열 없이 서버 바이트 그대로 저장한다", async () => {
    vi.stubEnv("NEXT_PUBLIC_IMPORT_RETRY_CSV", "enabled");
    const user = userEvent.setup();
    const csv = "\uFEFF고객번호,실패 원인,고치는 방법\r\nA,원본값,업무메모\r\n";
    const name = "이전_재업로드.csv";
    server.use(
      http.get("/api/import-batches/:batchId/failed-rows.csv", ({ request }) => {
        if (new URL(request.url).search !== "?retry=true") return HttpResponse.error();
        return new HttpResponse(csv, {
          headers: {
            "Content-Type": "text/csv; charset=UTF-8",
            "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
          },
        });
      }),
    );
    openBatch();
    await user.click(await screen.findByRole("button", { name: "재업로드용 내려받기 (CSV)" }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1));
    const [blob, fileName] = vi.mocked(saveBlob).mock.calls[0] as [Blob, string];
    expect(fileName).toBe(name);
    expect(Array.from(await readBytes(blob))).toEqual(Array.from(new TextEncoder().encode(csv)));
  });

  it("구 서버가 확인용 파일을 돌려주면 재업로드 대신 화면 수정을 안내한다", async () => {
    vi.stubEnv("NEXT_PUBLIC_IMPORT_RETRY_CSV", "enabled");
    const user = userEvent.setup();
    openBatch();
    await user.click(await screen.findByRole("button", { name: "재업로드용 내려받기 (CSV)" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "이 화면에서 실패한 줄을 고쳐",
    );
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it("서버가 다른 파일 이름을 알려 주면 그 이름으로 저장한다", async () => {
    const user = userEvent.setup();
    server.use(
      http.get(
        "/api/import-batches/:batchId/failed-rows.csv",
        () =>
          new HttpResponse("\uFEFFa,b", {
            headers: {
              "Content-Type": "text/csv; charset=UTF-8",
              "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent("실패한_줄_20261226.csv")}`,
            },
          }),
      ),
    );
    openBatch();
    await user.click(await screen.findByRole("button", { name: "실패한 줄 내려받기 (CSV)" }));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1));
    expect(vi.mocked(saveBlob).mock.calls[0]?.[1]).toBe("실패한_줄_20261226.csv");
  });

  it("받은 내용이 HTML이면 파일로 저장하지 않고 안내한다", async () => {
    const user = userEvent.setup();
    server.use(
      http.get(
        "/api/import-batches/:batchId/failed-rows.csv",
        () =>
          new HttpResponse("<!doctype html><title>404</title>", {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      ),
    );
    openBatch();
    await user.click(await screen.findByRole("button", { name: "실패한 줄 내려받기 (CSV)" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "받은 내용이 CSV 파일이 아니어서 저장하지 않았습니다. 잠시 후 다시 눌러 주세요.",
    );
    expect(saveBlob).not.toHaveBeenCalled();
  });

  it.each([
    [401, "내려받을 권한이 없거나 로그인이 끝났습니다. 다시 로그인한 뒤 눌러 주세요."],
    [
      404,
      "이 가져오기 작업의 실패한 줄 파일을 찾을 수 없습니다. 화면을 새로 고친 뒤 다시 눌러 주세요.",
    ],
    [500, "실패한 줄 파일을 내려받지 못했습니다. 잠시 후 다시 눌러 주세요."],
  ])(
    "상태 %i로 실패하면 서버 문장 대신 앱 안내를 보이고 다시 누를 수 있다",
    async (status, text) => {
      const user = userEvent.setup();
      server.use(
        http.get("/api/import-batches/:batchId/failed-rows.csv", () =>
          HttpResponse.json({ code: "X", message: "서버 원문" }, { status }),
        ),
      );
      openBatch();
      await user.click(await screen.findByRole("button", { name: "실패한 줄 내려받기 (CSV)" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe(text);
      expect(screen.queryByText("서버 원문")).toBeNull();
      expect(saveBlob).not.toHaveBeenCalled();
      server.use(
        http.get(
          "/api/import-batches/:batchId/failed-rows.csv",
          () =>
            new HttpResponse("﻿a,b", { headers: { "Content-Type": "text/csv; charset=UTF-8" } }),
        ),
      );
      // 연속 클릭 잠금(300ms)이 풀린 뒤에 다시 누른다.
      await new Promise((resolve) => setTimeout(resolve, 350));
      await user.click(screen.getByRole("button", { name: "실패한 줄 내려받기 (CSV)" }));
      await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1));
    },
  );

  it("연결이 끊기면 연결 안내를 보인다", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("/api/import-batches/:batchId/failed-rows.csv", () => HttpResponse.error()),
    );
    openBatch();
    await user.click(await screen.findByRole("button", { name: "실패한 줄 내려받기 (CSV)" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "인터넷 연결을 확인한 뒤 다시 눌러 주세요.",
    );
  });

  it("연타해도 요청은 한 번만 보낸다", async () => {
    const user = userEvent.setup();
    let requests = 0;
    server.use(
      http.get("/api/import-batches/:batchId/failed-rows.csv", async () => {
        requests += 1;
        await new Promise((resolve) => setTimeout(resolve, 50));
        return new HttpResponse("﻿a,b", {
          headers: { "Content-Type": "text/csv; charset=UTF-8" },
        });
      }),
    );
    openBatch();
    const button = await screen.findByRole("button", { name: "실패한 줄 내려받기 (CSV)" });
    await user.dblClick(button);
    await waitFor(() => expect(saveBlob).toHaveBeenCalledTimes(1));
    expect(requests).toBe(1);
  });

  it("실패가 없으면 성공 탭을 먼저 보여 주고 내려받기 안내를 숨긴다", async () => {
    const batch = migrationState.batches[0];
    if (batch) {
      batch.failedRows = [];
      if (batch.detail.counts) {
        batch.detail.counts = { ...batch.detail.counts, succeeded: 60, failed: 0 };
      }
    }
    openBatch();
    expect(
      await screen.findByText("전체 60건 중 성공 60건, 실패 0건, 제외 0건입니다."),
    ).not.toBeNull();
    expect(screen.getByRole("tab", { name: "성공 60건" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.queryByRole("button", { name: "실패한 줄 내려받기 (CSV)" })).toBeNull();
  });

  it("줄별 결과를 불러오지 못하면 오류 화면을 보여 준다", async () => {
    server.use(http.get("/api/import-batches/:batchId/rows", () => mockErrors.server()));
    openBatch();
    expect(await screen.findAllByText("문제가 발생했습니다")).not.toBeNull();
  });
});
