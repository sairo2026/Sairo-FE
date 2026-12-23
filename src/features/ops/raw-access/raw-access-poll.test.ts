import { describe, expect, it } from "vitest";
import { ApiError } from "@/shared/api/api-error";
import { rawAccessPollInterval } from "./raw-access-api";
import type { RawAccessDetail } from "./raw-access-model";

const NOW = 1_800_000_000_000;

function detail(overrides: Partial<RawAccessDetail> = {}): RawAccessDetail {
  return {
    requestType: "RAW_VIEW",
    grant: { expiresAt: new Date(NOW + 600_000).toISOString() },
    ...overrides,
  } as unknown as RawAccessDetail;
}

const waiting = new ApiError(503, { code: "X", message: "m", retryAfterSeconds: 120 });

describe("rawAccessPollInterval", () => {
  it("활성 원문 열람은 30초마다 다시 확인한다", () => {
    expect(rawAccessPollInterval({ data: detail(), error: null, errorUpdatedAt: 0 }, NOW)).toBe(
      30_000,
    );
  });

  it("서버가 기다리라고 한 동안에는 남은 시간 뒤로 예약해 대기가 끝나면 폴링이 이어진다", () => {
    const state = { data: detail(), error: waiting, errorUpdatedAt: NOW - 20_000 };
    expect(rawAccessPollInterval(state, NOW)).toBe(100_000);
    expect(rawAccessPollInterval(state, NOW + 100_000)).toBe(30_000);
  });

  it("폴링 대상이 아니면 멈춘다", () => {
    expect(rawAccessPollInterval({ data: undefined, error: null, errorUpdatedAt: 0 }, NOW)).toBe(
      false,
    );
    const expired = detail({ grant: { expiresAt: new Date(NOW - 1).toISOString() } } as never);
    expect(rawAccessPollInterval({ data: expired, error: null, errorUpdatedAt: 0 }, NOW)).toBe(
      false,
    );
  });
});
