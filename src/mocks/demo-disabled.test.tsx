// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { DemoBadge, applyDemoSeed } from "./demo-disabled";

it("시연 빌드가 아닐 때 쓰는 껍데기는 아무것도 하지 않고 아무것도 그리지 않는다", () => {
  expect(applyDemoSeed()).toBeUndefined();
  const { container } = render(<DemoBadge />);
  expect(container.innerHTML).toBe("");
});
