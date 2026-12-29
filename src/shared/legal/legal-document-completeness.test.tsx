// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { mockErrors } from "@/mocks/error-responses";
import { server, startMockServer } from "@/mocks/server";
import { createQueryClient } from "@/shared/api/query-client";
import { PRIVACY_BODY_1_2 } from "./documents/privacy-1-2";
import { PROCESSING_OUTSOURCING_BODY } from "./documents/processing-outsourcing";
import { LegalDocumentView } from "./legal-document-view";
import { LegalMarkdown } from "./legal-markdown";
import { parseMarkdown } from "./markdown";
import { UNRESOLVED_VALUE_TEXT, resolveLegalPlaceholders } from "./placeholders";
import { findLegalDocument } from "./registry";
import { PROVIDER_LIST_URL, buildLegalValues } from "./use-legal-values";
import type { LegalCompanyInfo } from "./use-legal-values";

const COMPANY: LegalCompanyInfo = {
  versionNo: 1,
  publishedAt: null,
  businessName: "시험 운영사",
  representativeName: null,
  businessNumber: null,
  address: null,
  contactPhone: "02-000-0000",
  ecommerceNotice: null,
  supportEmail: "support@example.com",
  privacyContact: "privacy@example.com",
  privacyRequestPath: null,
  links: [],
};

let stopServer: () => void;
beforeAll(() => {
  stopServer = startMockServer();
});
afterEach(() => {
  cleanup();
  server.resetHandlers();
});
afterAll(() => stopServer());

function lineOf(source: string, start: string) {
  return source.split("\n").find((line) => line.startsWith(start)) ?? "";
}

describe("고지 문장을 중간에서 자르지 않는다", () => {
  const start = "우리 사무소는 고객 관리";

  it("위탁 공개 문안에 Cloudflare와 국외 처리 가능성, 목록 주소가 모두 남는다", () => {
    const values = buildLegalValues("1.1", COMPANY, "2026년 12월 22일");
    const line = lineOf(resolveLegalPlaceholders(PROCESSING_OUTSOURCING_BODY, values), start);
    expect(line).toBe(
      lineOf(PROCESSING_OUTSOURCING_BODY, start)
        .replaceAll("{운영사 상호}", "시험 운영사")
        .replaceAll("{위탁업무 목록 링크}", PROVIDER_LIST_URL),
    );
    expect(line).toContain("Cloudflare(도메인 연결·전송 보호)");
    expect(line).toContain("대한민국 밖에서 처리될 수 있습니다");
  });

  it("회사 정보를 받지 못하면 모르는 값의 자리만 표시하고 문장은 그대로 둔다", () => {
    const values = buildLegalValues("1.1", undefined, "2026년 12월 22일");
    const line = lineOf(resolveLegalPlaceholders(PROCESSING_OUTSOURCING_BODY, values), start);
    expect(line).toContain(`개인정보 처리 업무를 ${UNRESOLVED_VALUE_TEXT}에 위탁합니다.`);
    expect(line).toContain("우리 사무소가 따로 위탁한 다른 업체와 업무가 있으면");
    const privacy = resolveLegalPlaceholders(
      PRIVACY_BODY_1_2,
      buildLegalValues("1.2", undefined, "2026년 12월 22일"),
    );
    expect(privacy).toContain(`${UNRESOLVED_VALUE_TEXT}로 요청할 수 있습니다.`);
    expect(privacy).toContain("거부 의사를 접수해도 이미 이루어진 처리는 소급해 달라지지 않으며");
  });
});

describe("회사 정보가 빠진 약관 화면", () => {
  function show(slug: string) {
    const document = findLegalDocument(slug);
    if (!document) throw new Error("문서가 없습니다");
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <LegalDocumentView document={document} />
      </QueryClientProvider>,
    );
    return client;
  }

  it("불러오지 못했다고 알리고, 다시 불러오면 안내가 사라진다", async () => {
    const user = userEvent.setup();
    server.use(http.get("/api/public/company-info", () => mockErrors.server()));
    show("privacy");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "회사 정보를 불러오지 못해 상호나 연락처가 일부 표시되지 않습니다.",
    );
    server.use(http.get("/api/public/company-info", () => HttpResponse.json(COMPANY)));
    await user.click(screen.getByRole("button", { name: "회사 정보 다시 불러오기" }));
    expect((await screen.findAllByText(/privacy@example\.com/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("회사 정보를 받았어도 본문에 필요한 값이 비어 있으면 알린다", async () => {
    server.use(
      http.get("/api/public/company-info", () =>
        HttpResponse.json({ ...COMPANY, privacyContact: null }),
      ),
    );
    show("privacy");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "회사 정보에 비어 있는 값이 있어 상호나 연락처가 일부 표시되지 않습니다.",
    );
  });

  it("회사 정보가 필요 없는 문서에는 조회가 실패한 뒤에도 안내를 붙이지 않는다", async () => {
    server.use(http.get("/api/public/company-info", () => mockErrors.server()));
    const client = show("subscription-terms");
    await waitFor(() =>
      expect(client.getQueryState(["billing", "company-info"])?.status).toBe("error"),
    );
    expect(screen.queryByText(/회사 정보를 불러오/)).toBeNull();
  });
});

it("번호 목록은 번호를 소리로도 읽는 번호 목록으로 그린다", () => {
  const { container } = render(
    <LegalMarkdown blocks={parseMarkdown("1. 첫째\n2. 둘째\n   - 하위\n\n본문\n\n- 글머리")} />,
  );
  const ordered = container.querySelector("ol");
  expect(ordered?.querySelectorAll(":scope > li")).toHaveLength(2);
  expect(screen.getByText("2.").getAttribute("aria-hidden")).toBeNull();
  expect(screen.getByText("·").getAttribute("aria-hidden")).toBe("true");
});
