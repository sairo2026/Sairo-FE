import { createReadStream } from "node:fs";
import { appendFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

/**
 * `next analyze export`가 내놓는 JSON Lines에서 청크별 구성(패키지·소스 폴더 비중)을 표로 남긴다.
 * 의존성 없이 동작하며 실패해도 CI를 깨지 않는다. 모듈 줄은 건너뛰고 `part` 줄(청크에 들어간 소스 조각과 크기)만 읽는다.
 * 크기는 분석기가 센 소스 조각 크기(압축 전·압축 후)이며 실제 청크 파일 크기와 정확히 같지는 않다.
 * 분석기는 서버 쪽 산출물도 함께 내므로, 브라우저 파일(`[client-fs]/_next/…`)만 남긴다.
 * 그런 이름이 하나도 없으면(분석기 형식이 달라진 경우) 전부 세고 그렇다고 알린다.
 * 사용: node scripts/chunk-composition.mjs <export.jsonl>  (GITHUB_STEP_SUMMARY가 있으면 거기에도 쓴다)
 */

/** 소스 경로를 '어느 패키지/폴더의 코드인지' 한 줄 이름으로 묶는다. */
export function groupOf(sourcePath) {
  const normalized = String(sourcePath).replaceAll("\\", "/");
  const marker = "node_modules/";
  const index = normalized.lastIndexOf(marker);
  if (index >= 0) {
    const rest = normalized.slice(index + marker.length).split("/");
    const name = rest[0].startsWith("@") ? `${rest[0]}/${rest[1] ?? ""}` : rest[0];
    return name || "(알 수 없음)";
  }
  const src = normalized.indexOf("/src/");
  if (src >= 0 || normalized.startsWith("src/")) {
    const rest = normalized.slice(src >= 0 ? src + 1 : 0).split("/");
    // src/shared/contracts/... → src/shared/contracts, src/features/office/... → src/features/office
    return rest.slice(0, Math.min(3, rest.length - 1)).join("/") || "src";
  }
  if (normalized.includes("[turbopack]") || normalized.includes("turbopack"))
    return "(turbopack 런타임)";
  return "(기타)";
}

/** JSONL 줄들에서 part 기록만 모아 청크 파일별·묶음별 크기를 합친다(같은 파일·같은 소스 조각은 경로가 달라도 한 번만 센다). */
export async function aggregateParts(lines) {
  const seen = new Set();
  const chunks = new Map();
  for await (const line of lines) {
    if (!line.startsWith('{"type":"part"')) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof record.filename !== "string" || typeof record.source_path !== "string") continue;
    const key = `${record.filename}\u0000${record.source_path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const size = Number(record.size) || 0;
    const compressed = Number(record.compressed_size) || 0;
    let chunk = chunks.get(record.filename);
    if (!chunk) {
      chunk = { filename: record.filename, size: 0, compressed: 0, groups: new Map() };
      chunks.set(record.filename, chunk);
    }
    chunk.size += size;
    chunk.compressed += compressed;
    const group = groupOf(record.source_path);
    const entry = chunk.groups.get(group) ?? { size: 0, compressed: 0 };
    entry.size += size;
    entry.compressed += compressed;
    chunk.groups.set(group, entry);
  }
  return chunks;
}

const kb = (bytes) => `${(bytes / 1000).toFixed(1)} KB`;
const pct = (part, total) => (total > 0 ? `${((part / total) * 100).toFixed(0)}%` : "-");

export function buildCompositionReport(
  chunks,
  { topChunks = 8, topGroups = 6, topOverall = 15 } = {},
) {
  const scripts = [...chunks.values()].filter((chunk) => chunk.filename.endsWith(".js"));
  const normalize = (chunk) => chunk.filename.replaceAll("\\", "/");
  // 분석기는 브라우저 파일을 `[client-fs]/_next/static/chunks/…`, 서버 파일을 `[output]/.next/…`로 부른다.
  const isBrowser = (chunk) => {
    const name = normalize(chunk);
    return name.startsWith("[client-fs]/") || name.startsWith("static/chunks/");
  };
  const browserOnly = scripts.some(isBrowser);
  const list = browserOnly ? scripts.filter(isBrowser) : scripts;
  const prefixes = new Map();
  for (const chunk of scripts) {
    const prefix = normalize(chunk).split("/").slice(0, 2).join("/");
    prefixes.set(prefix, (prefixes.get(prefix) ?? 0) + 1);
  }
  const prefixNote = [...prefixes.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([prefix, count]) => `${prefix} ${count}개`)
    .join(", ");
  if (list.length === 0) {
    return "## 청크 구성\n\n분석 결과에 JS 청크 정보가 없습니다(분석기 형식이 바뀌었거나 산출이 비었습니다).\n";
  }
  list.sort((a, b) => b.size - a.size);
  const overall = new Map();
  let total = 0;
  for (const chunk of list) {
    total += chunk.size;
    for (const [group, value] of chunk.groups) {
      const entry = overall.get(group) ?? { size: 0, compressed: 0 };
      entry.size += value.size;
      entry.compressed += value.compressed;
      overall.set(group, entry);
    }
  }
  const lines = [
    "## 청크 구성 (next analyze, 십진 KB)",
    "",
    browserOnly
      ? "브라우저가 받는 청크([client-fs] 파일)만 센 결과입니다."
      : "브라우저([client-fs]) 파일 이름이 없어 서버 쪽 산출물도 함께 셉니다.",
    `분석된 파일 이름 앞부분: ${prefixNote}`,
    "",
    "크기는 분석기가 센 소스 조각 크기(압축 전 / 압축 후)이며 실제 파일 크기와 정확히 같지 않습니다.",
    "",
    `### 패키지·폴더별 전체 비중 (상위 ${topOverall}, 합계 ${kb(total)})`,
    "",
    "| 묶음 | 크기 | 비중 | 압축 후 |",
    "| --- | ---: | ---: | ---: |",
  ];
  const ranked = [...overall.entries()].sort((a, b) => b[1].size - a[1].size);
  for (const [group, value] of ranked.slice(0, topOverall)) {
    lines.push(
      `| ${group} | ${kb(value.size)} | ${pct(value.size, total)} | ${kb(value.compressed)} |`,
    );
  }
  lines.push("", `### 큰 청크 ${topChunks}개의 구성`);
  for (const chunk of list.slice(0, topChunks)) {
    const name = path.basename(chunk.filename);
    lines.push(
      "",
      `**${name}** — ${kb(chunk.size)} (압축 후 ${kb(chunk.compressed)})`,
      "",
      "| 묶음 | 크기 | 비중 |",
      "| --- | ---: | ---: |",
    );
    const groups = [...chunk.groups.entries()].sort((a, b) => b[1].size - a[1].size);
    for (const [group, value] of groups.slice(0, topGroups)) {
      lines.push(`| ${group} | ${kb(value.size)} | ${pct(value.size, chunk.size)} |`);
    }
    if (groups.length > topGroups) lines.push(`| 그 밖 ${groups.length - topGroups}개 | | |`);
  }
  return `${lines.join("\n")}\n`;
}

async function main() {
  try {
    const file = process.argv[2];
    if (!file) throw new Error("분석 결과 파일 경로가 필요합니다");
    const lines = readline.createInterface({
      input: createReadStream(file, "utf8"),
      crlfDelay: Infinity,
    });
    const report = buildCompositionReport(await aggregateParts(lines));
    process.stdout.write(report);
    if (process.env.GITHUB_STEP_SUMMARY)
      await appendFile(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
  } catch (error) {
    // 분석 실패가 CI를 깨뜨리면 안 된다.
    console.log(
      `청크 구성 보고를 만들지 못했습니다: ${error instanceof Error ? error.message : "알 수 없는 오류"}`,
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
