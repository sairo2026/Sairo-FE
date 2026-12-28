// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { SubprocessingStatus } from "../api/subprocessing-consent.api";
import { splitDocumentTables } from "../model/document-tables";
import { SubprocessingDocuments } from "./subprocessing-documents";

afterEach(cleanup);

const TABLE_BODY = [
  "수탁사 요약",
  "",
  "| 수탁자 | 업무 | 국가 |",
  "| --- | --- | --- |",
  "| Amazon Web Services Korea LLC | 서버 | 대한민국 |",
  "| Vercel | 웹 화면 | 확인 중 |",
  "",
  "표 아래 문장",
].join("\n");

describe("서버 문서 본문의 표", () => {
  it("게시 원문과 버전을 바꾸지 않고 제목과 표를 구분하며 본문 중간 기호는 보존한다", () => {
    const noticeBody = "### 처리위탁 안내\r\n#### 처리 목적\r\n본문 ### 기호\r\n" + TABLE_BODY;
    const status = {
      current: {
        noticeVersion: "N1",
        noticeBody,
        providerListVersion: "P1",
        providerListBody: "### 제공 업체\n업무 범위",
      },
    } as unknown as SubprocessingStatus;
    render(<SubprocessingDocuments status={status} />);
    expect(screen.getByRole("heading", { name: "처리위탁 안내", level: 4 })).not.toBeNull();
    expect(screen.getByRole("heading", { name: "처리 목적", level: 5 })).not.toBeNull();
    expect(screen.getByRole("heading", { name: "제공 업체", level: 4 })).not.toBeNull();
    expect(screen.getByText(/본문 ### 기호/)).not.toBeNull();
    expect(screen.getByRole("table", { name: "처리위탁 안내 표" })).not.toBeNull();
    expect(screen.getByText("버전 N1")).not.toBeNull();
    expect(screen.getByText("버전 P1")).not.toBeNull();
    expect(status.current?.noticeBody).toBe(noticeBody);
  });

  it("표 줄만 표로 나누고 나머지 글자는 그대로 둔다", () => {
    const segments = splitDocumentTables(TABLE_BODY);
    expect(segments.map((segment) => segment.kind)).toEqual(["text", "table", "text"]);
    const table = segments[1];
    if (table?.kind !== "table") throw new Error("표가 아닙니다");
    expect(table.header).toEqual(["수탁자", "업무", "국가"]);
    expect(table.rows).toEqual([
      ["Amazon Web Services Korea LLC", "서버", "대한민국"],
      ["Vercel", "웹 화면", "확인 중"],
    ]);
    const text = segments[0];
    if (text?.kind !== "text") throw new Error("글이 아닙니다");
    expect(text.text).toBe("수탁사 요약\n");
  });

  it("구분 줄이 없는 `|` 줄은 표로 만들지 않고 글자 그대로 둔다", () => {
    const body = "| 가 | 나 |\n설명";
    expect(splitDocumentTables(body)).toEqual([{ kind: "text", text: body }]);
  });

  it("동의 화면이 수탁사 요약을 HTML 표로 그리고 `|` 문자를 보이지 않는다", () => {
    const status = {
      current: {
        noticeVersion: "1.1",
        noticeEffectiveAt: null,
        noticeBody: TABLE_BODY,
        providerListVersion: "1.1",
        providerListEffectiveAt: null,
        providerListBody: "목록 본문",
      },
    } as unknown as SubprocessingStatus;
    render(<SubprocessingDocuments status={status} />);
    const table = screen.getByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["수탁자", "업무", "국가"]);
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(within(table).getByText("Amazon Web Services Korea LLC")).not.toBeNull();
    expect(screen.queryByText(/\|/)).toBeNull();
    expect(screen.getByText("표 아래 문장")).not.toBeNull();
  });

  it("본문의 {버전}·{시행일} 자리를 문서의 버전과 시행일로 채워 보여 준다", () => {
    const status = {
      current: {
        noticeVersion: "1.1",
        noticeEffectiveAt: "2026-12-22T00:00:00+09:00",
        noticeBody: "시행 버전 {버전}·{시행일}",
        providerListVersion: "1.1",
        providerListEffectiveAt: null,
        providerListBody: "목록 {버전}·{시행일}",
      },
    } as unknown as SubprocessingStatus;
    render(<SubprocessingDocuments status={status} />);
    expect(screen.queryByText(/\{버전\}|\{시행일\}/)).toBeNull();
    const bodies = screen.getAllByRole("region").map((region) => region.textContent);
    expect(bodies[0]).toMatch(/^시행 버전 1\.1·\d{4}/);
    expect(bodies[1]).toBe("목록 1.1·시행일 미정");
  });
});
