import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";

/**
 * 합성 격리 스택에서 화면을 찍고 화면 이름·버튼·탭 위치를 표로 남기는 공통 도구(시험 전용).
 * 합성 계정·합성 자료만 쓰며, 결과는 E2E_EVIDENCE_DIR 아래 파일과 SAIRO-EVIDENCE 줄로 남긴다.
 */
export type ScreenEntry = {
  id: string;
  title: string;
  path: string;
  role: string;
  status: "captured" | "skipped" | "error";
  note?: string;
  headings?: string[];
  controls?: { kind: string; name: string; top: number; left: number }[];
};

export function evidenceDir(): string {
  const dir = process.env.E2E_EVIDENCE_DIR;
  if (!dir) throw new Error("E2E_EVIDENCE_DIR is required");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function say(prefix: string, line: string) {
  console.log(`SAIRO-EVIDENCE ${prefix} ${line}`);
}

/** 화면 위쪽부터의 위치(px)와 함께 보이는 버튼·탭·링크·입력 이름을 모은다. */
export async function collectControls(page: Page) {
  return page.evaluate(() => {
    const out: { kind: string; name: string; top: number; left: number }[] = [];
    const nodes = document.querySelectorAll<HTMLElement>(
      "main button, main [role=tab], main a[href], main select, main input:not([type=hidden]), main textarea, main [role=radio], [role=dialog] button, header button, header a[href], nav a, nav button",
    );
    for (const el of nodes) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const label =
        el.getAttribute("aria-label") ||
        (el as HTMLInputElement).labels?.[0]?.textContent ||
        el.textContent ||
        el.getAttribute("placeholder") ||
        "";
      const name = label.replace(/\s+/g, " ").trim().slice(0, 48);
      if (!name) continue;
      out.push({
        kind: el.getAttribute("role") || el.tagName.toLowerCase(),
        name,
        top: Math.round(rect.top + window.scrollY),
        left: Math.round(rect.left),
      });
    }
    return out;
  });
}

export async function collectHeadings(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("h1, h2, h3")]
      .filter((el) => el.getBoundingClientRect().width > 0)
      .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60))
      .filter(Boolean)
      .slice(0, 20),
  );
}

/** 합성 사무소·합성 이름만 보이는 화면을 찍는다. subdir로 OPS 화면과 고객 화면을 분리한다. */
export async function capture(
  page: Page,
  list: ScreenEntry[],
  entry: { id: string; title: string; role: string; subdir: "ops" | "customer"; note?: string },
) {
  const dir = join(evidenceDir(), entry.subdir);
  mkdirSync(dir, { recursive: true });
  const safe = entry.title
    .replace(/[^0-9A-Za-z가-힣]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  const file = `${entry.id}_${safe}.png`;
  await page.screenshot({ path: join(dir, file), fullPage: true });
  const row: ScreenEntry = {
    id: entry.id,
    title: entry.title,
    path: new URL(page.url()).pathname.replace(/\d+/g, "N"),
    role: entry.role,
    status: "captured",
    note: entry.note,
    headings: await collectHeadings(page),
    controls: await collectControls(page),
  };
  list.push(row);
  say("walk", `${entry.subdir}/${file} 캡처 ${JSON.stringify({ path: row.path, role: row.role })}`);
  return row;
}

export function writeManifest(name: string, data: unknown) {
  writeFileSync(join(evidenceDir(), name), JSON.stringify(data, null, 2));
}
