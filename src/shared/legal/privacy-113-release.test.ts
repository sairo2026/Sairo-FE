import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/legal/source/[termsCode]/[version]/route";
import { findCatalogLegalDocument, findLegalDocument, legalVersionPeriods } from "./registry";

const source = (version: string) =>
  GET(new Request("http://localhost/legal/source/PRIVACY/" + version), {
    params: Promise.resolve({ termsCode: "PRIVACY", version }),
  });

afterEach(() => vi.useRealTimers());

it("공개 직전까지 1.1.2를 유지하고 공개부터 같은 정정본 원문을 제공한다", async () => {
  const privacy = findLegalDocument("privacy");
  // 1.1.3은 1.2 게시 이후 이전 판이다. 1.1.3의 게시 시각은 이전 판 기록에 있다.
  if (!privacy?.previous?.publishedAt) throw new Error("Privacy 1.1.3 publication time is missing");
  const publication = Date.parse(privacy.previous.publishedAt);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(publication - 1);
  expect((await source("1.1.3")).status).toBe(404);
  expect(findCatalogLegalDocument("PRIVACY", "1.1.3")?.version).toBe("1.1.3");
  expect(findCatalogLegalDocument("PRIVACY", "9.9")).toBeUndefined();
  expect(legalVersionPeriods(privacy, publication - 1)[0]).toMatchObject({
    version: "1.1.2",
    isCurrent: true,
  });
  vi.setSystemTime(publication);
  const response = await source("1.1.3");
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const raw = Buffer.from(await response.arrayBuffer());
  expect(raw.length).toBe(21_801);
  expect(createHash("sha256").update(raw).digest("hex")).toBe(
    "a8eb291d187a2edfd11110aa650c558bc89f79ee15ab0d899b8de2dd74bc3175",
  );
  const body = raw.toString("utf8");
  expect(body).toContain("2026년 12월 12일 정정본 1.1.1");
  expect(body).toContain("2026년 12월 12일 정정본 1.1.2");
  expect(legalVersionPeriods(privacy, publication)[0]).toMatchObject({
    version: "1.1.3",
    isCurrent: true,
  });
  const previous = await source("1.1.2");
  expect(previous.status).toBe(200);
  expect(
    createHash("sha256")
      .update(Buffer.from(await previous.arrayBuffer()))
      .digest("hex"),
  ).toBe("d487034ab5325a256672c7f1f54c47eae20c3b59f47f904e25d1940bc283535b");
});
