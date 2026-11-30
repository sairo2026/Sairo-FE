import { execFileSync } from "node:child_process";

/**
 * Access to the isolated E2E database and Redis containers (read-only except sqlExec).
 * Only used when E2E_DB_CONTAINER/E2E_DB_NAME (and E2E_REDIS_CONTAINER/E2E_REDIS_DB) point at a
 * local throwaway stack; the tenancy matrix is skipped otherwise.
 */
export const DB_CONTAINER = process.env.E2E_DB_CONTAINER ?? "";
export const DB_NAME = process.env.E2E_DB_NAME ?? "";
export const REDIS_CONTAINER = process.env.E2E_REDIS_CONTAINER ?? "";
export const REDIS_DB = process.env.E2E_REDIS_DB ?? "";

export function dbConfigured(): boolean {
  return Boolean(DB_CONTAINER && DB_NAME);
}

function pgUser(): string {
  return execFileSync("docker", ["exec", DB_CONTAINER, "sh", "-c", "echo $POSTGRES_USER"], {
    encoding: "utf-8",
  }).trim();
}

let cachedUser = "";

export function sqlRows<T = Record<string, unknown>>(sql: string): T[] {
  if (!dbConfigured()) throw new Error("E2E_DB_CONTAINER and E2E_DB_NAME are required");
  cachedUser ||= pgUser();
  const out = execFileSync(
    "docker",
    [
      "exec",
      "-i",
      DB_CONTAINER,
      "psql",
      "-U",
      cachedUser,
      "-d",
      DB_NAME,
      "-tA",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      `SELECT coalesce(json_agg(t), '[]') FROM (${sql}) t`,
    ],
    { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(out.trim() || "[]") as T[];
}

/**
 * One write statement on the throwaway database. Only the tenancy seed uses it, for a row that the
 * API can create only after real time has passed (an approver's review of a finished visit).
 */
export function sqlExec(sql: string): string {
  if (!dbConfigured()) throw new Error("E2E_DB_CONTAINER and E2E_DB_NAME are required");
  cachedUser ||= pgUser();
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      DB_CONTAINER,
      "psql",
      "-U",
      cachedUser,
      "-d",
      DB_NAME,
      "-tA",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      sql,
    ],
    { encoding: "utf-8" },
  ).trim();
}

export function sqlValue(sql: string): string | null {
  const rows = sqlRows<Record<string, unknown>>(sql);
  const first = rows[0];
  if (!first) return null;
  const value = Object.values(first)[0];
  return value === null || value === undefined ? null : String(value);
}

export function redis(...args: string[]): string {
  if (!REDIS_CONTAINER || !REDIS_DB)
    throw new Error("E2E_REDIS_CONTAINER and E2E_REDIS_DB are required");
  return execFileSync("docker", ["exec", REDIS_CONTAINER, "redis-cli", "-n", REDIS_DB, ...args], {
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** Digest of every row an office owns in tables that carry office_id, plus key child tables. */
export function officeDigest(officeId: number): Record<string, string> {
  const tables = sqlRows<{ table_name: string }>(
    "select table_name from information_schema.columns where table_schema='public' and column_name='office_id' order by 1",
  ).map((row) => row.table_name);
  const parts = tables.map(
    (table) =>
      `select '${table}' t, count(*) n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from ${table} x where office_id = ${officeId}`,
  );
  const children: Record<string, string> = {
    office: `select 'office' t, count(*) n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from office x where id = ${officeId}`,
    contract_party: `select 'contract_party' t, count(*) n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from contract_party x where contract_id in (select id from contract where office_id = ${officeId})`,
    property_access_approval: `select 'property_access_approval' t, count(*) n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from property_access_approval x where property_id in (select id from property where office_id = ${officeId})`,
    visit_request: `select 'visit_request' t, count(*) n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from visit_request x where coordination_id in (select id from visit_coordination where office_id = ${officeId})`,
    customer_demand_condition: `select 'customer_demand_condition' t, count(*) n, md5(coalesce(string_agg(x::text, '|' order by x::text), '')) h from customer_demand_condition x where customer_id in (select id from customer where office_id = ${officeId})`,
  };
  const rows = sqlRows<{ t: string; n: number; h: string }>(
    [...parts, ...Object.values(children)].join(" union all "),
  );
  return Object.fromEntries(rows.map((row) => [row.t, `${row.n}:${row.h}`]));
}
