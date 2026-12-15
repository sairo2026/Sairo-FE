// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findLegalDocument } from "@/shared/legal/registry";

vi.mock("next/server", () => ({ connection: async () => undefined }));

vi.mock("@/features/billing/components/public-business-footer.server", () => ({
  PublicBusinessFooterServer: () => null,
}));

import Page from "./page";

const POSTPONED =
  "이용약관 1.2의 시행을 연기합니다. 시행 일정은 필요한 확인을 마친 뒤 다시 안내하며, 그때까지 현행 이용약관 1.1이 계속 적용됩니다.";

describe("이용약관 1.2 개정 안내", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("예정 시각 전후 모두 연기 안내만 보여주고 시행일을 단정하지 않는다", async () => {
    const terms = findLegalDocument("terms");
    const scheduled = Date.parse(terms?.effectiveAt ?? "");
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const asOf of [scheduled - 60_000, scheduled, scheduled + 60 * 60_000]) {
      vi.setSystemTime(asOf);
      render(await Page());
      expect(screen.getByText(POSTPONED)).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/12월 15일|19:00|시행 확인 대기|시행 예정/);
      expect(screen.getByRole("link", { name: "이전 판 1.1 보기" })).toBeTruthy();
      cleanup();
    }
  });
});
