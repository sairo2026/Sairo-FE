import { expect } from "@playwright/test";

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

type CountBody = {
  totalElements?: unknown;
  capped?: unknown;
  cappedAt?: unknown;
  countedAt?: unknown;
};

/**
 * 건수 응답 {totalElements, capped, cappedAt?, countedAt?}을 정확히 확인한다.
 * countedAt은 서버가 센 시각(ISO-8601), cappedAt은 서버가 적용한 상한이며 둘 다 없어도 된다.
 * capped=true이면 totalElements는 적용된 상한과 같다.
 */
export function expectCountBody(body: unknown, totalElements: number, capped: boolean) {
  const { countedAt, cappedAt, ...rest } = body as CountBody;
  expect(rest).toEqual({ totalElements, capped });
  if (countedAt !== undefined) expect(countedAt).toEqual(expect.stringMatching(ISO_TIME));
  if (cappedAt !== undefined) {
    expect(Number.isInteger(cappedAt) && (cappedAt as number) > 0, "cappedAt은 양의 정수").toBe(
      true,
    );
    if (capped) expect(totalElements).toBe(cappedAt);
  }
}
