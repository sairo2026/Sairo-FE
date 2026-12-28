import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import { apiFetch } from "@/shared/api/client";
import {
  FAILED_ROWS_DEFAULT_FILE_NAME,
  FailedRowsDownloadError,
  IMPORT_SLOW_TIMEOUT_MS,
  PREVIEW_TIMEOUT_MS,
  SLOW_IMPORT_READ_RETRY,
  failedRowsFileName,
  fetchFailedRowsCsv,
  fetchImportPreservation,
  fetchImportPreview,
  confirmImportMapping,
  fetchMappingSuggestion,
} from "./migration.api";

vi.mock("@/shared/api/client", () => ({
  apiFetch: vi.fn(),
  withQuery: (path: string, query: Record<string, unknown>) =>
    `${path}?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`,
}));

describe("fetchImportPreview", () => {
  it("대량 반입 중 느린 미리보기를 기본 10초보다 길게 기다리고 시간 초과 뒤에는 다시 보내지 않는다", async () => {
    vi.mocked(apiFetch).mockResolvedValue({});

    await fetchImportPreview({ batchId: 7, page: 0, size: 50 });

    expect(PREVIEW_TIMEOUT_MS).toBe(30_000);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    const [path, options] = vi.mocked(apiFetch).mock.calls[0] ?? [];
    expect(path).toBe("/api/import-batches/7/preview?page=0&size=50");
    expect(options).toMatchObject({ timeoutMs: PREVIEW_TIMEOUT_MS });
    // 502·503·504와 연결 실패의 기본 재시도 횟수는 그대로 두고 시간 초과만 다시 보내지 않는다.
    expect(options?.retry).toEqual({ onTimeout: false });
    expect(SLOW_IMPORT_READ_RETRY).toEqual({ onTimeout: false });
  });
});

describe("fetchMappingSuggestion", () => {
  it("매핑 제안도 시간 초과 뒤에는 다시 보내지 않는다", async () => {
    vi.mocked(apiFetch).mockClear();
    vi.mocked(apiFetch).mockResolvedValue({});

    await fetchMappingSuggestion(7);

    const [path, options] = vi.mocked(apiFetch).mock.calls[0] ?? [];
    expect(path).toBe("/api/import-batches/7/mapping-suggestion");
    expect(options?.retry).toEqual({ onTimeout: false });
  });

  it("매핑 제안은 SD-088 기준(15초)보다 먼저 끊지 않는다", async () => {
    vi.mocked(apiFetch).mockClear();
    vi.mocked(apiFetch).mockResolvedValue({});

    await fetchMappingSuggestion(7);

    const [, options] = vi.mocked(apiFetch).mock.calls[0] ?? [];
    expect(IMPORT_SLOW_TIMEOUT_MS).toBe(30_000);
    expect(options?.timeoutMs).toBe(IMPORT_SLOW_TIMEOUT_MS);
  });
});

describe("confirmImportMapping", () => {
  it("매핑 저장은 SD-088 기준(15초)보다 먼저 끊지 않고 저장 요청은 다시 보내지 않는다", async () => {
    vi.mocked(apiFetch).mockClear();
    vi.mocked(apiFetch).mockResolvedValue({});

    await confirmImportMapping({ batchId: 7, version: 3, body: {} as never });

    const [path, options] = vi.mocked(apiFetch).mock.calls[0] ?? [];
    expect(path).toBe("/api/import-batches/7/mapping");
    expect(options).toMatchObject({ method: "PUT", timeoutMs: IMPORT_SLOW_TIMEOUT_MS });
    expect(options?.headers).toEqual({ "If-Match": "3" });
    // 변경 요청은 apiFetch가 다시 보내지 않으므로 retry를 따로 두지 않는다.
    expect(options).not.toHaveProperty("retry");
  });
});

describe("fetchImportPreservation", () => {
  it("원본을 다시 읽어 대사하므로 기본 10초보다 길게 기다리고 어떤 경우에도 자동으로 다시 보내지 않는다", async () => {
    vi.mocked(apiFetch).mockClear();
    vi.mocked(apiFetch).mockResolvedValue({});

    await fetchImportPreservation(7);

    const [path, options] = vi.mocked(apiFetch).mock.calls[0] ?? [];
    expect(path).toBe("/api/import-batches/7/preservation");
    expect(options).toMatchObject({ timeoutMs: IMPORT_SLOW_TIMEOUT_MS });
    // 연결 오류·502/503/504 재시도도 끈다(onTimeout만 끄면 공통 클라이언트가 최대 2회 더 보낸다).
    expect(options?.retry).toBe(false);
  });

  it("404·405·403을 포함해 모든 오류를 삼키지 않고 던진다", async () => {
    for (const status of [403, 404, 405, 409, 500, 503]) {
      vi.mocked(apiFetch).mockRejectedValueOnce(new ApiError(status, { code: "X", message: "m" }));
      await expect(fetchImportPreservation(7)).rejects.toBeInstanceOf(ApiError);
    }
    vi.mocked(apiFetch).mockRejectedValueOnce(new Error("timeout"));
    await expect(fetchImportPreservation(7)).rejects.toThrow("timeout");
  });
});

