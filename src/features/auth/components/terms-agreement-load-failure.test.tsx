// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TermsAgreementSection } from "./terms-agreement-section";
import type * as Registry from "@/shared/legal/registry";
import type { TermsCatalogItem } from "./terms-agreement-section";

type RegistryModule = typeof Registry;

const state = vi.hoisted(() => ({ failNext: 0 }));

// 본문 묶음(registry)을 불러오는 단계가 실패하는 상황을 만든다. 처음 몇 번만 실패하고 이후에는 실제 조회로 돌아간다.
vi.mock("@/shared/legal/registry", async (importActual) => {
  const actual = await importActual<RegistryModule>();
  return {
    ...actual,
    findCatalogLegalDocument: (...args: Parameters<typeof actual.findCatalogLegalDocument>) => {
      if (state.failNext > 0) {
        state.failNext -= 1;
        throw new Error("chunk load failed");
      }
      return actual.findCatalogLegalDocument(...args);
    },
  };
});

const ITEMS: TermsCatalogItem[] = [
  {
    termsCode: "TOS",
    version: "1.0",
    required: true,
    title: "사이로 이용약관",
    documentUrl: "/legal/terms",
    category: "TERMS",
    reconsentRequired: false,
    changeSummary: null,
  },
];

afterEach(() => {
  cleanup();
  state.failNext = 0;
});

describe("약관 전문 불러오기 실패", () => {
  it("실패하면 안내와 다시 불러오기·원문 링크를 보이고, 다시 누르면 전문이 열린다", async () => {
    state.failNext = 1;
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <TermsAgreementSection items={ITEMS} selection={{}} onChange={() => {}} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: /이용약관 전문 보기/ }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("약관 전문을 불러오지 못했습니다");
    expect(alert.querySelector('a[href="/legal/terms"]')).not.toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "다시 불러오기" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("시행 버전 1.0");
    expect(screen.queryByText(/약관 전문을 불러오지 못했습니다/)).toBeNull();
  });
});
