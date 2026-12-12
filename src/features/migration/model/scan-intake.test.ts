import { describe, expect, it } from "vitest";
import {
  findMissingPageNumbers,
  isSupportedScanFile,
  matchOcrPages,
  parseOcrJsonl,
  reviewedPropertyBatchCsv,
  reviewedPropertyRow,
  validateScanFiles,
} from "./scan-intake";

describe("종이 장부 로컬 준비", () => {
  it("선택한 파일명 번호의 실제 공백만 표시한다", () => {
    expect(findMissingPageNumbers(["ledger-001.png", "ledger-002.png", "ledger-004.png"])).toEqual([
      3,
    ]);
    expect(findMissingPageNumbers(["front.png", "back.png"])).toEqual([]);
    expect(findMissingPageNumbers(["ledger-2026-001.png", "ledger-2026-003.png"])).toEqual([2]);
  });

  it("합성 OCR JSONL에서 상태와 원문만 읽고 없는 필드를 만들지 않는다", () => {
    const line = JSON.stringify({
      name: "001.png",
      document_digest: "abc",
      number: 1,
      state: "REVIEW_REQUIRED",
      flags: ["POSSIBLE_BLUR"],
      content: { engine: "windows-ko", confidence: null, lines: [{ text: "합성 매물" }] },
    });
    expect(parseOcrJsonl(line)).toEqual([
      {
        name: "001.png",
        document_digest: "abc",
        number: 1,
        state: "REVIEW_REQUIRED",
        flags: ["POSSIBLE_BLUR"],
        text: "합성 매물",
        engine: "windows-ko",
      },
    ]);
    expect(() => parseOcrJsonl('{"name":"missing"}')).toThrow(/필수 정보/);
  });

  it("미지원 형식과 한 묶음 상한을 먼저 차단한다", () => {
    expect(validateScanFiles([new File(["x"], "ledger.xls")])).toMatch(/PDF/);
    expect(isSupportedScanFile(new File(["x"], "001.png"))).toBe(true);
    expect(isSupportedScanFile(new File(["x"], "Thumbs.db"))).toBe(false);
    expect(
      validateScanFiles(Array.from({ length: 101 }, (_, i) => new File(["x"], `${i}.png`))),
    ).toMatch(/100개/);
  });

  it("다른 원본, 읽을 수 없는 원본, 범위를 벗어난 쪽, 중복 쪽의 결과를 검수 목록에서 제외한다", () => {
    const page = {
      name: "ledger.pdf",
      document_digest: "a".repeat(64),
      number: 1,
      state: "REVIEW_REQUIRED",
      flags: [],
      text: "시험 결과",
      engine: null,
    };
    const second = { ...page, number: 2, text: "확인할 2쪽" };
    const sources = [
      { name: page.name, digest: page.document_digest, pages: 2 },
      { name: "unreadable.pdf", digest: page.document_digest, pages: null },
    ];
    expect(
      matchOcrPages(
        [
          page,
          second,
          { ...page, number: 3 },
          { ...page, text: "충돌하는 1쪽" },
          { ...page, name: "unreadable.pdf" },
          { ...page, document_digest: "b".repeat(64) },
        ],
        sources,
      ),
    ).toEqual([second]);
  });

  it("사람이 확정한 필드만 CSV로 직렬화하고 수식 시작값을 거절한다", () => {
    const row = {
      name: '합성 "매물"',
      address: "서울시 가상구 1",
      addressDetail: "101호",
    };
    const csv = reviewedPropertyBatchCsv([row, { ...row, addressDetail: "102호" }]);
    expect(csv).toBe(
      '\uFEFF매물명,주소,상세주소\r\n"합성 ""매물""","서울시 가상구 1","101호"\r\n"합성 ""매물""","서울시 가상구 1","102호"\r\n',
    );
    expect(csv).not.toContain("OCR 원문");
    expect(() => reviewedPropertyBatchCsv([row, { ...row, addressDetail: " 101호 " }])).toThrow(
      /한 행/,
    );
    expect(() => reviewedPropertyRow({ name: "=1+1", address: "서울", addressDetail: "" })).toThrow(
      /수식/,
    );
    for (const unsafe of ["+1", "-1", "@sum", "값\t둘", "값\n다음 줄"]) {
      expect(() =>
        reviewedPropertyRow({ name: "매물", address: "서울", addressDetail: unsafe }),
      ).toThrow(/수식/);
    }
    expect(() => reviewedPropertyRow({ name: " ", address: "서울", addressDetail: "" })).toThrow(
      /매물명/,
    );
    expect(() =>
      reviewedPropertyRow({ name: "가".repeat(101), address: "서울", addressDetail: "" }),
    ).toThrow(/100자/);
  });
});
