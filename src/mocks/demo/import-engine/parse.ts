/**
 * 시연 자료 이전 엔진의 파일 읽기. 올린 CSV·XLSX를 실제로 읽어 시트·머리글·값을 돌려준다.
 * 시연 전용이며 운영 번들에는 들어가지 않는다. 외부 의존성 없이 브라우저·Node의 DecompressionStream만 쓴다.
 */

export type ParsedSheet = {
  name: string;
  headers: string[];
  /** 머리글 아래 자료 줄. rows[0]이 파일의 2번째 줄이다. 칸 수는 headers와 같다. */
  rows: string[][];
};

export type ParsedWorkbook = { sheets: ParsedSheet[] };

export class UnreadableFileError extends Error {}

const MAX_ROWS = 10_000;
const MAX_COLUMNS = 100;

/** 파일 이름 확장자로 읽는 방법을 정한다. */
export async function parseUpload(name: string, bytes: Uint8Array): Promise<ParsedWorkbook> {
  const lower = name.toLowerCase();
  let workbook: ParsedWorkbook;
  if (lower.endsWith(".csv")) {
    workbook = { sheets: [sheetFromGrid("CSV", parseCsv(decodeText(bytes)))] };
  } else if (lower.endsWith(".xlsx")) {
    workbook = await parseXlsx(bytes);
  } else {
    throw new UnreadableFileError("지원하지 않는 형식입니다.");
  }
  if (workbook.sheets.length === 0) throw new UnreadableFileError("읽을 수 있는 시트가 없습니다.");
  for (const sheet of workbook.sheets) {
    if (sheet.rows.length > MAX_ROWS) throw new UnreadableFileError("줄 수 한도를 넘었습니다.");
    if (sheet.headers.length > MAX_COLUMNS)
      throw new UnreadableFileError("열 수 한도를 넘었습니다.");
  }
  return workbook;
}

/** UTF-8(BOM 포함)을 먼저 읽고, 올바른 UTF-8이 아니면 CP949로 읽는다. */
export function decodeText(bytes: Uint8Array): string {
  const start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const body = bytes.subarray(start);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    return new TextDecoder("euc-kr").decode(body);
  }
}

