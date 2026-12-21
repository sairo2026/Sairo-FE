import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/legal/source/[termsCode]/[version]/route";
import { confirmedPublicLegalVersion } from "@/shared/lib/server-public-data";
import {
  effectiveLegalVersion,
  findCatalogLegalDocument,
  findLegalDocument,
  legalVersionPeriods,
} from "./registry";
import { legalVersionGate } from "./version-gate";

const publishing = Date.parse("2026-12-13T18:00:00+09:00");
const effective = Date.parse("2026-12-15T19:00:00+09:00");
const source = (version: string) =>
  GET(new Request(`http://localhost/legal/source/TOS/${version}`), {
    params: Promise.resolve({ termsCode: "TOS", version }),
  });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("게시 전에는 이전 기본판을 보존하고 사전 게시, 정확 시행, 원문 해시를 구분한다", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const terms = findLegalDocument("terms");
  if (!terms) throw new Error("TOS is missing");

  vi.setSystemTime(publishing - 1);
  expect(effectiveLegalVersion(terms, Date.now())).toBe("1.1");
  expect(legalVersionGate("/legal/terms", new URLSearchParams("version=1.2"))).toBe("not-found");
  expect((await source("1.2")).status).toBe(404);
  // 이미 전환된 서버의 응답은 사용자의 느린 기기 시계에서도 읽을 수 있다.
  expect(findCatalogLegalDocument("TOS", "1.2")?.version).toBe("1.2");
  expect(findCatalogLegalDocument("TOS", "9.9")).toBeUndefined();

  vi.setSystemTime(publishing);
  const response = await source("1.2");
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const raw = Buffer.from(await response.arrayBuffer());
  expect(raw.length).toBe(22_202);
  expect(createHash("sha256").update(raw).digest("hex")).toBe(
    "1294ce55ce1d7573033db3637e05bf7dddaae58c09db3b23d1d4ef13a61f02b7",
  );
  expect(legalVersionGate("/legal/terms", new URLSearchParams("version=1.2"))).toBe("pass");
  vi.setSystemTime(Date.parse("2026-12-13T19:00:00+09:00"));
  expect(effectiveLegalVersion(terms, Date.now())).toBe("1.1");
  const stillPublished = await source("1.2");
  expect(stillPublished.status).toBe(200);
  expect(stillPublished.headers.get("Cache-Control")).toBe("no-store");
  expect(Buffer.from(await stillPublished.arrayBuffer())).toEqual(raw);
  vi.setSystemTime(effective - 1);
  expect(effectiveLegalVersion(terms, Date.now())).toBe("1.1");
  // 12월 15일 19:00 예정 시행은 연기했다. 예정 시각과 그 뒤에도 1.1을 적용하고 날짜를 단정하지 않는다.
  expect(terms.postponed).toBe(true);
  for (const asOf of [effective, effective + 365 * 24 * 60 * 60 * 1000]) {
    vi.setSystemTime(asOf);
    expect(effectiveLegalVersion(terms, Date.now())).toBe("1.1");
  }
  const readCatalog = vi.fn();
  vi.stubGlobal("fetch", readCatalog);
  readCatalog.mockImplementation(async () =>
    Response.json({
      items: [
        {
          termsCode: "TOS",
          version: "1.2",
          category: "AGREEMENT",
          required: true,
          documentUrl: "/legal/terms",
          title: "이용약관",
          reconsentRequired: false,
          changeSummary: null,
        },
      ],
    }),
  );
  // 새 시행 일정은 화면 등록값의 연기 표시를 먼저 해제한 뒤에만 반영한다.
  expect(await confirmedPublicLegalVersion(terms, Date.now())).toBe("1.1");
  expect(readCatalog).not.toHaveBeenCalled();
  const periods = legalVersionPeriods(terms, Date.now());
  expect(periods[0]).toMatchObject({
    version: "1.2",
    isUpcoming: true,
    isCurrent: false,
    period: "시행 연기",
  });
  expect(periods[1]).toMatchObject({ version: "1.1", isCurrent: true });
  expect(periods[1]?.period).toMatch(/부터$/);
  expect(periods.map((item) => item.period).join(" ")).not.toMatch(
    /12월 15일|시행 확인 대기|시행 예정/,
  );
  for (const version of ["1.0", "1.1"]) expect((await source(version)).status).toBe(200);
  const purchase = await GET(
    new Request("http://localhost/legal/source/SUBSCRIPTION_PURCHASE/1.1"),
    { params: Promise.resolve({ termsCode: "SUBSCRIPTION_PURCHASE", version: "1.1" }) },
  );
  expect(purchase.status).toBe(200);
  expect(
    createHash("sha256")
      .update(Buffer.from(await purchase.arrayBuffer()))
      .digest("hex"),
  ).toBe("011d39a2d4c8a1cf4ca253d0299a0a07ca00f9e72d8820404f3baedd118b7d86");
});
