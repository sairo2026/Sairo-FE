import { describe, expect, it, vi } from "vitest";
import { apiFetch } from "@/shared/api/client";
import { PREVIEW_TIMEOUT_MS, fetchImportPreview } from "./migration.api";

vi.mock("@/shared/api/client", () => ({
  apiFetch: vi.fn(),
  withQuery: (path: string, query: Record<string, unknown>) =>
    `${path}?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`,
}));

describe("fetchImportPreview", () => {
  it("대량 반입 중 느린 미리보기를 기본 10초보다 길게 기다리고 재시도 정책은 그대로 둔다", async () => {
    vi.mocked(apiFetch).mockResolvedValue({});

    await fetchImportPreview({ batchId: 7, page: 0, size: 50 });

    expect(PREVIEW_TIMEOUT_MS).toBe(30_000);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    const [path, options] = vi.mocked(apiFetch).mock.calls[0] ?? [];
    expect(path).toBe("/api/import-batches/7/preview?page=0&size=50");
    expect(options).toMatchObject({ timeoutMs: PREVIEW_TIMEOUT_MS });
    expect(options).not.toHaveProperty("retry");
  });
});
