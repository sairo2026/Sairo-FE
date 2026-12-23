import { describe, expect, it } from "vitest";
import { propertyKeys } from "@/features/property/hooks/property-queries";
import { customerKeys } from "./customer-queries";

describe("목록 쿼리 키", () => {
  it("cursor와 edge가 다르면 다른 키라서 옛 위치의 결과를 재사용하지 않는다", () => {
    const base = { page: 0, size: 25 };
    const keys = [
      customerKeys.list(base),
      customerKeys.list({ ...base, cursor: "a" }),
      customerKeys.list({ ...base, cursor: "b" }),
      customerKeys.list({ ...base, edge: "LAST" }),
    ].map((key) => JSON.stringify(key));
    expect(new Set(keys).size).toBe(keys.length);
    const propertyKeyList = [
      propertyKeys.slice(base),
      propertyKeys.slice({ ...base, cursor: "a" }),
      propertyKeys.slice({ ...base, edge: "LAST" }),
    ].map((key) => JSON.stringify(key));
    expect(new Set(propertyKeyList).size).toBe(propertyKeyList.length);
  });
});
