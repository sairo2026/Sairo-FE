import { readFile } from "node:fs/promises";
import fontkit from "@pdf-lib/fontkit";
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { describe, expect, it } from "vitest";
import type { PromotionPeriod } from "../api/wire";
import { createPromotionStatementPdf } from "./promotion-statement-pdf";

const period: PromotionPeriod = {
  id: 17,
  periodStart: "2027-01-31T14:30:00+09:00",
  periodEnd: "2027-02-28T14:30:00+09:00",
  listAmount: 49900,
  discountAmount: 49900,
  chargedAmount: 0,
  priceVersion: "2027-01",
  createdAt: "2027-01-31T14:30:01+09:00",
  campaignName: "출시 프로모션",
  campaignCode: "LAUNCH",
  officeName: "테스트 공인중개사사무소",
  plan: "SOLO",
  freeEndsAt: "2027-02-28T14:30:00+09:00",
};

describe("무료 프로모션 PDF", () => {
  it("한글 글꼴을 포함한 한 페이지 이용내역서를 생성한다", async () => {
    const font = await readFile("public/fonts/Pretendard-Regular.ttf");
    expect(fontkit.create(font).hasGlyphForCodePoint("한".codePointAt(0) ?? 0)).toBe(true);
    const bytes = await createPromotionStatementPdf(period, font);
    expect(new TextDecoder("ascii").decode(bytes.slice(0, 5))).toBe("%PDF-");
    const document = await PDFDocument.load(bytes);
    expect(document.getPageCount()).toBe(1);
    expect(document.getTitle()).toBe("무료 프로모션 이용내역서");
    const raw = new TextDecoder("latin1").decode(bytes);
    expect(raw).toContain("/ToUnicode");
    expect(raw).toContain("/FontFile2");
    expect(bytes.length).toBeGreaterThan(10000);
  });

  it("실제 청구액 또는 할인액이 맞지 않는 거래는 0원 문서로 생성하지 않는다", async () => {
    const font = await readFile("public/fonts/Pretendard-Regular.ttf");
    await expect(
      createPromotionStatementPdf({ ...period, chargedAmount: 100 }, font),
    ).rejects.toThrow("금액이 일치하지 않습니다");
    await expect(
      createPromotionStatementPdf({ ...period, discountAmount: 100 }, font),
    ).rejects.toThrow("금액이 일치하지 않습니다");
  });

  it("PDF가 참조하는 한글과 금액 글리프에 원본의 획이 모두 남는다", async () => {
    const font = await readFile("public/fonts/Pretendard-Regular.ttf");
    const original = fontkit.create(font);
    const doc = await PDFDocument.load(await createPromotionStatementPdf(period, font));
    const resources = doc.getPage(0).node.Resources();
    if (!resources) throw new Error("페이지 리소스가 없습니다.");
    const fonts = resources.lookup(PDFName.of("Font"), PDFDict);
    const [fontName] = fonts.keys();
    if (!fontName) throw new Error("페이지 글꼴이 없습니다.");
    const type0 = fonts.lookup(fontName, PDFDict);
    const descendants = type0.lookup(PDFName.of("DescendantFonts"), PDFArray);
    const descriptor = descendants.lookup(0, PDFDict).lookup(PDFName.of("FontDescriptor"), PDFDict);
    const embeddedStream = descriptor.lookup(PDFName.of("FontFile2"));
    if (!(embeddedStream instanceof PDFRawStream)) throw new Error("내장 글꼴 스트림이 없습니다.");
    const embedded = fontkit.create(decodePDFRawStream(embeddedStream).decode());
    const unicodeStream = type0.lookup(PDFName.of("ToUnicode"));
    if (!(unicodeStream instanceof PDFRawStream)) throw new Error("문자 매핑 스트림이 없습니다.");
    const cmap = new TextDecoder().decode(decodePDFRawStream(unicodeStream).decode());
    const contents = doc.getPage(0).node.Contents();
    if (!contents) throw new Error("페이지 본문이 없습니다.");
    const streams = doc.context.lookup(contents, PDFArray);
    const usedGlyphs = new Set<number>();
    for (let index = 0; index < streams.size(); index++) {
      const stream = streams.lookup(index, PDFRawStream);
      const operators = new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode());
      for (const match of operators.matchAll(/<([0-9a-f]+)> Tj/gi)) {
        const encoded = match[1];
        if (!encoded) throw new Error("PDF 본문의 문자 코드가 없습니다.");
        for (const glyph of encoded.matchAll(/.{4}/g)) {
          usedGlyphs.add(parseInt(glyph[0], 16));
        }
      }
    }
    for (const char of "무료프로모션이용내역서49,900원\u2010") {
      const cp = char.charCodeAt(0);
      const entries = [
        ...cmap.matchAll(
          new RegExp(`^<([0-9a-f]+)>[ \\t]+<${cp.toString(16).padStart(4, "0")}>$`, "gim"),
        ),
      ];
      const cid = entries
        .map((entry) => parseInt(entry[0].slice(1, entry[0].indexOf(">")), 16))
        .find((id) => usedGlyphs.has(id));
      if (cid === undefined) throw new Error(`본문의 문자 매핑이 없습니다: ${char}`);
      const actual = embedded.getGlyph(cid).path.toSVG();
      const expected = original.getGlyph(cid).path.toSVG();
      expect(expected.length, char).toBeGreaterThan(0);
      expect(actual, char).toBe(expected);
    }
  });

  it("긴 한글 이름과 글꼴에 없는 문자를 포함해도 PDF를 생성한다", async () => {
    const font = await readFile("public/fonts/Pretendard-Regular.ttf");
    const bytes = await createPromotionStatementPdf(
      { ...period, officeName: "가".repeat(150) + "😀", campaignName: "나".repeat(100) },
      font,
    );
    const document = await PDFDocument.load(bytes);
    expect(document.getPageCount()).toBe(1);
  });
});
