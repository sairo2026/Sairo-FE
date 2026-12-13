// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/billing/components/public-business-footer.server", () => ({
  PublicBusinessFooterServer: () => null,
}));

import Page from "./page";

describe("처리방침 정정 안내", () => {
  afterEach(() => cleanup());

  it("정정 사유와 변경 전후 비교, 이전 판 링크를 로그인 없이 보여준다", () => {
    render(<Page />);
    expect(screen.getAllByText(/처리방침 정정 안내/).length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/이미 이루어진 처리는 이 정정으로 소급해 달라지지 않습니다/).length,
    ).toBe(2);
    expect(screen.getByRole("columnheader", { name: "정정 전(버전 1.1)" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "정정 후(버전 1.1.1)" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "정정 전(버전 1.1.1)" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "정정 후(버전 1.1.2)" })).toBeTruthy();
    expect(screen.getAllByText(/Amazon SES/).length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "이전 판 1.1.1 보기" }).getAttribute("href")).toBe(
      "/legal/previous/privacy/1.1.1",
    );
    expect(screen.getByRole("link", { name: "이전 판 1.1 보기" }).getAttribute("href")).toBe(
      "/legal/previous/privacy/1.1",
    );
    expect(screen.getByRole("link", { name: "정정본 1.1.2 보기" }).getAttribute("href")).toBe(
      "/legal/privacy?version=1.1.2",
    );
    expect(document.body.textContent).not.toMatch(/문제없|모두 적법/);
  });
});
