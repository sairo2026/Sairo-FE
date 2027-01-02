import { describe, expect, it } from "vitest";
import { IMPORT_MAX_FILE_BYTES } from "@/features/migration/model/labels";
import { PHOTO_MAX_BYTES } from "@/features/property/components/photo-section";
import {
  SINGLE_REQUEST_LIMIT,
  UPLOAD_MAX_BYTES,
  UPLOAD_MAX_LABEL,
  UploadLimitWireSchema,
  uploadLimitOf,
} from "./upload-limit";

// 운영 프록시(Vercel 함수)는 요청 본문 4,500,000바이트부터 413을 돌려준다(실측). 화면 한도는 그 아래여야 한다.
const PLATFORM_BODY_LIMIT_BYTES = 4_500_000;

describe("업로드 파일 크기 한도", () => {
  it("플랫폼 요청 본문 한도보다 작고 4MB로 표시한다", () => {
    expect(UPLOAD_MAX_BYTES).toBeLessThan(PLATFORM_BODY_LIMIT_BYTES);
    expect(UPLOAD_MAX_LABEL).toBe("4MB");
  });

  it("나눠 보내지 않는 화면은 요청 하나의 한도를 쓴다", () => {
    expect(IMPORT_MAX_FILE_BYTES).toBe(UPLOAD_MAX_BYTES);
    expect(PHOTO_MAX_BYTES).toBe(UPLOAD_MAX_BYTES);
  });
});

describe("서버가 알려 주는 첨부 한도", () => {
  const read = (value: unknown) => uploadLimitOf(UploadLimitWireSchema.parse(value));

  it.each([
    [20_971_520, "20MB"],
    [10_485_760, "10MB"],
    [7_000_000, "6.6MB"],
  ])("열려 있으면 서버의 한도(%i)를 그대로 쓴다", (maxBytes, label) => {
    expect(read({ enabled: true, maxBytes, extensions: ["pdf"] })).toEqual({
      parts: true,
      maxBytes,
      label,
    });
  });

  it.each([
    ["칸이 없는 이전 서버", undefined],
    ["빈 값", null],
    ["닫힌 서버", { enabled: false, maxBytes: 4_000_000, extensions: ["pdf"] }],
    ["닫혔는데 큰 한도", { enabled: false, maxBytes: 20_971_520 }],
    ["나눌 까닭이 없는 한도", { enabled: true, maxBytes: 4_000_000 }],
    ["읽을 수 없는 값", { enabled: "yes" }],
  ])("%s이면 요청 하나의 한도를 쓴다", (_name, value) => {
    expect(read(value)).toEqual(SINGLE_REQUEST_LIMIT);
  });
});
