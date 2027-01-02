import { afterEach, describe, expect, it, vi } from "vitest";
import { ATTACHMENT_MAX_BYTES as OPS_ATTACHMENT_MAX_BYTES } from "@/features/ops/inquiries/inquiry-model";
import { DOCUMENT_MAX_BYTES } from "@/features/contract/model/document";
import { IMPORT_MAX_FILE_BYTES } from "@/features/migration/model/labels";
import { EVIDENCE_MAX_BYTES } from "@/features/office/model/validation";
import { PHOTO_MAX_BYTES } from "@/features/property/components/photo-section";
import { ATTACHMENT_MAX_BYTES } from "@/features/support/model/labels";
import { UPLOAD_MAX_BYTES, UPLOAD_MAX_LABEL } from "./upload-limit";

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

  it("나눠 보내는 서류, 증빙, 문의 첨부는 서버와 같은 한도를 쓴다", () => {
    expect(DOCUMENT_MAX_BYTES).toBe(20_971_520);
    expect(EVIDENCE_MAX_BYTES).toBe(10_485_760);
    expect(ATTACHMENT_MAX_BYTES).toBe(20_971_520);
    expect(OPS_ATTACHMENT_MAX_BYTES).toBe(20_971_520);
  });
});

describe("나눠 올리기 스위치", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([
    ["true", "", true, "4MB", UPLOAD_MAX_BYTES],
    ["", "true", false, "20MB", 20_971_520],
    ["true", "true", true, "20MB", 20_971_520],
    ["false", "false", false, "4MB", UPLOAD_MAX_BYTES],
    [undefined, undefined, false, "4MB", UPLOAD_MAX_BYTES],
  ])(
    "서류 설정이 %s, 문의 설정이 %s이면 서류는 %s, 문의 첨부 한도는 %s이다",
    async (documents, inquiries, enabled, label, bytes) => {
      vi.resetModules();
      vi.stubEnv("NEXT_PUBLIC_DOCUMENT_PARTS_ENABLED", documents);
      vi.stubEnv("NEXT_PUBLIC_INQUIRY_PARTS_ENABLED", inquiries);
      const limit = await import("./upload-limit");
      expect(limit.DOCUMENT_PARTS_ENABLED).toBe(enabled);
      expect(limit.INQUIRY_FILE_MAX_LABEL).toBe(label);
      expect(limit.INQUIRY_FILE_MAX_BYTES).toBe(bytes);
    },
  );
});
