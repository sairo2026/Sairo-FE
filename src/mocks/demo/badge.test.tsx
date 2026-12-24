// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ value: "/" as string | null }));

vi.mock("next/navigation", () => ({ usePathname: () => pathname.value }));

import { DemoBadge } from "./badge";

afterEach(() => cleanup());

describe("시연 표시줄과 입장 안내", () => {
  it.each(["/", "/login", "/login/email", "/signup", "/signup/email"])(
    "로그인 전 화면 %s에서는 역할로 바로 입장하는 안내를 보여 준다",
    (path) => {
      pathname.value = path;
      render(<DemoBadge />);
      const panel = screen.getByRole("region", { name: "시연 입장" });
      expect(panel.textContent).toContain("카카오 본인 인증은 시연에서 동작하지 않습니다");
      const entry = screen.getByRole("group", { name: "시연 역할로 입장" });
      expect(entry.querySelectorAll("button")).toHaveLength(2);
      expect(screen.getByRole("button", { name: "대표 입장" })).not.toBeNull();
      expect(screen.getByRole("button", { name: "직원 입장" })).not.toBeNull();
      const journey = screen.getByRole("group", { name: "시연 가입 단계로 입장" });
      expect(
        [...journey.querySelectorAll("button")].map((b) => b.getAttribute("data-demo-entry")),
      ).toEqual(["NEW", "OWNER_REVIEW", "OWNER_UNPAID"]);
    },
  );

  it.each(["/home", "/customers", "/pricing", null])(
    "업무 화면 또는 요금 화면 %s에서는 작은 표시줄만 보인다",
    (path) => {
      pathname.value = path;
      render(<DemoBadge />);
      expect(screen.queryByRole("region", { name: "시연 입장" })).toBeNull();
      expect(screen.getByRole("group", { name: "시연 역할 전환" })).not.toBeNull();
    },
  );
});
