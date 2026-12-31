import headers from "./workbook.json";

// 전체 회수본의 열 순서만 연결한다. 항목 이름은 입력 양식과 한 곳에서 관리한다.
const fields = {
  customer: ["id", "name", "is_corporation", "phone", "secondary_phone", "email", "memo"],
  property: [
    "id",
    "name",
    "address",
    "address_detail",
    "exclusive_area_sqm",
    "common_area_sqm",
    "supply_area_sqm",
    "land_area_sqm",
    "gross_floor_area_sqm",
    "move_in_date",
    "move_in_negotiable",
    "maintenance_fee_amount",
    "maintenance_fee_items",
    "occupancy_status",
    "description",
    "memo",
  ],
};
type Kind = keyof typeof fields;
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("형식 오류");
  return value as Record<string, unknown>;
}
function count(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("집계 오류");
  return value;
}

function summary(
  kind: Kind,
  rows: Record<string, unknown>,
  stats: Record<string, unknown>,
  known: Set<string>,
) {
  const label = kind === "customer" ? "고객" : "매물";
  const get = (key: string) => {
    const name = kind + "." + key;
    known.add(name);
    return Object.hasOwn(stats, name) ? count(stats[name]) : 0;
  };
  const read = get("read");
  const written = get("written");
  const excluded = [
    { label: "보관", value: get("excluded.archived") },
    { label: "이름 누락", value: get("excluded.nameMissing") },
    ...(kind === "property"
      ? [{ label: "입주협의와 날짜 동시 입력", value: get("excluded.conflictingMoveIn") }]
      : []),
  ];
  const columns = fields[kind].map((field, index) => {
    const title = headers[label][index];
    const present = get("present." + field);
    if (
      !title ||
      present > written ||
      ((field === "name" || field === "id") && present !== written)
    )
      throw new Error("열 불일치");
    excluded.push({ label: title + " 셀 오류", value: get("excluded.invalidCell." + field) });
    return { title, present };
  });
  const skipped = excluded.reduce((total, item) => total + item.value, 0);
  if (count(rows["data/" + kind + ".csv"]) !== read || count(written + skipped) !== read)
    throw new Error("행 불일치");
  return {
    label,
    read,
    written,
    skipped,
    columns,
    reasons: excluded.filter((item) => item.value > 0),
  };
}

const extendedBooks = [
  ["PROPERTY", "reimport-v2/property", "확장 매물", "data/property.csv"],
  ["CONTRACT", "reimport-v2/contract", "계약", "data/contract.csv"],
  ["CONTACTS", "reference-v2/contacts", "소유·점유 대조", "data/property_owner_occupant.csv"],
  ["SOURCE_IDS", "reference-v2/source-ids", "원본 번호 대조", null],
] as const;

// V2는 기록한 행이 없는 종류에 파일을 만들지 않는다. 기존 양식은 빈 한 권도 허용한다.
function extendedSummary(manifest: Record<string, unknown>, rows: Record<string, unknown>) {
  const files = new Set(
    Object.keys(rows).filter(
      (key) => key.startsWith("reimport-v2/") || key.startsWith("reference-v2/"),
    ),
  );
  if (!Object.hasOwn(manifest, "workbooksV2") && files.size === 0) return null;
  const stats = object(object(manifest.workbooksV2).counts);
  if (Object.keys(stats).length !== extendedBooks.length) throw new Error("확장 집계 불일치");
  const result = extendedBooks.map(([kind, prefix, label, source]) => {
    const item = object(stats[kind]);
    const read = count(item.read);
    const written = count(item.written);
    const normalized = count(item.normalized);
    const excluded = count(item.excluded);
    const unsupported = count(item.unsupported);
    const failed = count(item.failed);
    if (
      (source && read !== count(rows[source])) ||
      read !== count(written + excluded + unsupported + failed) ||
      normalized > written
    )
      throw new Error("확장 행 수 불일치");
    let volumes = 0,
      total = 0;
    for (let n = 1; files.size > 0; n++) {
      const path = prefix + "-" + n + ".xlsx";
      if (!files.delete(path)) break;
      const size = count(rows[path]);
      if (size === 0 || size > 5000) throw new Error("확장 분권 오류");
      total = count(total + size);
      volumes++;
    }
    if (total !== written) throw new Error("확장 분권 합계 불일치");
    return { label, volumes, written, normalized, excluded, unsupported, failed };
  });
  if (files.size) throw new Error("확장 분권 불일치");
  return result;
}

// 파일에서 온 이름·경로·설명·식별자는 결과에 담지 않는다.
export function returnReport(raw: unknown, exportId: number) {
  const manifest = object(raw);
  if (manifest.scope !== "FULL" || manifest.exportId !== exportId || count(exportId) === 0)
    throw new Error("대상 불일치");
  const rows = object(manifest.rowCounts);
  const attachments = object(manifest.attachmentSummary);
  const included = count(attachments.included);
  const missing = count(attachments.missing);
  if (!Array.isArray(manifest.attachments) || manifest.attachments.length !== included + missing)
    throw new Error("첨부 수 불일치");
  let found = 0;
  for (const item of manifest.attachments) {
    const entry = object(item);
    if (typeof entry.included !== "boolean") throw new Error("첨부 상태 오류");
    if (entry.included) found++;
  }
  if (found !== included) throw new Error("첨부 상태 불일치");
  const books = Object.keys(rows).filter((key) => key.startsWith("reimport/"));
  const customers = count(rows["data/customer.csv"]);
  const properties = count(rows["data/property.csv"]);
  const extended = extendedSummary(manifest, rows);
  if (extended && books.length === 0) throw new Error("고객 양식 누락");
  const base = { included, missing, customers, properties, extended };
  if (!Object.hasOwn(manifest, "standardWorkbooks") && books.length === 0)
    return { ...base, volumes: 0, sheets: null };
  const stats = object(object(manifest.standardWorkbooks).counts);
  const known = new Set<string>();
  const sheets = [summary("customer", rows, stats, known), summary("property", rows, stats, known)];
  if (Object.keys(stats).some((key) => !known.has(key))) throw new Error("지원하지 않는 집계");
  let sum = 0;
  for (let n = 1; n <= books.length; n++) {
    const size = count(rows["reimport/SAIRO-" + n + ".xlsx"]);
    if (size > 5000) throw new Error("분권 행 수 초과");
    if (size === 0 && books.length > 1) throw new Error("빈 분권");
    sum = count(sum + size);
  }
  if (books.length === 0 || count(sheets.reduce((n, s) => n + s.written, 0)) !== sum)
    throw new Error("엑셀 행 수 불일치");
  return { ...base, volumes: books.length, sheets };
}
