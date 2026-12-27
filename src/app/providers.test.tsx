// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetSignupDraftMemory } from "@/features/auth/model/signup-draft";
import { Providers } from "./providers";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/home",
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => {
  window.localStorage.clear();
  resetSignupDraftMemory();
});

afterEach(() => cleanup());

it("가입·연락처 변경 화면이 아닌 일반 화면만 열어도 예전에 남은 가입 입력과 새 이메일을 지운다", async () => {
  window.localStorage.setItem(
    "sairo.signup.draft",
    JSON.stringify({
      name: "김중개",
      email: "a@b.co",
      phone: "010-1234-5678",
      savedAt: new Date().getTime(),
    }),
  );
  window.localStorage.setItem("sairo.contact.pendingEmail", "next@example.com");
  window.localStorage.setItem("sairo.other", "keep");

  render(
    <Providers>
      <p>홈</p>
    </Providers>,
  );

  expect(await screen.findByText("홈")).toBeDefined();
  expect(window.localStorage.getItem("sairo.signup.draft")).toBeNull();
  expect(window.localStorage.getItem("sairo.contact.pendingEmail")).toBeNull();
  expect(window.localStorage.getItem("sairo.other")).toBe("keep");
});
