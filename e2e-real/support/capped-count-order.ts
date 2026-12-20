import { expect } from "./test";
import { sqlRows } from "./tenancy-db";
import type { ListKind } from "./capped-count";

// 열 별칭은 sqlRows가 바깥에서 쓰는 서브쿼리 별칭(t)과 겹치지 않게 ts로 둔다(겹치면 행이 아니라 값만 모인다).
type TimeRow = { id: number; ts: string };

/**
 * 시간 정렬(createdAt·updatedAt)의 계약 대조: cursor와 쪽 번호 응답이 같은 순서를 공유하는 오류를 잡기 위해
 * DB에서 직접 값을 읽어, 응답 순서가 "정렬 키 방향, 같은 값이면 id 내림차순"인지 이웃한 항목끼리 확인한다.
 * 이름 정렬은 DB 정렬 규칙과 달라질 수 있어 이 대조에서 뺀다. 실패 메시지에는 위치와 건수만 담는다.
 */
export function expectTimeOrdered(
  kind: ListKind,
  column: "created_at" | "updated_at",
  descending: boolean,
  orderedIds: string[],
  label: string,
) {
  const table = kind === "customers" ? "customer" : "property";
  const ids = orderedIds.map((id) => {
    expect(/^\d+$/.test(id), `${label}: 항목 번호 형식`).toBe(true);
    return id;
  });
  const rows = sqlRows<TimeRow>(
    `SELECT id, to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS ts FROM ${table} WHERE id IN (${ids.join(",")})`,
  );
  const byId = new Map(rows.map((row) => [String(row.id), row.ts]));
  expect(byId.size, `${label}: DB에서 찾은 항목 수`).toBe(new Set(ids).size);
  let ties = 0;
  let broken = 0;
  let first = -1;
  for (let i = 1; i < ids.length; i += 1) {
    const prev = byId.get(ids[i - 1] ?? "") ?? "";
    const next = byId.get(ids[i] ?? "") ?? "";
    let ok: boolean;
    if (prev === next) {
      ties += 1;
      ok = Number(ids[i - 1]) > Number(ids[i]);
    } else {
      ok = descending ? prev > next : prev < next;
    }
    if (!ok) {
      broken += 1;
      if (first < 0) first = i;
    }
  }
  expect(
    broken,
    `${label}: 정렬 계약 위반 ${broken}건(첫 위치 ${first}, 항목 ${ids.length}건)`,
  ).toBe(0);
  return { items: ids.length, ties };
}
