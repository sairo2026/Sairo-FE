import { expect } from "@playwright/test";

/** 건수 응답 {totalElements, capped, countedAt?}을 정확히 확인한다. countedAt은 서버가 센 시각(ISO-8601)이다. */
export function expectCountBody(body: unknown, totalElements: number, capped: boolean) {
  const { countedAt, ...rest } = body as { countedAt?: unknown };
  expect(rest).toEqual({ totalElements, capped });
  if (countedAt !== undefined) {
    expect(countedAt).toEqual(
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/),
    );
  }
}
