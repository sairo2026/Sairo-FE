import { describe, expect, it, vi } from "vitest";
import { checkProductionBuild } from "./production-build-gate.mjs";
import { agreeOnTime, decide, remainingInWindow } from "./production-window.mjs";

const at = (iso) => Date.parse(iso);
const exact = (iso) => agreeOnTime(at(iso), [at(iso), at(iso)]);

describe("운영 변경 허용 시간", () => {
  it.each([
    ["23:59:59는 거절", "2026-12-29T23:59:59+09:00", false],
    ["00:00:00은 허용", "2026-12-30T00:00:00+09:00", true],
    ["06:30:00은 되돌릴 시간이 딱 남아 허용", "2026-12-30T06:30:00+09:00", true],
    ["06:30:01은 시간이 부족해 거절", "2026-12-30T06:30:01+09:00", false],
    ["06:59:59는 시간이 부족해 거절", "2026-12-30T06:59:59+09:00", false],
    ["07:00:00은 거절", "2026-12-30T07:00:00+09:00", false],
    ["낮은 거절", "2026-12-30T16:09:43+09:00", false],
    ["해가 바뀌는 자정은 허용", "2027-01-01T00:00:00+09:00", true],
    ["해가 바뀌기 직전은 거절", "2026-12-31T23:59:59+09:00", false],
    ["달이 바뀌는 자정은 허용", "2027-02-01T00:00:00+09:00", true],
    ["UTC 전날 15:00은 한국 자정이라 허용", "2026-12-29T15:00:00Z", true],
    ["UTC 전날 22:00은 한국 07:00이라 거절", "2026-12-29T22:00:00Z", false],
  ])("%s", (_, iso, allowed) => {
    expect(decide(exact(iso)).allowed).toBe(allowed);
  });

  it("07:00 1밀리초 전까지만 창 안이다", () => {
    expect(remainingInWindow(at("2026-12-30T06:59:59.999+09:00"))).toBe(1);
    expect(remainingInWindow(at("2026-12-30T07:00:00.000+09:00"))).toBe(0);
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

  it("미리보기와 로컬 빌드는 바깥 시계를 읽지 않고 통과한다", async () => {
    const fetchImpl = clocks(noon);
    for (const env of [{}, { VERCEL_ENV: "preview" }]) {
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
