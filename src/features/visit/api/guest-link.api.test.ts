import { afterEach, expect, it, vi } from "vitest";
import { approverAccessKey, guestLinkFetch } from "./guest-link.api";

const token = "approved-synthetic-customer-token";
afterEach(() => vi.unstubAllGlobals());

it("uses a fixed POST read address and never retries through a token URL", async () => {
  const fetchRequest = vi.fn(async () => new Response("gone", { status: 404 }));
  vi.stubGlobal("fetch", fetchRequest);
  await expect(guestLinkFetch("customer", token, "/portal/preferences", {})).rejects.toMatchObject({
    status: 404,
  });
  expect(fetchRequest).toHaveBeenCalledTimes(1);
  const [url, init] = fetchRequest.mock.calls[0] as unknown as [string, RequestInit];
  expect(new URL(url, "http://localhost").pathname).toBe(
    "/api/public/customer-visit-links/access/portal/preferences/read",
  );
  expect(url).not.toContain(token);
  expect(init).toMatchObject({ method: "POST", cache: "no-store" });
  expect(JSON.parse(String(init.body))).toEqual({ token });
});

it("keeps the original write method, body, version and idempotency headers", async () => {
  const fetchRequest = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchRequest);
  const payload = { appliesFrom: "2026-12-13T14:00:00+09:00" };
  await guestLinkFetch("approver", token, "/conditions", {
    method: "PUT",
    body: payload,
    headers: { "If-Match": "7" },
    idempotencyKey: "synthetic-write-key",
  });
  const [url, init] = fetchRequest.mock.calls[0] as unknown as [string, RequestInit];
  expect(new URL(url, "http://localhost").pathname).toBe(
    "/api/public/approver-property-links/access/conditions",
  );
  expect(url).not.toContain(token);
  expect(init.method).toBe("PUT");
  expect(JSON.parse(String(init.body))).toEqual({ token, payload });
  const headers = new Headers(init.headers);
  expect(headers.get("If-Match")).toBe("7");
  expect(headers.get("Idempotency-Key")).toBe("synthetic-write-key");
  expect(approverAccessKey({ token, scope: "tab-specific-query-scope" })).toBe(
    "tab-specific-query-scope",
  );
});
