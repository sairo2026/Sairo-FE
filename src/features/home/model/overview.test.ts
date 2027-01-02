import { describe, expect, it } from "vitest";
import type { OverviewItem } from "../api/wire";
import { overviewBadge } from "./overview";

const waiting = (customerLinkState?: string | null, reason = "CUSTOMER_TIME"): OverviewItem => ({
  kind: "COORDINATION",
  id: 101,
  reason,
  customerLinkState,
});

describe("고객 시간을 기다리는 방문의 표시", () => {
  it.each([
    ["NOT_ISSUED", "고객에게 링크 보내기"],
    ["OPEN", "고객 답을 기다리는 중"],
    ["EXPIRED", "링크 기한 지남, 다시 보내기"],
  ])("링크 상태가 %s이면 할 일을 나누어 보인다", (state, label) => {
    expect(overviewBadge(waiting(state)).label).toBe(label);
  });

  it.each([undefined, null, "SOMETHING_NEW"])("나눌 수 없으면(%s) 지금 문구를 쓴다", (state) => {
    expect(overviewBadge(waiting(state)).label).toBe("고객 시간 입력 대기");
  });

  it("다른 까닭의 항목에는 링크 상태를 쓰지 않는다", () => {
    expect(overviewBadge(waiting("OPEN", "VISIT_CONFIRM")).label).toBe("최종 확인 필요");
  });
});
