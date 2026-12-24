// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { IMPORT_MONTHLY_LIMIT } from "@/features/migration/model/labels";
import { DEMO_IMPORT_MONTHLY_LIMIT } from "./import-engine/limit";
import DemoTestDataPanel from "./test-data-panel";

afterEach(() => cleanup());

describe("시연 시험 자료 패널", () => {
  it("월 한도 30회가 시연 전용이고 실제 서비스는 월 5회임을 패널에 밝힌다", () => {
    render(<DemoTestDataPanel />);
    const notice = screen.getByRole("note");
    expect(notice.textContent).toContain("시연 전용");
    expect(notice.textContent).toContain(`${DEMO_IMPORT_MONTHLY_LIMIT}회`);
    expect(notice.textContent).toContain(`실제 서비스는 월 ${IMPORT_MONTHLY_LIMIT}회`);
  });

  it("계약 시험 파일은 올리는 단계에서 거절된다고 안내한다", () => {
    render(<DemoTestDataPanel />);
    const panel = screen.getByRole("region", { name: "시연 시험 자료" });
    expect(panel.textContent).toContain("올리는 단계에서 거절됩니다");
    expect(panel.textContent).toContain("이전 이력이 만들어지지 않습니다");
  });
});
