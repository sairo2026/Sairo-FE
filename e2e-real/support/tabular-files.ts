import { deflateRawSync } from "node:zlib";

/**
 * 자료 이전 시험용 합성 파일 도구. 외부 패키지 없이 쓴다.
 * - buildXlsx: 구글 시트·엑셀이 내보내는 것과 같은 구조(공유 문자열·스타일·여러 시트)의 xlsx를 메모리에서 만든다.
 * - parseCsv: 내려받은 CSV를 RFC 4180 규칙(따옴표 안의 쉼표·줄바꿈·"" 이스케이프)으로 읽는다.
 */

/** 수식 칸은 엑셀·구글 시트처럼 식과 계산된 값을 함께 담는다. */
export type XlsxFormula = { formula: string; value: string };
export type XlsxCell = string | number | XlsxFormula | null;
export type XlsxSheet = { name: string; rows: XlsxCell[][] };

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function xmlEscape(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function columnLetters(index: number): string {
  let rest = index;
  let letters = "";
  do {
    letters = String.fromCharCode(65 + (rest % 26)) + letters;
    rest = Math.floor(rest / 26) - 1;
  } while (rest >= 0);
  return letters;
}

type ZipEntry = { name: string; data: Buffer };

/** 압축(deflate)한 항목으로 zip 파일을 만든다. 파일 시간은 고정한다. */
function zip(entries: ZipEntry[]): Buffer {
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (12 << 5) | 25;
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf-8");
    const compressed = deflateRawSync(entry.data);
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, compressed);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** 문자열은 공유 문자열 표로, 숫자는 값 그대로 저장하는 xlsx. 시트가 여러 개일 수 있다. */
export function buildXlsx(sheets: XlsxSheet[]): Buffer {
  const shared: string[] = [];
  const sharedIndex = new Map<string, number>();
  const sharedOf = (text: string) => {
    const found = sharedIndex.get(text);
    if (found !== undefined) return found;
    sharedIndex.set(text, shared.length);
    shared.push(text);
    return shared.length - 1;
  };
  const sheetXml = sheets.map((sheet) => {
    const rows = sheet.rows
      .map((cells, rowIndex) => {
        const columns = cells
          .map((cell, columnIndex) => {
            if (cell === null) return "";
            const ref = `${columnLetters(columnIndex)}${rowIndex + 1}`;
            if (typeof cell === "object")
              return `<c r="${ref}" t="str"><f>${xmlEscape(cell.formula)}</f><v>${xmlEscape(cell.value)}</v></c>`;
            return typeof cell === "number"
              ? `<c r="${ref}"><v>${cell}</v></c>`
              : `<c r="${ref}" t="s"><v>${sharedOf(cell)}</v></c>`;
          })
          .join("");
        return `<row r="${rowIndex + 1}">${columns}</row>`;
      })
      .join("");
    return `${XML_HEAD}<worksheet xmlns="${MAIN_NS}"><sheetData>${rows}</sheetData></worksheet>`;
  });
  const entries: ZipEntry[] = [
    {
      name: "[Content_Types].xml",
      data: Buffer.from(
        `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          sheets
            .map(
              (_, index) =>
                `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
            )
            .join("") +
          '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
          '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
          "</Types>",
      ),
    },
    {
      name: "_rels/.rels",
      data: Buffer.from(
        `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="${REL_TYPE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
    },
    {
      name: "xl/workbook.xml",
      data: Buffer.from(
        `${XML_HEAD}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>` +
          sheets
            .map(
              (sheet, index) =>
                `<sheet name="${xmlEscape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
            )
            .join("") +
          "</sheets></workbook>",
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: Buffer.from(
        `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          sheets
            .map(
              (_, index) =>
                `<Relationship Id="rId${index + 1}" Type="${REL_TYPE}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
            )
            .join("") +
          `<Relationship Id="rId${sheets.length + 1}" Type="${REL_TYPE}/styles" Target="styles.xml"/>` +
          `<Relationship Id="rId${sheets.length + 2}" Type="${REL_TYPE}/sharedStrings" Target="sharedStrings.xml"/>` +
          "</Relationships>",
      ),
    },
    {
      name: "xl/styles.xml",
      data: Buffer.from(
        `${XML_HEAD}<styleSheet xmlns="${MAIN_NS}"><fonts count="1"><font><sz val="10"/><name val="Arial"/></font></fonts>` +
          '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
          '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
          '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
          '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
          '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
      ),
    },
    ...sheetXml.map((xml, index) => ({
      name: `xl/worksheets/sheet${index + 1}.xml`,
      data: Buffer.from(xml),
    })),
  ];
  // 공유 문자열은 시트 본문을 만든 뒤에야 확정된다.
  entries.push({
    name: "xl/sharedStrings.xml",
    data: Buffer.from(
      `${XML_HEAD}<sst xmlns="${MAIN_NS}" count="${shared.length}" uniqueCount="${shared.length}">` +
        shared.map((text) => `<si><t xml:space="preserve">${xmlEscape(text)}</t></si>`).join("") +
        "</sst>",
    ),
  });
  return zip(entries);
}

/** RFC 4180 CSV 해석. 따옴표 안의 쉼표·줄바꿈·"" 이스케이프를 처리하고 줄 끝은 CRLF·LF 모두 받는다. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let index = 0;
  let touched = false;
  while (index < text.length) {
    const ch = text.charAt(index);
    if (quoted) {
      if (ch === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 2;
          continue;
        }
        quoted = false;
        index += 1;
        continue;
      }
      cell += ch;
      index += 1;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      touched = true;
      index += 1;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
      touched = true;
      index += 1;
    } else if (ch === "\r" || ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      touched = false;
      index += ch === "\r" && text[index + 1] === "\n" ? 2 : 1;
    } else {
      cell += ch;
      touched = true;
      index += 1;
    }
  }
  if (quoted) throw new Error("CSV의 따옴표가 닫히지 않았습니다.");
  if (touched || cell !== "") {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
