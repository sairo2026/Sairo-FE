import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { JSDOM } from "jsdom";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { UnreadableFileError, parseCsv, parseUpload } from "./parse";

const DATA = resolve(process.cwd(), "public/demo-test-data");
const read = (name: string) => new Uint8Array(readFileSync(resolve(DATA, name)));

beforeAll(() => {
  vi.stubGlobal("DOMParser", new JSDOM("").window.DOMParser);
});

describe("시연 엔진의 파일 읽기", () => {
  it("CSV는 따옴표 안의 쉼표·줄바꿈과 CRLF를 읽는다", () => {
    expect(parseCsv('가,나\r\n"a,b","c\nd"\r\n')).toEqual([
      ["가", "나"],
      ["a,b", "c\nd"],
    ]);
  });

  it("UTF-8 BOM이 있는 CSV의 첫 열 이름에 BOM이 남지 않는다", async () => {
    const bytes = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...new TextEncoder().encode("이름,연락처\n홍길동,010-1111-2222\n"),
    ]);
    const book = await parseUpload("a.csv", bytes);
    expect(book.sheets[0]?.headers).toEqual(["이름", "연락처"]);
    expect(book.sheets[0]?.rows).toEqual([["홍길동", "010-1111-2222"]]);
  });

  it("CP949(EUC-KR)로 저장된 CSV도 한글이 깨지지 않는다", async () => {
    // 이름\n홍길동 (CP949)
    const bytes = new Uint8Array([
      0xc0, 0xcc, 0xb8, 0xa7, 0x0a, 0xc8, 0xab, 0xb1, 0xe6, 0xb5, 0xbf, 0x0a,
    ]);
    const book = await parseUpload("a.csv", bytes);
    expect(book.sheets[0]?.headers).toEqual(["이름"]);
    expect(book.sheets[0]?.rows).toEqual([["홍길동"]]);
  });

  it("XLSX의 머리글과 줄 수를 실제 파일에서 읽는다(T01 고객 30건)", async () => {
    const book = await parseUpload("T01_고객_정상_30건.xlsx", read("T01_고객_정상_30건.xlsx"));
    expect(book.sheets).toHaveLength(1);
    expect(book.sheets[0]?.headers).toEqual([
      "고객번호",
      "고객명",
      "법인 여부",
      "연락처",
      "보조 연락처",
      "이메일",
      "고객 메모",
    ]);
    expect(book.sheets[0]?.rows).toHaveLength(30);
    expect(book.sheets[0]?.rows[0]?.[0]).toBe("C-T-001");
  });

  it("CSV본과 XLSX본(T01)이 같은 값을 준다", async () => {
    const xlsx = await parseUpload("a.xlsx", read("T01_고객_정상_30건.xlsx"));
    const csv = await parseUpload("a.csv", read("T01_고객_정상_30건.csv"));
    expect(csv.sheets[0]?.headers).toEqual(xlsx.sheets[0]?.headers);
    expect(csv.sheets[0]?.rows).toEqual(xlsx.sheets[0]?.rows);
  });

  it("여러 시트 XLSX(T04)는 시트 이름과 시트별 줄 수를 돌려준다", async () => {
    const book = await parseUpload("T04.xlsx", read("T04_여러시트_통합_고객_매물_메모.xlsx"));
    // README 기재: 시트 3개(고객 20·매물 20·메모 11)
    expect(book.sheets.map((sheet) => sheet.rows.length)).toEqual([20, 20, 11]);
    expect(book.sheets.map((sheet) => sheet.name)).toHaveLength(3);
  });

  it("엑셀이 아닌 파일은 읽을 수 없다고 알린다", async () => {
    await expect(parseUpload("a.xlsx", new Uint8Array([1, 2, 3, 4]))).rejects.toBeInstanceOf(
      UnreadableFileError,
    );
  });
});
