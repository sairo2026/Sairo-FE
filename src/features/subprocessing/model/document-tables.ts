export type DocumentSegment =
  | { kind: "text"; text: string }
  | { kind: "table"; header: readonly string[]; rows: readonly (readonly string[])[] };

const isTableLine = (line: string) => /^\s*\|.*\|\s*$/.test(line);
const isSeparator = (line: string) => /^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(line);

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/**
 * 서버가 게시한 본문에서 `|`로 이어진 표 줄만 표로 나누고 나머지는 글자 그대로 둔다.
 * 본문 글자는 바꾸지 않으며 머리 줄 다음에 구분 줄(---)이 있는 표만 표로 본다.
 */
export function splitDocumentTables(body: string): DocumentSegment[] {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const segments: DocumentSegment[] = [];
  let text: string[] = [];
  const flushText = () => {
    if (text.length > 0) segments.push({ kind: "text", text: text.join("\n") });
    text = [];
  };
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    const next = lines[index + 1] ?? "";
    if (isTableLine(line) && isSeparator(next)) {
      flushText();
      const header = cells(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && isTableLine(lines[index] ?? "")) {
        rows.push(cells(lines[index] ?? ""));
        index += 1;
      }
      segments.push({ kind: "table", header, rows });
      continue;
    }
    text.push(line);
    index += 1;
  }
  flushText();
  return segments;
}