/** 따옴표·줄바꿈을 지키는 CSV 읽기. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function sheetFromGrid(name: string, grid: string[][]): ParsedSheet {
  const rows = grid.slice();
  const headerRow = rows.shift() ?? [];
  let width = headerRow.length;
  while (width > 0 && (headerRow[width - 1] ?? "").trim() === "") width -= 1;
  const headers = headerRow.slice(0, width).map((value) => value.trim());
  const data = rows
    .map((row) => headers.map((_, index) => row[index] ?? ""))
    .filter((row) => row.some((value) => value.trim() !== ""));
  return { name, headers, rows: data };
}

// ─── XLSX ────────────────────────────────────────────────────────────────────

type ZipEntry = { method: number; compressedSize: number; offset: number };

function readZipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 66_000); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new UnreadableFileError("엑셀 파일이 아닙니다.");
  const count = view.getUint16(end + 10, true);
  let pos = view.getUint32(end + 16, true);
  const entries = new Map<string, ZipEntry>();
  const decoder = new TextDecoder("utf-8");
  for (let i = 0; i < count; i += 1) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const offset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLength));
    entries.set(name, { method, compressedSize, offset });
    pos += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data);
      controller.close();
    },
  }).pipeThrough(new DecompressionStream("deflate-raw") as unknown as ReadableWritablePair);
  return new Uint8Array(await new Response(stream as ReadableStream).arrayBuffer());
}

type ReadableWritablePair = ReadableWritablePairLike;
type ReadableWritablePairLike = { readable: ReadableStream; writable: WritableStream };

async function readEntry(
  bytes: Uint8Array,
  entries: Map<string, ZipEntry>,
  name: string,
): Promise<string | null> {
  const entry = entries.get(name);
  if (!entry) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nameLength = view.getUint16(entry.offset + 26, true);
  const extraLength = view.getUint16(entry.offset + 28, true);
  const start = entry.offset + 30 + nameLength + extraLength;
  const raw = bytes.subarray(start, start + entry.compressedSize);
  const data = entry.method === 0 ? raw : await inflate(raw);
  return new TextDecoder("utf-8").decode(data);
}

function xml(text: string): Document {
  return new DOMParser().parseFromString(text, "application/xml");
}

function textOf(node: Element): string {
  let out = "";
  const walk = (el: Element) => {
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3) out += child.nodeValue ?? "";
      else if (child.nodeType === 1) {
        const element = child as Element;
        if (element.localName === "rPh") continue; // 후리가나
        walk(element);
      }
    }
  };
  walk(node);
  return out;
}

function childrenNamed(parent: Element, name: string): Element[] {
  return Array.from(parent.children).filter((child) => child.localName === name);
}

function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

const BUILTIN_DATE_FORMATS = new Set([
  14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51,
  52, 53, 54, 55, 56, 57, 58,
]);

function dateStyles(stylesXml: string | null): Set<number> {
  const result = new Set<number>();
  if (!stylesXml) return result;
  const doc = xml(stylesXml);
  const custom = new Map<number, string>();
  for (const fmt of Array.from(doc.getElementsByTagName("numFmt"))) {
    custom.set(Number(fmt.getAttribute("numFmtId")), fmt.getAttribute("formatCode") ?? "");
  }
  const xfs = doc.getElementsByTagName("cellXfs")[0];
  if (!xfs) return result;
  childrenNamed(xfs, "xf").forEach((xf, index) => {
    const id = Number(xf.getAttribute("numFmtId") ?? "0");
    const code = (custom.get(id) ?? "").replace(/\[[^\]]*\]|"[^"]*"/g, "");
    if (BUILTIN_DATE_FORMATS.has(id) || (custom.has(id) && /[ymd]/i.test(code))) result.add(index);
  });
  return result;
}

function serialToDate(serial: number): string {
  const ms = Date.UTC(1899, 11, 30) + Math.round(serial * 86_400_000);
  return new Date(ms).toISOString().slice(0, 10);
}

async function parseXlsx(bytes: Uint8Array): Promise<ParsedWorkbook> {
  const entries = readZipEntries(bytes);
  const workbookXml = await readEntry(bytes, entries, "xl/workbook.xml");
  if (!workbookXml) throw new UnreadableFileError("엑셀 파일이 아닙니다.");
  const relsXml = (await readEntry(bytes, entries, "xl/_rels/workbook.xml.rels")) ?? "";
  const sharedXml = await readEntry(bytes, entries, "xl/sharedStrings.xml");
  const dateXfs = dateStyles(await readEntry(bytes, entries, "xl/styles.xml"));

  const targets = new Map<string, string>();
  for (const rel of Array.from(xml(relsXml).getElementsByTagName("Relationship"))) {
    const target = rel.getAttribute("Target") ?? "";
    targets.set(
      rel.getAttribute("Id") ?? "",
      target.startsWith("/") ? target.slice(1) : `xl/${target}`,
    );
  }
  const shared: string[] = [];
  if (sharedXml) {
    for (const si of Array.from(xml(sharedXml).getElementsByTagName("si"))) {
      shared.push(textOf(si));
    }
  }

  const sheets: ParsedSheet[] = [];
  for (const sheetEl of Array.from(xml(workbookXml).getElementsByTagName("sheet"))) {
    if (
      sheetEl.getAttribute("state") === "hidden" ||
      sheetEl.getAttribute("state") === "veryHidden"
    )
      continue;
    const rid =
      sheetEl.getAttribute("r:id") ??
      sheetEl.getAttributeNS(
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "id",
      ) ??
      "";
    const path = targets.get(rid);
    const sheetXml = path ? await readEntry(bytes, entries, path) : null;
    if (!sheetXml) continue;
    const grid: string[][] = [];
    for (const rowEl of Array.from(xml(sheetXml).getElementsByTagName("row"))) {
      const rowIndex = Number(rowEl.getAttribute("r") ?? grid.length + 1) - 1;
      const cells: string[] = [];
      for (const cell of childrenNamed(rowEl, "c")) {
        const index = columnIndex(cell.getAttribute("r") ?? "A1");
        const type = cell.getAttribute("t");
        const v = childrenNamed(cell, "v")[0]?.textContent ?? "";
        let value = v;
        if (type === "s") value = shared[Number(v)] ?? "";
        else if (type === "inlineStr")
          value = childrenNamed(cell, "is")[0]
            ? textOf(childrenNamed(cell, "is")[0] as Element)
            : "";
        else if (type === "b") value = v === "1" ? "TRUE" : "FALSE";
        else if (
          type !== "str" &&
          v !== "" &&
          dateXfs.has(Number(cell.getAttribute("s") ?? "-1"))
        ) {
          value = serialToDate(Number(v));
        }
        cells[index] = value;
      }
      grid[rowIndex] = Array.from(cells, (value) => value ?? "");
    }
    const dense = Array.from(grid, (row) => row ?? []);
    sheets.push(sheetFromGrid(sheetEl.getAttribute("name") ?? `시트${sheets.length + 1}`, dense));
  }
  return { sheets };
}