describe("failedRowsFileName", () => {
  const encoded = encodeURIComponent("이전_실패한_줄.csv");

  it("filename*(UTF-8)를 풀어 한글 이름을 쓴다", () => {
    expect(failedRowsFileName(`attachment; filename*=UTF-8''${encoded}`)).toBe(
      "이전_실패한_줄.csv",
    );
    expect(failedRowsFileName(`attachment; filename*=utf-8'ko'${encoded}`)).toBe(
      "이전_실패한_줄.csv",
    );
  });

  it("filename*가 filename보다 먼저다", () => {
    expect(failedRowsFileName(`attachment; filename="old.csv"; filename*=UTF-8''${encoded}`)).toBe(
      "이전_실패한_줄.csv",
    );
  });

  it("filename만 있어도 읽고 따옴표 안의 이스케이프를 푼다", () => {
    expect(failedRowsFileName('attachment; filename="failed rows.csv"')).toBe("failed rows.csv");
    expect(failedRowsFileName("attachment; filename=plain.csv")).toBe("plain.csv");
    expect(failedRowsFileName('attachment; filename="a\\"b.csv"')).toBe("ab.csv");
  });

  it("filename*를 읽을 수 없으면 filename을 쓴다", () => {
    expect(
      failedRowsFileName(`attachment; filename="fallback.csv"; filename*=UTF-8''%E0%A4%A`),
    ).toBe("fallback.csv");
    expect(
      failedRowsFileName(`attachment; filename="fallback.csv"; filename*=ISO-8859-1''${encoded}`),
    ).toBe("fallback.csv");
  });

  it("경로 문자와 제어 문자를 지운다", () => {
    expect(failedRowsFileName('attachment; filename="../../etc/passwd.csv"')).toBe("passwd.csv");
    expect(failedRowsFileName('attachment; filename="C:\\Users\\a\\x.csv"')).toBe("x.csv");
    expect(
      failedRowsFileName(`attachment; filename*=UTF-8''${encodeURIComponent("a/b\\c.csv")}`),
    ).toBe("c.csv");
    expect(failedRowsFileName(`attachment; filename*=UTF-8''a%00b%0D%0A%1Fc.csv`)).toBe("abc.csv");
    expect(
      failedRowsFileName(`attachment; filename*=UTF-8''${encodeURIComponent("a\u202Etxt.csv")}`),
    ).toBe("atxt.csv");
    expect(failedRowsFileName('attachment; filename="a<b>:c|d?e*.csv"')).toBe("abcde.csv");
  });

  it("확장자가 없거나 다르면 .csv를 붙이고 .CSV는 .csv로 맞춘다", () => {
    expect(failedRowsFileName('attachment; filename="결과"')).toBe("결과.csv");
    expect(failedRowsFileName('attachment; filename="결과.txt"')).toBe("결과.txt.csv");
    expect(failedRowsFileName('attachment; filename="결과."')).toBe("결과.csv");
    expect(failedRowsFileName('attachment; filename="결과.CSV"')).toBe("결과.csv");
  });

  it("따옴표 안의 세미콜론과 filename* 모양의 글자를 매개변수로 읽지 않는다", () => {
    expect(failedRowsFileName("attachment; filename=\"a; filename*=UTF-8''evil.csv\"")).toBe(
      "a; filename=UTF-8''evil.csv",
    );
    expect(failedRowsFileName('attachment; filename="x;filename=bad.csv"')).toBe(
      "x;filename=bad.csv",
    );
    expect(failedRowsFileName('attachment; foo="a;filename=bad.csv"; filename=good.csv')).toBe(
      "good.csv",
    );
  });

  it("filename이나 filename*가 두 번 나오면 어느 쪽도 믿지 않고 기본 이름을 쓴다", () => {
    for (const header of [
      "attachment; filename=first.csv; filename=second.csv",
      'attachment; filename="first.csv"; filename="second.csv"',
      "attachment; filename*=UTF-8''first.csv; filename*=UTF-8''second.csv",
      "attachment; filename*=UTF-8''first.csv; filename*=UTF-8''",
      "attachment; filename*=UTF-8''first.csv; filename*=",
      "attachment; filename=first.csv; filename=",
    ]) {
      expect(failedRowsFileName(header)).toBe(FAILED_ROWS_DEFAULT_FILE_NAME);
    }
    // 따옴표 안의 쉼표는 이름의 일부로 둔다.
    expect(failedRowsFileName('attachment; filename="a, b.csv"')).toBe("a, b.csv");
    // 서로 다른 두 매개변수(filename과 filename*)는 정상이며 filename*가 먼저다.
    expect(failedRowsFileName("attachment; filename=old.csv; filename*=UTF-8''new.csv")).toBe(
      "new.csv",
    );
  });

  it("따옴표 문법이 틀린 파일 이름은 읽지 않고 기본 이름을 쓴다", () => {
    for (const header of [
      'attachment; filename="broken.csv',
      'attachment; filename="broken.csv; filename=next.csv',
      'attachment; filename="broken.csv; filename="next.csv"',
      'attachment; filename=a"b".csv',
      "attachment; filename*=\"UTF-8''x.csv\"",
      "attachment; filename*=\"UTF-8''x.csv\"; filename=next.csv",
      "attachment; filename*=x.csv; filename=next.csv",
      "attachment; filename*=; filename=next.csv",
      "attachment; filename*=UTF-8''; filename=next.csv",
      "attachment; filename*=UTF-8''%00; filename=next.csv",
      "attachment; filename*=UTF-8''..; filename=next.csv",
      "attachment; filename*=UTF-8''a'b.csv",
      "attachment; filename*=UTF-8''a'b.csv; filename=next.csv",
      "attachment; filename*=UTF-8''이전.csv; filename=next.csv",
      "attachment; filename*=UTF-8''a\"b\".csv",
      'attachment; filename=a"b".csv; filename=next.csv',
      "attachment; filename=report.csv, attachment",
      "attachment, attachment; filename=report.csv",
      'attachment; filename="a.csv", inline; filename="b.csv"',
      "; filename=report.csv",
      "filename=report.csv",
      "attach ment; filename=report.csv",
      "attachment; filename=report.csv, attachment; filename=next.csv",
      "attachment; filename=a b.csv",
      "attachment; filename=",
      "attachment; filename=a(b).csv",
      'attachment; filename="a.csv"b"',
      "attachment; filename=\"broken.csv; filename*=UTF-8''%EA%B0%80.csv",
    ]) {
      expect(failedRowsFileName(header)).toBe(FAILED_ROWS_DEFAULT_FILE_NAME);
    }
    // 파일 이름 값의 따옴표 문법이 틀리면 헤더 전체를 믿지 않고 복구하지 않는다.
    expect(failedRowsFileName('attachment; filename="a.csv"x; filename=next.csv')).toBe(
      FAILED_ROWS_DEFAULT_FILE_NAME,
    );
    expect(failedRowsFileName('attachment; filename="a.csv"x"; filename=next.csv')).toBe(
      FAILED_ROWS_DEFAULT_FILE_NAME,
    );
    // 파일 이름과 무관한 매개변수의 문법 오류는 따옴표 짝만 맞으면 영향을 주지 않는다.
    expect(failedRowsFileName('attachment; foo="x"y; filename=next.csv')).toBe("next.csv");
    expect(failedRowsFileName('attachment; filename="closed.csv"; foo=bar')).toBe("closed.csv");
  });

  it("윈도우 예약 이름과 방향 제어 문자를 막는다", () => {
    for (const reserved of [
      "CON.csv",
      "nul.csv",
      "Com1.csv",
      "LPT9",
      "aux.txt.csv",
      "PRN . csv",
      "COM\u00b9.csv",
      "LPT\u00b2",
      "com\u00b3.txt.csv",
      "CONIN$.csv",
      "conout$",
    ]) {
      expect(failedRowsFileName(`attachment; filename="${reserved}"`)).toBe(
        FAILED_ROWS_DEFAULT_FILE_NAME,
      );
    }
    expect(failedRowsFileName('attachment; filename="console.csv"')).toBe("console.csv");
    expect(
      failedRowsFileName(`attachment; filename*=UTF-8''${encodeURIComponent("a\u061Cb.csv")}`),
    ).toBe("ab.csv");
  });

  it("이름이 너무 길면 줄인다", () => {
    const name = failedRowsFileName(`attachment; filename="${"가".repeat(300)}.csv"`);
    expect(name).toBe(`${"가".repeat(100)}.csv`);
  });

  it("없거나 쓸 수 없으면 기본 이름을 쓴다", () => {
    expect(FAILED_ROWS_DEFAULT_FILE_NAME).toBe("이전_실패한_줄.csv");
    for (const header of [
      null,
      "",
      "attachment",
      'attachment; filename=""',
      'attachment; filename="..."',
      'attachment; filename="/"',
      'attachment; filename=".csv"',
      "attachment; filename*=UTF-8''%00",
      "attachment; filename*=UTF-8''%E0%A4%A",
    ]) {
      expect(failedRowsFileName(header)).toBe(FAILED_ROWS_DEFAULT_FILE_NAME);
    }
  });
});

