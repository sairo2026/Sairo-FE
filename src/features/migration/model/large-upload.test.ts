import { describe, expect, it } from "vitest";
import { LargeUploadLimitsSchema } from "../api/wire";
import { canSplit, largeUploadHint, sessionFileProblem } from "./import-session-copy";

const mib = 1024 * 1024;
const common = {
  partBytes: 3 * mib,
  maxBytes: 200 * mib,
  maxRows: 1_000_000,
  extensions: ["xlsx", "csv", "xls"],
};
function file(name: string, size: number) {
  const result = new File([], name);
  Object.defineProperty(result, "size", { value: size });
  return result;
}

describe("서버가 허용한 파일별 자동 분할 범위", () => {
  it.each([undefined, null, -1, "20971520", 0, 0.5])(
    "XLS 전용 크기가 없거나 잘못되면 XLS는 일반 올리기만 가능하다 %s",
    (xlsMaxBytes) => {
      const limits = LargeUploadLimitsSchema.parse({ ...common, xlsMaxBytes });
      expect(canSplit(file("자료.xls", 4_000_001), limits)).toBe(false);
      expect(sessionFileProblem(file("자료.xls", 4_000_000), limits)).toBeUndefined();
      expect(largeUploadHint(limits)).not.toMatch(/XLS /);
      expect(canSplit(file("자료.xlsx", 200 * mib), limits)).toBe(true);
    },
  );
  it("한도만 있고 허용 목록에 없으면 XLS 조각을 전송하지 않는다", () => {
    const limits = { ...common, xlsMaxBytes: 20 * mib, extensions: [".CSV"] };
    expect(canSplit(file("자료.xls", 4_000_001), limits)).toBe(false);
    expect(largeUploadHint(limits)).toContain("CSV 200MiB");
    expect(largeUploadHint(limits)).not.toMatch(/XLS/);
    expect(largeUploadHint({ ...limits, extensions: ["pdf"] })).toBeNull();
  });
  it("CSV와 XLSX의 전체 한도를 XLS에 적용하지 않는다", () => {
    const limits = { ...common, xlsMaxBytes: 20 * mib };
    expect(canSplit(file("자료.XLS", 20 * mib), limits)).toBe(true);
    expect(canSplit(file("자료.XLS", 20 * mib + 1), limits)).toBe(false);
    expect(sessionFileProblem(file("자료.XLS", 20 * mib + 1), limits)).toContain("20MiB");
    expect(canSplit(file("자료.csv", 200 * mib), limits)).toBe(true);
    expect(canSplit(file("자료.csv", 200 * mib + 1), limits)).toBe(false);
    expect(canSplit(file("자료.csv", 200 * mib), null)).toBe(false);
    expect(canSplit(file("자료.xls.tmp", 20 * mib), limits)).toBe(false);
  });
  it("조각 하나가 요청 상한을 넘으면 조각 올리기를 비활성화한다", () => {
    expect(LargeUploadLimitsSchema.safeParse({ ...common, partBytes: 4_000_001 }).success).toBe(
      false,
    );
  });
});
