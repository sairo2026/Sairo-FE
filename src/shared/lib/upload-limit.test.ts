import { describe, expect, it } from "vitest";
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

  it("파일을 올리는 모든 화면이 같은 한도를 쓴다", () => {
    for (const limit of [
      IMPORT_MAX_FILE_BYTES,
      DOCUMENT_MAX_BYTES,
      EVIDENCE_MAX_BYTES,
      PHOTO_MAX_BYTES,
      ATTACHMENT_MAX_BYTES,
      OPS_ATTACHMENT_MAX_BYTES,
    ]) {
      expect(limit).toBe(UPLOAD_MAX_BYTES);
    }
  });
});