describe("fetchFailedRowsCsv", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(response: Response | Error) {
    const fetchMock = vi.fn(() =>
      response instanceof Error ? Promise.reject(response) : Promise.resolve(response),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it.each(["report", "retry"] as const)("빈 CSV는 저장하지 않는다 (%s)", async (purpose) => {
    stubFetch(
      new Response("", {
        headers: {
          "Content-Type": "text/csv",
          "Content-Disposition":
            "attachment; filename*=UTF-8''" + encodeURIComponent("이전_재업로드.csv"),
        },
      }),
    );
    await expect(fetchFailedRowsCsv(1, purpose)).rejects.toMatchObject({ reason: "not-csv" });
  });

  it.each(["headers", "body"] as const)(
    "응답 대기 제한은 본문 수신까지 적용한다 (%s)",
    async (stage) => {
      vi.useFakeTimers();
      try {
        vi.stubGlobal("fetch", (_url: string, { signal }: { signal: AbortSignal }) => {
          const wait = () =>
            new Promise((_, reject) =>
              signal.addEventListener("abort", () => reject(signal.reason)),
            );
          return stage === "headers"
            ? wait()
            : Promise.resolve({
                ok: true,
                headers: new Headers({ "content-type": "text/csv" }),
                blob: wait,
              });
        });
        const check = expect(fetchFailedRowsCsv(1)).rejects.toMatchObject({ reason: "timeout" });
        await vi.advanceTimersByTimeAsync(60_000);
        await check;
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("서버가 알려 준 파일 이름과 원본 바이트를 함께 돌려준다", async () => {
    const fetchMock = stubFetch(
      new Response("\uFEFFa,b", {
        headers: {
          "Content-Type": "text/csv; charset=UTF-8",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent("실패한_줄_20261226.csv")}`,
        },
      }),
    );
    const { blob, fileName } = await fetchFailedRowsCsv(301);
    expect(fetchMock).toHaveBeenCalledWith("/api/import-batches/301/failed-rows.csv", {
      signal: expect.any(AbortSignal),
      credentials: "include",
      cache: "no-store",
    });
    // 기본 이름과 다른 이름으로 서버가 알려 준 이름이 그대로 넘어오는지 본다.
    expect(fileName).toBe("실패한_줄_20261226.csv");
    expect([...new Uint8Array(await blob.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("Content-Disposition이 없으면 기본 이름을 쓴다", async () => {
    stubFetch(new Response("a,b", { headers: { "Content-Type": "text/csv" } }));
    expect((await fetchFailedRowsCsv(1)).fileName).toBe(FAILED_ROWS_DEFAULT_FILE_NAME);
  });

  it.each([null, "이전_실패한_줄.csv"])(
    "구 서버의 확인용 응답(%s)을 재업로드 파일로 저장하지 않는다",
    async (name) => {
      const headers = new Headers({ "Content-Type": "text/csv" });
      if (name)
        headers.set(
          "Content-Disposition",
          `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
        );
      stubFetch(new Response("a,b", { headers }));
      await expect(fetchFailedRowsCsv(1, "retry")).rejects.toMatchObject({
        reason: "retry-unavailable",
      });
    },
  );

  it("CSV가 아니거나 오류 상태이면 이름을 읽기 전에 오류로 알린다", async () => {
    stubFetch(
      new Response("<html>", {
        headers: {
          "Content-Type": "text/html",
          "Content-Disposition": 'attachment; filename="x.csv"',
        },
      }),
    );
    await expect(fetchFailedRowsCsv(1)).rejects.toMatchObject({ reason: "not-csv" });
    stubFetch(new Response("{}", { status: 404, headers: { "Content-Type": "text/csv" } }));
    await expect(fetchFailedRowsCsv(1)).rejects.toMatchObject({ reason: "status", status: 404 });
    stubFetch(new TypeError("offline"));
    await expect(fetchFailedRowsCsv(1)).rejects.toBeInstanceOf(FailedRowsDownloadError);
  });
});
