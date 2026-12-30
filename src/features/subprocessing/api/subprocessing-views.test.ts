// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { server, startMockServer } from "@/mocks/server";
import {
  fetchSubprocessingStatus,
  fetchSubprocessingEvents,
  recordSubprocessingConsent,
  withdrawSubprocessingConsent,
  fetchUploadSubprocessingStatus,
} from "./subprocessing-consent.api";

let close: () => void;
beforeAll(() => {
  close = startMockServer();
});
afterEach(() => server.resetHandlers());
afterAll(() => close());
const base = "/api/offices/current/subprocessing-consent";
const access = { enabled: true, open: true, restricted: true, canManage: false };
const status = {
  ...access,
  current: null,
  copy: { version: "C3", status: "INTERNAL_CONFIRMED" },
  purposes: [],
  customerEmailGateEnforced: false,
};
it.each([true, false])(
  "업로드와 표시 요청을 구분하고 구서버(%s)의 불필요한 응답은 보관하지 않는다",
  async (legacy) => {
    const calls: string[] = [];
    const read = (request: Request) => {
      const url = new URL(request.url);
      calls.push(request.method + " " + url.pathname.slice(base.length) + url.search);
    };
    const display = legacy ? { ...status, unusedInternalField: "IGNORED" } : status;
    const event = {
      requirementType: "REQUIRED",
      eventType: "WITHDRAWAL",
      noticeVersion: "1",
      providerListVersion: "1",
      copyVersion: "C3",
      recordedAt: "2026-01-01T00:00:00Z",
    };
    const reply = ({ request }: { request: Request }) => {
      read(request);
      return HttpResponse.json({ changed: true, status: display });
    };
    server.use(
      http.get(base, ({ request }) => {
        read(request);
        return HttpResponse.json(
          !legacy && new URL(request.url).searchParams.get("view") === "access" ? access : display,
        );
      }),
      http.post(base, reply),
      http.post(base + "/withdrawals", reply),
      http.get(base + "/events", ({ request }) => {
        read(request);
        return HttpResponse.json({
          items: [
            legacy ? { ...event, id: 1, recordedByMembershipId: 2, purposeCode: "IGNORED" } : event,
          ],
        });
      }),
    );
    expect(await fetchUploadSubprocessingStatus()).toEqual(access);
    expect(await fetchSubprocessingStatus()).toEqual(status);
    expect(
      (
        await recordSubprocessingConsent({
          noticeVersion: "1",
          providerListVersion: "1",
          copyVersion: "C3",
          purposeCodes: ["REQUIRED"],
        })
      ).status,
    ).toEqual(status);
    expect((await withdrawSubprocessingConsent(["REQUIRED"])).status).toEqual(status);
    expect(await fetchSubprocessingEvents()).toEqual({ items: [event] });
    expect(calls).toEqual([
      "GET ?view=access",
      "GET ?view=display",
      "POST ?view=display",
      "POST /withdrawals?view=display",
      "GET /events?view=display",
    ]);
  },
);
