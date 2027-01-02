import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { CLOCKS, checkProductionBuild } from "./production-build-gate.mjs";
import {
  SWITCH_REQUIRED_MS,
  agreeOnTime,
  decide,
  remainingInWindow,
} from "./production-window.mjs";

const at = (iso) => Date.parse(iso);
const exact = (iso) => agreeOnTime(at(iso), [at(iso), at(iso)]);

const SHORT = "창이 닫히기 전에 확인하고 되돌릴 시간이 부족합니다.";
const CLOSED = "운영 변경은 한국시간 00:00 이상 08:00 미만에만 합니다.";
const OPEN = "허용 시간입니다.";

describe("운영 변경 허용 시간", () => {
  it.each([
    ["23:59:59는 거절", "2026-12-29T23:59:59+09:00", CLOSED],
    ["00:00:00은 허용", "2026-12-30T00:00:00+09:00", OPEN],
    ["07:15:00.000은 필요한 45분이 딱 남아 허용", "2026-12-30T07:15:00.000+09:00", OPEN],
    ["07:15:00.001은 시간이 부족해 거절", "2026-12-30T07:15:00.001+09:00", SHORT],
    ["07:59:59는 시간이 부족해 거절", "2026-12-30T07:59:59+09:00", SHORT],
    ["08:00:00은 거절", "2026-12-30T08:00:00+09:00", CLOSED],
    ["낮은 거절", "2026-12-30T16:09:43+09:00", CLOSED],
    ["해가 바뀌는 자정은 허용", "2027-01-01T00:00:00+09:00", OPEN],
    ["해가 바뀌기 직전은 거절", "2026-12-31T23:59:59+09:00", CLOSED],
    ["달이 바뀌는 자정은 허용", "2027-02-01T00:00:00+09:00", OPEN],
    ["UTC 전날 15:00은 한국 자정이라 허용", "2026-12-29T15:00:00Z", OPEN],
    ["UTC 전날 23:00은 한국 08:00이라 거절", "2026-12-29T23:00:00Z", CLOSED],
  ])("%s", (_, iso, reason) => {
    expect(decide(exact(iso))).toEqual({ allowed: reason === OPEN, reason });
  });

  it("빌드를 마친 뒤에는 관찰, 복구, 여유 35분이 남아 있어야 운영 주소를 바꾼다", () => {
    const after = (iso) => decide(exact(iso), SWITCH_REQUIRED_MS);
    expect(after("2026-12-30T07:25:00.000+09:00").reason).toBe(OPEN);
    expect(after("2026-12-30T07:25:00.001+09:00").reason).toBe(SHORT);
    expect(after("2026-12-30T08:01:00+09:00").reason).toBe(CLOSED);
  });

  it("바깥 시계 하나라도 마감을 넘겼으면 거절한다", () => {
    const deadline = at("2026-12-30T07:15:00+09:00");
    expect(decide(agreeOnTime(deadline, [deadline, deadline + 1000])).reason).toBe(SHORT);
  });

  it("08:00 1밀리초 전까지만 창 안이다", () => {
    expect(remainingInWindow(at("2026-12-30T07:59:59.999+09:00"))).toBe(1);
    expect(remainingInWindow(at("2026-12-30T08:00:00.000+09:00"))).toBe(0);
  });

  it("시계 하나라도 창 밖을 가리키면 자정 직후라도 거절한다", () => {
    const midnight = at("2026-12-30T00:00:00+09:00");
    expect(decide(agreeOnTime(midnight, [midnight - 1000, midnight])).allowed).toBe(false);
  });

  it("바깥 시계를 읽지 못하거나 차이가 크면 거절한다", () => {
    const now = at("2026-12-30T02:00:00+09:00");
    expect(decide(agreeOnTime(now, [now])).allowed).toBe(false);
    expect(decide(agreeOnTime(now, [now, Number.NaN])).allowed).toBe(false);
    expect(decide(agreeOnTime(Number.NaN, [now, now])).allowed).toBe(false);
    expect(decide(agreeOnTime(now, [now, now + 60_000])).allowed).toBe(true);
    expect(decide(agreeOnTime(now, [now, now + 60_001])).allowed).toBe(false);
  });
});

