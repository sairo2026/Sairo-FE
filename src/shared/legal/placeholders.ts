export type LegalValues = Readonly<Record<string, string | undefined>>;

const TOKEN = /\{([^{}]+)\}/g;
const HAS_TOKEN = /\{[^{}]+\}/;
const SEGMENT_SEPARATOR = /(, | \/ )/;
/** 문장으로 끝나는 줄. 쉼표로 나눠 지우면 고지 문장이 중간에서 잘린다. */
const SENTENCE = /[다요]\.(?:\s|$)/;
const EFFECTIVE_DATE_TOKEN = "시행일";

/** 문장 안의 값을 알 수 없을 때 그 자리에 넣는 말이다. 문장의 나머지 고지는 지우지 않는다. */
export const UNRESOLVED_VALUE_TEXT = "(현재 표시할 수 없음)";

/** 채우지 못하고 남은 `{...}` 자리 이름을 나온 순서대로 돌려준다. */
export function unresolvedPlaceholders(text: string): string[] {
  return Array.from(new Set(Array.from(text.matchAll(/\{([^{}]*)\}/g), (match) => match[1] ?? "")));
}

/** 동의 항목의 짧은 문구가 비었거나 채우지 않은 자리(`{...}`, `###`)가 남았는지. 이런 문구로는 동의를 받지 않는다. */
export function isIncompleteCopy(text: string): boolean {
  return text.trim() === "" || unresolvedPlaceholders(text).length > 0 || /#{3,}/.test(text);
}

function hasUnresolved(text: string, values: LegalValues): boolean {
  return Array.from(text.matchAll(TOKEN)).some((match) => !values[match[1] ?? ""]);
}

function fill(text: string, values: LegalValues): string {
  return text.replace(TOKEN, (token, name: string) => values[name] ?? token);
}

function resolveLine(line: string, values: LegalValues): string | null {
  if (!HAS_TOKEN.test(line)) return line;
  if (!hasUnresolved(line, values)) return fill(line, values);
  if (line.trimStart().startsWith("|")) return null;

  const indent = /^\s*/.exec(line)?.[0] ?? "";
  const marker = /^(-\s+|\d+\.\s+)?/.exec(line.slice(indent.length))?.[0] ?? "";
  const content = line.slice(indent.length + marker.length);
  if (SENTENCE.test(content)) {
    // 시행일을 모르면 시행 문장 자체를 만들지 않는다. 그 밖의 값은 자리만 표시하고 문장은 모두 남긴다.
    if (content.includes(`{${EFFECTIVE_DATE_TOKEN}}`) && !values[EFFECTIVE_DATE_TOKEN]) return null;
    return `${indent}${marker}${content.replace(
      TOKEN,
      (_token, name: string) => values[name] || UNRESOLVED_VALUE_TEXT,
    )}`;
  }
  const parts = content.split(SEGMENT_SEPARATOR);
  const kept: string[] = [];
  for (let index = 0; index < parts.length; index += 2) {
    const segment = parts[index] ?? "";
    if (hasUnresolved(segment, values)) continue;
    if (kept.length > 0) kept.push(parts[index - 1] ?? ", ");
    kept.push(fill(segment, values));
  }
  return kept.length === 0 ? null : `${indent}${marker}${kept.join("")}`;
}

export function resolveLegalPlaceholders(source: string, values: LegalValues): string {
  const resolved: string[] = [];
  for (const line of source.replace(/\r\n/g, "\n").split("\n")) {
    const result = resolveLine(line, values);
    if (result !== null) resolved.push(result);
  }
  return resolved.join("\n");
}
