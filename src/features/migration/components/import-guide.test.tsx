// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { IMPORT_GUIDE_COLUMNS, sampleCsv } from "../model/import-guide";
import { IMPORT_COPY } from "../model/messages";
import { ImportGuide } from "./import-guide";

describe("샘플 파일", () => {
  const cells = (line: string) => line.replace("\uFEFF", "").split(",");

  it.each(["CUSTOMER", "PROPERTY", "CONTRACT"] as const)(
    "%s 샘플의 모든 줄은 머리글과 칸 수가 같다",
    (target) => {
      const [header, ...rows] = sampleCsv(target).trimEnd().split("\r\n").map(cells);
      expect(header).toEqual(IMPORT_GUIDE_COLUMNS[target].map((column) => column.header));
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(row).toHaveLength(header?.length ?? 0);
    },
  );

  it("계약 샘플은 값이 제 머리글 아래에 있다", () => {
    const [header = [], row = []] = sampleCsv("CONTRACT").trimEnd().split("\r\n").map(cells);
    const value = (name: string) => row[header.indexOf(name)];
    expect(value("종료 여부")).toBe("아니오");
    expect(value("실제 종료일")).toBe("");
    expect(value("매도인·임대인 이름")).toBe("김가나");
    expect(value("매수인·임차인 원본 고객 번호")).toBe("C-002");
    expect(value("계약 메모")).toBe("연장 협의 예정");
  });
});

describe("자료 가져오기 가이드의 연결하지 않은 열 안내", () => {
  afterEach(cleanup);

  it("종류 선택 전에도 간편 양식과 법인여부를 포함한 기존 빈 양식을 제공한다", () => {
    render(<ImportGuide targetType="" />);
    const simple = screen.getByRole("link", { name: /간편 양식/ });
    expect(simple.getAttribute("download")).toBe("SAIRO_고객_매물_간편.xlsx");
    expect(simple.getAttribute("href")).toBe("/import-simple.xlsx");
    expect(screen.getByText("간편 고객 6열")).toBeTruthy();
    const link = screen.getByRole("link", { name: /빈 양식/ });
    expect(link.getAttribute("download")).toBe("SAIRO_고객_매물_입력양식.xlsx");
    expect(link.getAttribute("href")).toBe("/import-template.xlsx");
    expect(screen.getByText("고객 7열")).toBeTruthy();
    expect(screen.getByText("매물 16열")).toBeTruthy();
  });

  it("열 연결 단계에서 보존 방식을 안내한다고만 하고 가져오지 않는다고 단정하지 않는다", () => {
    render(<ImportGuide targetType="CUSTOMER" />);

    expect(screen.getByText(IMPORT_COPY.guideColumnNote)).not.toBeNull();
    expect(IMPORT_COPY.guideColumnNote).not.toMatch(/(?:이전되지|가져오지) 않/);
    expect(IMPORT_COPY.guideColumnNote).toMatch(/열을 연결하는 단계/);
  });

  it("기본 보존 동작 문구와 가이드 문구가 서로 모순되지 않는다", () => {
    // 열 연결 화면의 기본 안내는 '추가 정보로 보존'이다. 가이드가 반대로 말하면 안 된다.
    expect(IMPORT_COPY.preserveDefaultHint).toMatch(/추가 정보로 보존/);
    expect(IMPORT_COPY.guideColumnNote).not.toMatch(/(?:이전되지|가져오지) 않/);
  });
});