describe("Vercel 운영 빌드 검사", () => {
  const production = {
    VERCEL_ENV: "production",
    VERCEL_GIT_COMMIT_REF: "main",
    VERCEL_GIT_COMMIT_SHA: "a".repeat(40),
  };
  const night = at("2026-12-30T02:00:00+09:00");
  const noon = at("2026-12-30T12:00:00+09:00");
  const clocks = (ms) =>
    vi.fn(async () => new Response(null, { headers: { date: new Date(ms).toUTCString() } }));

  it("시작할 때 통과했어도 빌드가 길어져 창이 닫히면 마친 뒤 거절한다", async () => {
    const run = (iso, afterBuild) =>
      checkProductionBuild({
        afterBuild,
        env: production,
        fetchImpl: clocks(at(iso)),
        now: () => at(iso),
      });
    expect((await run("2026-12-30T07:14:00+09:00", false)).allowed).toBe(true);
    expect((await run("2026-12-30T07:24:00+09:00", true)).allowed).toBe(true);
    expect((await run("2026-12-30T08:01:00+09:00", true)).allowed).toBe(false);
  });

  it.each([
    { NEXT_PUBLIC_VERCEL_ENV: "preview" },
    { VERCEL_TARGET_ENV: "staging" },
    { VERCEL_TARGET_ENV: "" },
    { NEXT_PUBLIC_VERCEL_ENV: "" },
    { VERCEL_ENV: "preview", VERCEL_TARGET_ENV: "production" },
    { VERCEL_ENV: "development", NEXT_PUBLIC_VERCEL_ENV: "production" },
  ])("운영 빌드 표시가 서로 다르면 시각 조회 전 거절한다 %j", async (extra) => {
    const fetchImpl = clocks(night);
    for (const afterBuild of [false, true]) {
      const result = await checkProductionBuild({
        env: { ...production, ...extra },
        afterBuild,
        fetchImpl,
        now: () => night,
      });
      expect(result.allowed).toBe(false);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("배포 표시가 모두 운영이면 시작과 종료 때 각각 시간을 검사한다", async () => {
    const fetchImpl = clocks(night);
    const env = {
      ...production,
      NEXT_PUBLIC_VERCEL_ENV: "production",
      VERCEL_TARGET_ENV: "production",
    };
    for (const afterBuild of [false, true]) {
      expect(
        (await checkProductionBuild({ env, afterBuild, fetchImpl, now: () => night })).allowed,
      ).toBe(true);
    }
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("환경을 알 수 없으면 밤에도 거절한다", async () => {
    const unknown = [
      {},
      { VERCEL: "" },
      { VERCEL: "1" },
      { VERCEL: "1", VERCEL_ENV: "" },
      { VERCEL_ENV: "" },
      { VERCEL_ENV: "Production" },
      { VERCEL_ENV: "staging" },
    ];
    for (const env of unknown) {
      const result = await checkProductionBuild({
        env: { ...production, VERCEL_ENV: undefined, ...env },
        fetchImpl: clocks(night),
        now: () => night,
      });
      expect(result.allowed).toBe(false);
    }
  });

  it("서로 다른 두 바깥 시계를 읽고 하나만 실패해도 거절한다", async () => {
    const urls = [];
    const fetchImpl = async (url) => {
      urls.push(url);
      if (url === CLOCKS[1]) throw new Error("offline");
      return new Response(null, { headers: { date: new Date(night).toUTCString() } });
    };
    const result = await checkProductionBuild({ env: production, fetchImpl, now: () => night });
    expect(result.allowed).toBe(false);
    expect(new Set(urls).size).toBe(2);
  });

  it("거절하면 명령이 실패해 뒤에 이어지는 빌드가 실행되지 않는다", () => {
    const script = fileURLToPath(new URL("./production-build-gate.mjs", import.meta.url));
    const run = (vercelEnv) =>
      spawnSync(process.execPath, [script], {
        env: { ...process.env, VERCEL: "1", VERCEL_ENV: vercelEnv },
      }).status;
    expect(run("staging")).toBe(1);
    expect(run("preview")).toBe(0);
    const { buildCommand } = JSON.parse(
      readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"),
    );
    expect(buildCommand.split(" && ")).toEqual([
      "node scripts/release/production-build-gate.mjs",
      "npm run build",
      "node scripts/release/production-build-gate.mjs --after-build",
    ]);
  });

  it("미리보기와 개발 빌드는 바깥 시계를 읽지 않고 통과한다", async () => {
    const fetchImpl = clocks(noon);
    for (const env of [{ VERCEL_ENV: "development" }, { VERCEL_ENV: "preview" }]) {
      expect((await checkProductionBuild({ env, fetchImpl, now: () => noon })).allowed).toBe(true);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("운영 빌드는 밤에만 통과한다", async () => {
    const run = (ms) =>
      checkProductionBuild({ env: production, fetchImpl: clocks(ms), now: () => ms });
    expect((await run(night)).allowed).toBe(true);
    expect((await run(noon)).allowed).toBe(false);
  });

  it("실행 환경의 시계만 밤으로 바꿔도 통과하지 못한다", async () => {
    const result = await checkProductionBuild({
      env: production,
      fetchImpl: clocks(noon),
      now: () => night,
    });
    expect(result.allowed).toBe(false);
  });

  it("바깥 시계가 응답하지 않거나 날짜를 주지 않으면 거절한다", async () => {
    const offline = vi.fn().mockRejectedValue(new Error("offline"));
    const noDate = vi.fn(async () => new Response(null));
    for (const fetchImpl of [offline, noDate]) {
      const result = await checkProductionBuild({ env: production, fetchImpl, now: () => night });
      expect(result.allowed).toBe(false);
    }
  });

  it("main이 아니거나 커밋을 알 수 없는 운영 빌드는 밤에도 거절한다", async () => {
    for (const change of [{ VERCEL_GIT_COMMIT_REF: "fix/x" }, { VERCEL_GIT_COMMIT_SHA: "" }]) {
      const env = { ...production, ...change };
      const result = await checkProductionBuild({
        env,
        fetchImpl: clocks(night),
        now: () => night,
      });
      expect(result.allowed).toBe(false);
    }
  });
});

describe("이번 출시본의 빌드 마감", () => {
  const env = {
    VERCEL_ENV: "production",
    VERCEL_GIT_COMMIT_REF: "main",
    VERCEL_GIT_COMMIT_SHA: "a".repeat(40),
  };
  function check(iso, afterBuild = false, status = 200, now = () => at(iso)) {
    return checkProductionBuild({
      env,
      afterBuild,
      now,
      fetchImpl: async () =>
        new Response(null, { status, headers: { date: new Date(iso).toUTCString() } }),
    });
  }
  it.each([
    ["2027-01-04T01:00:00+09:00", false, true],
    ["2027-01-04T08:00:00+09:00", true, false],
    ["2027-01-09T23:59:59+09:00", false, false],
    ["2027-01-10T00:00:00+09:00", false, true],
    ["2027-01-10T07:15:00+09:00", false, true],
    ["2027-01-10T07:15:01+09:00", false, false],
    ["2027-01-10T07:25:00+09:00", true, true],
    ["2027-01-10T07:59:59+09:00", true, false],
    ["2027-01-10T08:00:00+09:00", true, false],
    ["2027-01-11T00:00:00+09:00", false, false],
    ["2027-01-11T00:00:00+09:00", true, false],
    ["2027-02-01T01:00:00+09:00", true, false],
  ])("시각 %s 빌드 후 여부 %s 허용 여부 %s", async (iso, after, allowed) => {
    expect((await check(iso, after)).allowed).toBe(allowed);
  });
  it("운영 빌드 시작이 허용돼도 종료 뒤에는 자동 재시도와 수동 재실행을 거절한다", async () => {
    expect((await check("2027-01-10T01:00:00+09:00")).allowed).toBe(true);
    for (const after of [true, false, false])
      expect((await check("2027-01-11T01:00:00+09:00", after)).allowed).toBe(false);
  });
  it("시각 헤더가 남은 HTTP 오류와 실행 시계 예외도 거절한다", async () => {
    const time = "2027-01-10T02:00:00+09:00";
    for (const status of [302, 429, 503])
      expect((await check(time, false, status)).allowed).toBe(false);
    expect(
      (
        await check(time, false, 200, () => {
          throw new Error("clock");
        })
      ).allowed,
    ).toBe(false);
  });
});
