import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import { apiFetch } from "@/shared/api/client";
import {
  IMPORT_SLOW_TIMEOUT_MS,
  PREVIEW_TIMEOUT_MS,
  SLOW_IMPORT_READ_RETRY,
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
  const apiError = (status: number) => new ApiError(status, { code: "X", message: "m" });

  it("원본을 다시 읽어 대사하므로 기본 10초보다 길게 기다리고 시간 초과 뒤에는 다시 보내지 않는다", async () => {
    vi.mocked(apiFetch).mockClear();
    vi.mocked(apiFetch).mockResolvedValue({});

    await fetchImportPreservation(7);

    const [path, options] = vi.mocked(apiFetch).mock.calls[0] ?? [];
    expect(path).toBe("/api/import-batches/7/preservation");
    expect(options).toMatchObject({ timeoutMs: IMPORT_SLOW_TIMEOUT_MS });
    expect(options?.retry).toEqual({ onTimeout: false });
  });

  it("보존 기능이 없는 구버전 서버(404·405)만 null이고 권한 오류·서버 오류·시간 초과는 던진다", async () => {
    for (const status of [404, 405]) {
      vi.mocked(apiFetch).mockRejectedValueOnce(apiError(status));
      await expect(fetchImportPreservation(7)).resolves.toBeNull();
    }
    for (const status of [403, 409, 500, 503]) {
      vi.mocked(apiFetch).mockRejectedValueOnce(apiError(status));
      await expect(fetchImportPreservation(7)).rejects.toBeInstanceOf(ApiError);
    }
    vi.mocked(apiFetch).mockRejectedValueOnce(new Error("timeout"));
    await expect(fetchImportPreservation(7)).rejects.toThrow("timeout");
  });
});
