// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { LegalDocumentModal } from "@/shared/legal/legal-document-view";
import { findLegalDocument, findLegalDocumentByTermsCodeAndVersion } from "@/shared/legal/registry";
import type * as serverPublicData from "@/shared/lib/server-public-data";
import { CanonicalLegalDocument } from "./canonical-legal-document";

vi.mock("@/shared/lib/server-public-data", async (importOriginal) => ({
  ...(await importOriginal<typeof serverPublicData>()),
  loadPublicCompanyInfo: async () => undefined,
}));

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterAll(() => stopServer());

function open(slug: Parameters<typeof CanonicalLegalDocument>[0]["slug"], version?: unknown) {
  return CanonicalLegalDocument({
    slug,
    searchParams: Promise.resolve(version === undefined ? {} : { version: version as string }),
  });
}

function show(element: ReactElement) {
  render(<QueryClientProvider client={createQueryClient()}>{element}</QueryClientProvider>);
}

describe("공개 약관의 열람 버전", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it.each(["subscription-terms"] as const)(
    "%s 시행 전 기본 링크는 가입 동의 본문을, 공고 링크는 공고 본문을 연다",
    async (slug) => {
      vi.setSystemTime(new Date("2026-11-30T23:59:59.999+09:00"));
      const current = await open(slug);
      const notice = await open(slug, "1.1");
      expect(current.props.previousVersion).toBe("1.0");
      expect(current.props.upcomingDate).toBe("2026년 12월 1일");
      expect(notice.props.previousVersion).toBeUndefined();
      expect(notice.props.upcomingDate).toBe("2026년 12월 1일");
    },
  );

  it("구독약관 시행 전 기본 화면은 현재 시행 본문과 개정 공고 링크를 보여준다", async () => {
    vi.setSystemTime(new Date("2026-11-29T00:00:00+09:00"));
    show(await open("subscription-terms"));
    expect(
      screen.getByRole("heading", { level: 1, name: "구독·결제 약관 (시행 버전 1.0)" }),
    ).toBeTruthy();
    expect(
      screen.getByText(/현재 시행 중인 버전 1\.0입니다\. 개정 버전 1\.1은 2026년 12월 1일부터/),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "개정 버전 1.1 보기" }).getAttribute("href")).toBe(
      "/legal/subscription-terms?version=1.1",
    );
  });

  it("정정본 1.1.3은 실제 공개 시점부터 기본 본문이 되고 1.1.2를 보존한다", async () => {
    const publication = Date.parse(findLegalDocument("privacy")?.previous?.publishedAt ?? "");
    vi.setSystemTime(publication - 1);
    expect((await open("privacy")).props.previousVersion).toBe("1.1.2");
    await expect(open("privacy", "1.1.3")).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    vi.setSystemTime(publication);
    // 1.2는 아직 게시 전이므로 1.1.3이 시행 본문이고 1.2는 열리지 않는다.
    expect((await open("privacy")).props.previousVersion).toBe("1.1.3");
    await expect(open("privacy", "1.2")).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect((await open("privacy", "1.1.2")).props.previousVersion).toBe("1.1.2");
    // 1.2 게시부터는 1.2가 기본 본문이고 1.1.3과 1.1.2는 이전 판으로 남는다.
    vi.setSystemTime(Date.parse(findLegalDocument("privacy")?.publishedAt ?? ""));
    expect((await open("privacy")).props.previousVersion).toBeUndefined();
    expect((await open("privacy", "1.1.3")).props.previousVersion).toBe("1.1.3");
    expect((await open("privacy", "1.1.2")).props.previousVersion).toBe("1.1.2");
  });

  it("처리방침은 서버 표기 1.2.1을 기본으로 열고 먼저 안내한 1.2 주소도 같은 내용으로 연다", async () => {
    vi.setSystemTime(Date.parse(findLegalDocument("privacy")?.publishedAt ?? ""));
    const current = await open("privacy");
    expect(current.props.activeVersion).toBe("1.2.1");
    expect((await open("privacy", "1.2.1")).props.previousVersion).toBeUndefined();
    show(current);
    expect(screen.getByText("시행 버전 1.2.1 / 시행일 2026년 12월 22일")).toBeTruthy();
    expect(screen.getByText(/버전 1\.2\.1 · .* · 현재 시행 중 · 지금 보는 문서/)).toBeTruthy();
    cleanup();

    const former = await open("privacy", "1.2");
    expect(former.props.previousVersion).toBe("1.2");
    show(former);
    expect(screen.getByText("시행 버전 1.2 / 시행일 2026년 12월 22일")).toBeTruthy();
    expect(screen.getByText(/버전 1\.2\.1과 내용이 같고 버전 표기만 다릅니다/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "다른 버전 1.2.1 보기" }).getAttribute("href")).toBe(
      "/legal/privacy?version=1.2.1",
    );
  });

  it("시행 전 공고 화면은 시행 예정임을 알리고 현재 시행 본문으로 돌아갈 수 있다", async () => {
    vi.setSystemTime(new Date("2026-11-29T00:00:00+09:00"));
    show(await open("subscription-terms", "1.1"));
    expect(screen.getByRole("heading", { level: 1, name: "구독·결제 약관" })).toBeTruthy();
    expect(screen.getByText(/2026년 12월 1일부터 시행하는 개정 버전 1\.1입니다/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "현재 시행 버전 1.0 보기" }).getAttribute("href")).toBe(
      "/legal/subscription-terms?version=1.0",
    );
  });

  it("시행 전 현재 시행 버전 지정 링크도 개정 예정 안내와 함께 열린다", async () => {
    vi.setSystemTime(new Date("2026-11-29T00:00:00+09:00"));
    show(await open("subscription-terms", "1.0"));
    expect(
      screen.getByText(/현재 시행 중인 버전 1\.0입니다\. 개정 버전 1\.1은 2026년 12월 1일부터/),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "개정 버전 1.1 보기" }).getAttribute("href")).toBe(
      "/legal/subscription-terms?version=1.1",
    );
  });

  it("시행 이후 같은 기본 링크는 새 본문을 열고 버전 지정 링크는 보존된다", async () => {
    vi.setSystemTime(new Date("2026-12-01T00:00:00+09:00"));
    const current = await open("subscription-terms");
    const old = await open("subscription-terms", "1.0");
    expect(current.props.upcomingDate).toBeUndefined();
    expect(current.props.previousVersion).toBeUndefined();
    expect(old.props.previousVersion).toBe("1.0");
    expect(old.props.upcomingDate).toBeUndefined();
  });

  it("처리방침 정정본 1.1.2는 시행일 이후 기본으로 열리고 1.1.1, 1.1, 1.0은 그대로 열람된다", async () => {
    vi.setSystemTime(new Date("2026-12-12T16:28:20.478+09:00"));
    const before = await open("privacy");
    expect(before.props.previousVersion).toBe("1.1.1");
    expect(before.props.upcomingDate).toBeUndefined();
    await expect(open("privacy", "1.1.2")).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;404");

    vi.setSystemTime(new Date("2026-12-12T16:28:20.479+09:00"));
    const current = await open("privacy");
    expect(current.props.previousVersion).toBe("1.1.2");
    expect(current.props.upcomingDate).toBeUndefined();
    for (const version of ["1.1.1", "1.1", "1.0"]) {
      const old = await open("privacy", version);
      expect(old.props.previousVersion).toBe(version);
      expect(old.props.upcomingDate).toBeUndefined();
    }
    show(await open("privacy"));
    expect(
      screen.getByText(
        /버전 1\.1\.2 · 2026년 12월 12일 16:28:20\.479 \(한국시간\)부터 · 현재 시행 중/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/2026년 12월 1일부터 2026년 12월 12일 정정본 게시 시점 직전까지/),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /2026년 12월 12일 정정본 게시 시점부터 2026년 12월 12일 16:28:20\.479 \(한국시간\) 직전까지/,
      ),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "버전 1.1.1" }).getAttribute("href")).toBe(
      "/legal/previous/privacy/1.1.1",
    );
    expect(screen.getByRole("link", { name: "버전 1.1" }).getAttribute("href")).toBe(
      "/legal/previous/privacy/1.1",
    );
    expect(screen.getByRole("link", { name: /처리방침 정정 안내/ }).getAttribute("href")).toBe(
      "/legal/notices/privacy-correction",
    );
  });

  it("이미 시행한 환불정책과 단일 버전 문서는 최신 본문을 기본으로 연다", async () => {
    vi.setSystemTime(new Date("2026-11-29T00:00:00+09:00"));
    const refund = await open("refund-policy");
    expect(refund.props.previousVersion).toBeUndefined();
    expect(refund.props.upcomingDate).toBeUndefined();
    const single = await open("marketing");
    const exact = await open("marketing", "1.0");
    expect(single.props.previousVersion).toBeUndefined();
    expect(exact.props.previousVersion).toBeUndefined();
  });

  it("처리위탁 안내는 1.1 게시 전에는 1.0을, 게시부터는 1.1을 기본으로 열고 1.0을 보존한다", async () => {
    const publication = Date.parse(findLegalDocument("processing-outsourcing")?.publishedAt ?? "");
    vi.setSystemTime(publication - 1);
    expect((await open("processing-outsourcing")).props.previousVersion).toBe("1.0");
    await expect(open("processing-outsourcing", "1.1")).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;404",
    );
    vi.setSystemTime(publication);
    expect((await open("processing-outsourcing")).props.previousVersion).toBeUndefined();
    expect((await open("processing-outsourcing", "1.0")).props.previousVersion).toBe("1.0");
  });

  it.each([
    ["privacy", "9.9"],
    ["terms", ""],
    ["terms", " 1.0"],
    ["terms", ["1.0", "1.1"]],
    ["marketing", "1.1"],
    ["refund-policy", "../1.0"],
  ] as const)("%s의 잘못된 버전 %j는 다른 본문으로 대체하지 않는다", async (slug, version) => {
    vi.setSystemTime(new Date("2026-11-29T00:00:00+09:00"));
    await expect(open(slug, version)).rejects.toThrow();
  });
});

