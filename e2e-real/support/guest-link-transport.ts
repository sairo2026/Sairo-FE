import type { Page, Request } from "@playwright/test";
import { expect } from "./test";

const routes = {
  customer: {
    page: "/visit-responses",
    api: "/api/public/customer-visit-links/",
    read: "/api/public/customer-visit-links/access/read",
  },
  approver: {
    page: "/approver",
    api: "/api/public/approver-property-links/",
    read: "/api/public/approver-property-links/access/conditions/read",
  },
} as const;

/** Issued disposable fixtures still use the old path. Both forms must use the same body-only API. */
export async function assertGuestLinkTransport(
  page: Page,
  role: keyof typeof routes,
  issued: string,
  mode: "legacy" | "fragment",
) {
  const route = routes[role];
  const token = decodeURIComponent(issued.split("/").at(-1) ?? "");
  expect(token.length).toBeGreaterThanOrEqual(16);
  let tokenUrlRequests = 0;
  const observe = (request: Request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith(route.api) && decodeURIComponent(url.href).includes(token)) {
      tokenUrlRequests += 1;
    }
  };
  page.on("request", observe);
  try {
    const reading = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === route.read && response.request().method() === "POST",
    );
    const navigation = await page.goto(
      mode === "legacy" ? issued : route.page + "#" + encodeURIComponent(token),
    );
    const response = await reading;
    expect(response.status()).toBe(200);
    expect(navigation?.headers()["referrer-policy"]).toBe("no-referrer");
    expect(navigation?.headers()["cache-control"]).toContain("no-store");
    expect(response.headers()["cache-control"]).toContain("no-store");
    expect(response.request().headers()["referer"]).toBeUndefined();
    expect(response.request().postDataJSON()?.token === token).toBe(true);
    expect(tokenUrlRequests).toBe(0);
    console.log("SAIRO-EVIDENCE guest link " + role + " " + mode + " body read HTTP 200 no-store");
  } finally {
    page.off("request", observe);
  }
}
