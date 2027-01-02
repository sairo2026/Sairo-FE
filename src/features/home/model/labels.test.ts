import { describe, expect, it } from "vitest";
import { TaskSourceTypeSchema } from "@/lib/api/contracts/work.schema";
import {
  TASK_SOURCE_LABEL,
  notificationLink,
  notificationTypeLabel,
  taskContractHref,
} from "./labels";

describe("업무와 알림 이름표", () => {
  it("업무가 생긴 곳마다 이름표가 있다", () => {
    expect(TaskSourceTypeSchema.options.filter((type) => !TASK_SOURCE_LABEL[type])).toEqual([]);
  });

  it("중도금과 입주 업무도 계약으로 이동한다", () => {
    expect(taskContractHref("CONTRACT_INTERIM", 9101)).toBe("/contracts/9101");
    expect(taskContractHref("CONTRACT_MOVE_IN", 9101)).toBe("/contracts/9101");
    expect(taskContractHref("VISIT", 801)).toBeNull();
  });

  it("받은 공동중개 제안은 허용받은 매물로, 보낸 제안의 결과는 매물로 이동한다", () => {
    expect(notificationTypeLabel("COBROKERAGE")).toBe("공동중개");
    expect(notificationLink("COBROKERAGE", "NONE", null)).toBe("/granted-properties");
    expect(notificationLink("COBROKERAGE", "PROPERTY", 501)).toBe("/properties/501");
  });

  it("계약 일정 알림은 계약으로 이동한다", () => {
    expect(notificationTypeLabel("CONTRACT_SCHEDULE_DUE")).toBe("계약 일정");
    expect(notificationLink("CONTRACT_SCHEDULE_DUE", "CONTRACT", 9101)).toBe("/contracts/9101");
  });
});
