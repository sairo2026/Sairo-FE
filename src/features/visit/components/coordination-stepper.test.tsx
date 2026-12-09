// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CoordinationStepper, coordinationStepIndex } from "./coordination-stepper";

afterEach(cleanup);

describe("조율 진행 단계", () => {
  it("상태를 시안의 5단계 위치로 바꾼다", () => {
    expect(coordinationStepIndex("TIME_COLLECTING")).toBe(2);
    expect(coordinationStepIndex("COORDINATABLE")).toBe(3);
    expect(coordinationStepIndex("RESCHEDULE_REQUIRED")).toBe(3);
    expect(coordinationStepIndex("FINAL_CONFIRMATION_REQUIRED")).toBe(4);
    expect(coordinationStepIndex("APPLYING")).toBe(4);
    expect(coordinationStepIndex("CONFIRMED")).toBe(5);
    expect(coordinationStepIndex("VISIT_COMPLETED")).toBe(5);
    expect(coordinationStepIndex("VISIT_INCOMPLETE")).toBe(5);
    expect(coordinationStepIndex("CANCELLED")).toBeNull();
    expect(coordinationStepIndex("UNKNOWN")).toBeNull();
  });

  it("끝난 조율은 모든 단계를 완료로 읽히고 현재 단계가 없다", () => {
    render(<CoordinationStepper current={5} />);
    const items = screen.getAllByRole("listitem");
    expect(items.every((item) => item.getAttribute("aria-current") === null)).toBe(true);
    expect(items.every((item) => item.textContent?.includes("완료"))).toBe(true);
  });

  it("현재 단계만 aria-current로 알리고 지난 단계는 완료로 읽힌다", () => {
    render(<CoordinationStepper current={3} />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items[3]?.getAttribute("aria-current")).toBe("step");
    expect(items[0]?.getAttribute("aria-current")).toBeNull();
    expect(items[0]?.textContent).toContain("고객·매물 선택 완료");
    expect(items[4]?.textContent).not.toContain("완료");
  });
});
