import { crc32 } from "node:zlib";

/**
 * 구글 스프레드시트의 '파일 > 다운로드 > Microsoft Excel(.xlsx)'과 '쉼표로 구분된 값(.csv)'이 만드는
 * 파일 모양을 흉내 내는 합성 파일 생성기. 외부 라이브러리 없이 저장 방식(store) ZIP으로 XLSX를 만든다.
 * 실제 구글 계정·실제 자료는 쓰지 않는다. 시험 전용 코드이며 앱 코드에서 가져다 쓰지 않는다.
 *
 * 구글 내보내기의 특징을 그대로 옮긴다.
 *  - 문자열은 sharedStrings, 숫자·날짜는 값 셀(t 생략). 날짜 셀은 일련번호 + 날짜 서식(s)으로 저장된다.
 *  - 수식 셀은 <f> 수식과 계산된 <v> 값(캐시)을 함께 가진다.
 *  - 병합 셀은 <mergeCells>에 범위가 있고 왼쪽 위 칸에만 값이 있다.
 *  - 서식이 '숫자'인 전화번호 칸은 앞자리 0이 사라진 숫자(1012345678)로 저장된다.
 *  - 시트별 CSV는 한 시트당 한 파일이며 BOM이 없는 UTF-8이다.
 */

export type Cell =
  | string
  | number
  | null
  | { date: string } // YYYY-MM-DD, 날짜 서식 셀(일련번호로 저장)
  | { formula: string; value: string | number } // 수식과 계산된 값
  | { text: string }; // 숫자처럼 보여도 문자열로 저장(앞자리 0 보존)

export type Sheet = {
  name: string;
  rows: Cell[][];
  /** 병합 범위. 예: "A1:C1" (값은 왼쪽 위 칸에만 둔다) */
  merges?: string[];
};

const xmlEscape = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // XML 1.0에서 쓸 수 없는 제어 문자는 뺀다(탭·줄바꿈 제외).
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** 1899-12-30 기준 엑셀 일련번호 */
function excelSerial(isoDate: string): number {
  const [y = 1970, m = 1, d = 1] = isoDate.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

function sheetXml(sheet: Sheet, shared: Map<string, number>, sharedList: string[]): string {
  const sstIndex = (text: string): number => {
    const existing = shared.get(text);
    if (existing !== undefined) return existing;
    const next = sharedList.length;
    shared.set(text, next);
    sharedList.push(text);
    return next;
  };
  const rowXml = sheet.rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          if (cell === null || cell === "") return "";
          const ref = `${columnName(c)}${r + 1}`;
          if (typeof cell === "number") return `<c r="${ref}"><v>${cell}</v></c>`;
          if (typeof cell === "string") return `<c r="${ref}" t="s"><v>${sstIndex(cell)}</v></c>`;
          if ("date" in cell) return `<c r="${ref}" s="1"><v>${excelSerial(cell.date)}</v></c>`;
          if ("text" in cell) return `<c r="${ref}" t="s"><v>${sstIndex(cell.text)}</v></c>`;
          const cached = cell.value;
          return typeof cached === "number"
            ? `<c r="${ref}"><f>${xmlEscape(cell.formula.replace(/^=/, ""))}</f><v>${cached}</v></c>`
            : `<c r="${ref}" t="str"><f>${xmlEscape(cell.formula.replace(/^=/, ""))}</f><v>${xmlEscape(cached)}</v></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  const merges = sheet.merges?.length
    ? `<mergeCells count="${sheet.merges.length}">${sheet.merges
        .map((range) => `<mergeCell ref="${range}"/>`)
        .join("")}</mergeCells>`
    : "";
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetData>${rowXml}</sheetData>${merges}</worksheet>`
  );
}

type ZipEntry = { name: string; data: Buffer };

/** 압축 없는(store) ZIP. XLSX 열기에는 충분하다. */
function zip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf-8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 이름
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12); // 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, end]);
}

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** 구글 시트 '다운로드 > Microsoft Excel(.xlsx)'과 같은 구조의 다중 시트 통합 문서 */
export function buildXlsx(sheets: Sheet[]): Buffer {
  const shared = new Map<string, number>();
  const sharedList: string[] = [];
  const sheetFiles = sheets.map((sheet) => sheetXml(sheet, shared, sharedList));
  const sstXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedList.length}" uniqueCount="${sharedList.length}">` +
    sharedList.map((text) => `<si><t xml:space="preserve">${xmlEscape(text)}</t></si>`).join("") +
    `</sst>`;
  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts>` +
    `<fonts count="1"><font><sz val="10"/><name val="Arial"/></font></fonts>` +
    `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const workbookXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>` +
    sheets
      .map(
        (sheet, i) =>
          `<sheet name="${xmlEscape(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join("") +
    `</sheets></workbook>`;
  const relsBase = sheets.length;
  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join("") +
    `<Relationship Id="rId${relsBase + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId${relsBase + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
    `</Relationships>`;
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    sheets
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
      )
      .join("") +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
    `</Types>`;
  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;
  const entries: ZipEntry[] = [
    { name: "[Content_Types].xml", data: Buffer.from(contentTypes) },
    { name: "_rels/.rels", data: Buffer.from(rootRels) },
    { name: "xl/workbook.xml", data: Buffer.from(workbookXml) },
    { name: "xl/_rels/workbook.xml.rels", data: Buffer.from(workbookRels) },
    { name: "xl/styles.xml", data: Buffer.from(stylesXml) },
    { name: "xl/sharedStrings.xml", data: Buffer.from(sstXml) },
    ...sheetFiles.map((xml, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: Buffer.from(xml),
    })),
  ];
  return zip(entries);
}

function csvCell(cell: Cell): string {
  const text =
    cell === null
      ? ""
      : typeof cell === "string" || typeof cell === "number"
        ? String(cell)
        : "date" in cell
          ? cell.date
          : "text" in cell
            ? cell.text
            : String(cell.value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** 구글 시트 '다운로드 > 쉼표로 구분된 값(.csv)': 현재 시트 한 장, BOM 없는 UTF-8, 줄바꿈 LF */
export function buildCsv(sheet: Sheet): Buffer {
  return Buffer.from(
    sheet.rows.map((row) => row.map(csvCell).join(",")).join("\n") + "\n",
    "utf-8",
  );
}

/** 건수 세기용: 첫 줄(머리글)을 뺀 비어 있지 않은 행의 수 */
export function dataRowCount(sheet: Sheet): number {
  return sheet.rows.slice(1).filter((row) => row.some((cell) => cell !== null && cell !== ""))
    .length;
}
