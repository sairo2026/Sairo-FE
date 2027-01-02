import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { loginViaUi, openPublicPage, pageApi, type Member } from "./flows";
import { addMember, readyOffice } from "./office-setup";

export type WorldOffice = { owner: Member; officeName: string; officeId: number };
export type JourneyWorld = {
  a: WorldOffice;
  b: WorldOffice;
  returnOffice?: WorldOffice;
  deputy: Member;
  /** AGENT in office A that the revocation and withdrawal journeys consume. */
  agent?: Member;
  agentConsumed?: boolean;
};

/**
 * Shared synthetic offices for the journey specs. They are created through the real UI the first
 * time a journey needs them and cached per Playwright run (inside the run's output directory), so
 * every journey spec stays self-contained while the signup budget per hour stays small.
 * E2E_JOURNEY_WORLD can point at another file to reuse the same synthetic offices across runs.
 */
function worldFile(): string {
  return (
    process.env.E2E_JOURNEY_WORLD ?? join(test.info().project.outputDir, ".journey-world.json")
  );
}

export async function ensureWorld(
  browser: Browser,
  request: APIRequestContext,
): Promise<JourneyWorld> {
  const file = worldFile();
  const saved: Partial<JourneyWorld> = existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf-8")) as Partial<JourneyWorld>)
    : {};
  const save = () => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(saved, null, 2));
  };
  const suffix = Date.now().toString(36).slice(-5);
  if (!saved.a || !saved.deputy) {
    const a = await createOffice(
      browser,
      request,
      "여정A대표",
      `여정A공인중개사${suffix}`,
      async (page) => {
        const deputy = await addMember(page, browser, request, "DEPUTY", "여정A보조원");
        await deputy.close();
        return deputy.member;
      },
    );
    saved.a = a.office;
    saved.deputy = a.extra as Member;
    save();
  }
  if (!saved.b) {
    saved.b = (
      await createOffice(browser, request, "여정B대표", `여정B공인중개사${suffix}`)
    ).office;
    save();
  }
  return saved as JourneyWorld;
}

/** Merges a change into the cached world file and returns the updated world. */
export function updateWorld(patch: Partial<JourneyWorld>): JourneyWorld {
  const file = worldFile();
  const current = JSON.parse(readFileSync(file, "utf-8")) as JourneyWorld;
  const next = { ...current, ...patch };
  writeFileSync(file, JSON.stringify(next, null, 2));
  return next;
}

async function createOffice(
  browser: Browser,
  request: APIRequestContext,
  label: string,
  officeName: string,
  after?: (ownerPage: Page) => Promise<unknown>,
): Promise<{ office: WorldOffice; extra?: unknown }> {
  const { context, page } = await openPublicPage(browser);
  try {
    const ready = await readyOffice(page, browser, request, label, officeName);
    const current = await pageApi<{ officeId: number }>(page, "GET", "/api/offices/current");
    expect(current.status).toBe(200);
    const extra = after ? await after(page) : undefined;
    return {
      office: { owner: ready.owner, officeName, officeId: current.body.officeId },
      extra,
    };
  } finally {
    await context.close();
  }
}

/** Opens a fresh browser context and logs the member in through the email login screen. */
export async function loginAs(
  browser: Browser,
  email: string,
  expected: RegExp = /\/(home|billing)$/,
): Promise<{ context: BrowserContext; page: Page }> {
  const opened = await openPublicPage(browser);
  try {
    await loginViaUi(opened.page, email, expected);
  } catch {
    // Under memory pressure the FE gives up on a slow login ("요청이 오래 걸리고 있습니다") although
    // the backend finished it. Log it and continue only when the session really exists.
    const context = await pageApi(opened.page, "GET", "/api/auth/context");
    console.warn(`slow login for ${email}: auth/context=${context.status}`);
    if (context.status !== 200) {
      await loginViaUi(opened.page, email, expected);
      return opened;
    }
    await opened.page.goto("/login");
    await expect(opened.page).toHaveURL(expected);
  }
  return opened;
}

/** Saves a screenshot to E2E_EVIDENCE_DIR when it is set, otherwise into the test output. */
export async function captureEvidence(page: Page, name: string) {
  const dir = process.env.E2E_EVIDENCE_DIR;
  const path = dir ? join(dir, name) : test.info().outputPath(name);
  mkdirSync(dirname(path), { recursive: true });
  await page.screenshot({ path, fullPage: true });
}

export function apiPath(response: { url(): string }): string {
  return new URL(response.url()).pathname;
}

/**
 * Ends every stored session of one user directly in the isolated Redis (Spring Session indexed
 * repository). Only runs when E2E_REDIS_CONTAINER and E2E_REDIS_DB point at the local test stack.
 */
export function redisConfigured(): boolean {
  return Boolean(process.env.E2E_REDIS_CONTAINER && process.env.E2E_REDIS_DB);
}

function redis(...args: string[]): string {
  const container = process.env.E2E_REDIS_CONTAINER ?? "";
  const db = process.env.E2E_REDIS_DB ?? "";
  if (!container || !db) throw new Error("E2E_REDIS_CONTAINER and E2E_REDIS_DB are required");
  return execFileSync("docker", ["exec", container, "redis-cli", "-n", db, ...args], {
    encoding: "utf-8",
  });
}

export function expireMemberSessions(userId: number): string[] {
  const index = `sairo:session:index:org.springframework.session.FindByIndexNameSessionRepository.PRINCIPAL_NAME_INDEX_NAME:${userId}`;
  // Set members are JDK-serialized strings, so take the session UUID out of each entry.
  const ids = [
    ...new Set(
      redis("SMEMBERS", index).match(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
      ) ?? [],
    ),
  ];
  for (const id of ids) {
    redis("DEL", `sairo:session:sessions:${id}`, `sairo:session:sessions:expires:${id}`);
  }
  return ids;
}
