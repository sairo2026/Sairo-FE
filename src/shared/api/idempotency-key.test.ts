import { describe, expect, it } from "vitest";
import { createIdempotencyKeyHolder } from "./idempotency-key";

describe("createIdempotencyKeyHolder", () => {
  it("같은 본문으로 다시 요청하면 같은 키를 돌려준다", () => {
    const holder = createIdempotencyKeyHolder();
    const first = holder.keyFor({ name: "매물", categoryId: 6 });
    expect(holder.keyFor({ name: "매물", categoryId: 6 })).toBe(first);
  });

  it("본문이 바뀌면 새 키를 쓴다", () => {
    const holder = createIdempotencyKeyHolder();
    const first = holder.keyFor({ name: "매물" });
    const second = holder.keyFor({ name: "매물 수정" });
    expect(second).not.toBe(first);
    expect(holder.keyFor({ name: "매물 수정" })).toBe(second);
  });

  it("성공해서 버리면 다음 요청은 새 키를 쓴다", () => {
    const holder = createIdempotencyKeyHolder();
    const first = holder.keyFor({ name: "매물" });
    holder.discard();
    expect(holder.keyFor({ name: "매물" })).not.toBe(first);
  });

  it("공백 없이 1자 이상 100자 이하의 키를 만든다", () => {
    const key = createIdempotencyKeyHolder().keyFor({});
    expect(key).toMatch(/^\S{1,100}$/);
  });

  it("https가 아니어서 randomUUID가 없어도 추측할 수 없는 서로 다른 키를 만든다", () => {
    const original = globalThis.crypto;
    const insecure = { getRandomValues: original.getRandomValues.bind(original) };
    Object.defineProperty(globalThis, "crypto", { value: insecure, configurable: true });
    try {
      const keys = [1, 2].map((name) => createIdempotencyKeyHolder().keyFor({ name }));
      for (const key of keys) expect(key).toMatch(/^req-[0-9a-f]{32}$/);
      expect(keys[0]).not.toBe(keys[1]);
    } finally {
      Object.defineProperty(globalThis, "crypto", { value: original, configurable: true });
    }
  });

  it("홀더마다 키가 다르다", () => {
    const a = createIdempotencyKeyHolder().keyFor({});
    const b = createIdempotencyKeyHolder().keyFor({});
    expect(a).not.toBe(b);
  });
});
