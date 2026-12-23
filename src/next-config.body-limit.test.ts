import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MAX_IMPORT_UPLOAD_BYTES = 20 * 1024 * 1024;
const NEXT_DEFAULT_PROXY_BODY_BYTES = 10 * 1024 * 1024;

describe("프록시 요청 본문 한도", () => {
  it("자료 이전 업로드 최대 크기(20MB)와 멀티파트 여유를 담고 Next 기본 한도보다 크다", () => {
    const source = readFileSync(join(process.cwd(), "next.config.ts"), "utf8");
    const match = /proxyClientMaxBodySize:\s*"(\d+)mb"/.exec(source);
    expect(match).not.toBeNull();
    const bytes = Number(match?.[1]) * 1024 * 1024;
    expect(bytes).toBeGreaterThan(NEXT_DEFAULT_PROXY_BODY_BYTES);
    expect(bytes).toBeGreaterThanOrEqual(MAX_IMPORT_UPLOAD_BYTES + 1024 * 1024);
  });
});
