// @vitest-environment node

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const source = readFileSync(resolve("public/sairo-pwa.js"), "utf8");
const origin = "https://app.sairo.agency";

function loadWorker(network: ReturnType<typeof vi.fn>) {
  const workers = new Map<string, (event: unknown) => void>();
  runInNewContext(source, {
    URL,
    Response,
    fetch: network,
    self: {
      location: { origin },
      addEventListener: (name: string, listener: (event: unknown) => void) =>
        workers.set(name, listener),
    },
  });
  return (overrides: Partial<Request> = {}) => {
    const request = {
      url: `${origin}/visit-responses/synthetic-fixture`,
      mode: "navigate",
      destination: "document",
      method: "GET",
      ...overrides,
    };
    const respondWith = vi.fn<(response: Promise<Response>) => void>();
    workers.get("fetch")?.({ request, respondWith });
    return { request, respondWith };
  };
}

describe("PWA 오프라인 응답", () => {
  it("연결이 끊겨도 일반 안내만 응답하고 링크나 인증 정보를 포함하지 않는다", async () => {
    const network = vi.fn().mockRejectedValueOnce(new TypeError("Network unavailable"));
    const { request, respondWith } = loadWorker(network)();

    const response = await respondWith.mock.calls[0]?.[0];
    expect(network).toHaveBeenCalledExactlyOnceWith(request);
    expect(response?.status).toBe(503);
    expect(response?.headers.get("Cache-Control")).toBe("no-store");
    expect(response?.headers.get("Referrer-Policy")).toBe("no-referrer");
    const html = await response?.text();
    expect(html).toContain("네트워크 연결을 확인해 주세요");
    expect(html).toContain("다시 시도");
    expect(html).not.toContain("synthetic-fixture");
  });

  it("연결이 돌아오면 서버 응답을 그대로 반환한다", async () => {
    const serverResponse = new Response("server page", { status: 401 });
    const { respondWith } = loadWorker(vi.fn().mockResolvedValueOnce(serverResponse))();
    expect(await respondWith.mock.calls[0]?.[0]).toBe(serverResponse);
  });

  it.each([
    { method: "POST" },
    { mode: "cors", destination: "" },
    { destination: "iframe" },
    { url: `${origin}/api/billing` },
    { url: "https://example.com/" },
  ] satisfies Partial<Request>[])("업무 요청을 가로채지 않는다 (%j)", (overrides) => {
    const network = vi.fn();
    const { respondWith } = loadWorker(network)(overrides);
    expect(respondWith).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });
});
