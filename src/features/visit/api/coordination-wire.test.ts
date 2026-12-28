import { describe, expect, it } from "vitest";
import {
  coordinationListWire,
  coordinationDetailWire,
  linkedCustomerWire,
} from "./coordination-wire";
describe("방문 조율 고객 연결 응답", () => {
  it("명시적인 기능 허용만 고객 없이 생성할 수 있다", () => {
    const capability = coordinationListWire.pick({ deferredCustomerEnabled: true });
    expect(capability.parse({}).deferredCustomerEnabled).toBeUndefined();
    expect(capability.parse({ deferredCustomerEnabled: true }).deferredCustomerEnabled).toBe(true);
    expect(capability.safeParse({ deferredCustomerEnabled: "true" }).success).toBe(false);
  });
  it("고객 미지정과 기존 고객을 구분하고 누락된 상세 응답은 거부한다", () => {
    const field = coordinationDetailWire.pick({ customerId: true });
    expect(field.parse({ customerId: null }).customerId).toBeNull();
    expect(field.parse({ customerId: 31 }).customerId).toBe(31);
    expect(field.safeParse({}).success).toBe(false);
    expect(linkedCustomerWire.safeParse({ coordinationId: 11, customerId: 31 }).success).toBe(
      false,
    );
  });
});
