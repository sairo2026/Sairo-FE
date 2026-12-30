import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Sha256 } from "./sha256";

function bytes(size: number) {
  return Uint8Array.from({ length: size }, (_, index) => (index * 31 + (index >> 8)) % 256);
}

describe("나누어 계산하는 SHA-256", () => {
  it.each([0, 1, 55, 56, 63, 64, 65, 119, 120, 128, 1000, 70_001])(
    "%i바이트를 한 번에 넣은 값이 표준 계산과 같다",
    (size) => {
      const data = bytes(size);
      expect(new Sha256().update(data).hex()).toBe(createHash("sha256").update(data).digest("hex"));
    },
  );

  it.each([1, 7, 64, 100, 4096])("%i바이트씩 나누어 넣어도 결과가 같다", (step) => {
    const data = bytes(10_007);
    const hash = new Sha256();
    for (let offset = 0; offset < data.length; offset += step) {
      hash.update(data.subarray(offset, offset + step));
    }
    expect(hash.hex()).toBe(createHash("sha256").update(data).digest("hex"));
  });
});