describe("동의 화면의 약관 모달", () => {
  afterEach(() => cleanup());

  it.each([
    ["TOS", "1.0", "/legal/previous/terms/1.0"],
    ["TOS", "1.1", "/legal/previous/terms/1.1"],
    ["PRIVACY", "1.0", "/legal/previous/privacy/1.0"],
    ["PRIVACY", "1.1", "/legal/previous/privacy/1.1"],
    ["PRIVACY", "1.1.1", "/legal/previous/privacy/1.1.1"],
    ["PRIVACY", "1.1.2", "/legal/previous/privacy/1.1.2"],
    ["PRIVACY", "1.2", "/legal/privacy?version=1.2"],
    ["PRIVACY", "1.2.1", "/legal/privacy?version=1.2.1"],
    ["MARKETING", "1.0", "/legal/marketing?version=1.0"],
  ])("%s %s 동의 본문의 전문 링크는 같은 버전을 연다", (code, version, href) => {
    const document = findLegalDocumentByTermsCodeAndVersion(code, version);
    if (!document) throw new Error(`${code} ${version} 본문이 없습니다.`);
    expect(document.version).toBe(version);
    show(<LegalDocumentModal document={document} isOpen onClose={() => undefined} />);
    expect(screen.getByRole("link", { name: "전문 페이지 열기" }).getAttribute("href")).toBe(href);
  });
});
