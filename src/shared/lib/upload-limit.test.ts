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
