import { buildXlsx, type XlsxCell } from "./tabular-files";

/**
 * 자료 이전 실제 BE 시험이 올리는 합성 파일. 모두 메모리에서 만들고 실제 고객 자료는 쓰지 않는다.
 * 이름·번호에 숫자 덩어리를 넣지 않는다(서버가 주민번호·계좌로 보고 값을 가린다). 구분 표식은 숫자를 글자로 바꾼 것만 쓴다.
 */

/** base36 표식의 숫자를 글자로 바꾼다. 이름·번호에 숫자가 연달아 붙어 민감 정보로 읽히는 일을 막는다. */
export function lettersOnly(stamp: string): string {
  return stamp.replace(/\d/g, (digit) => "ghijklmnop"[Number(digit)] ?? "q");
}

export const EMAIL_MESSAGE = "이메일 형식이 올바르지 않습니다.";
export const EMAIL_FIX = "name@example.com 형식으로 고쳐 주세요.";
export const PHONE_MESSAGE = "전화번호 형식이 올바르지 않습니다.";
export const PHONE_FIX = "010-1234-5678 형식의 번호로 고쳐 주세요.";

export const SHEETS_HEADERS = ["고객번호", "고객명", "연락처", "이메일", "고객메모"] as const;

export type SheetsCustomer = {
  /** 파일의 줄 번호(제목 줄이 1). 따옴표 안의 줄바꿈이 있어도 레코드 번호를 따른다. */
  fileRow: number;
  sourceId: string;
  name: string;
  phone: string;
  email: string;
  memo: string;
};

/**
 * 구글 시트가 내보내는 CSV와 같은 모양: BOM 없음, 줄 끝 LF, 따옴표 안의 쉼표·줄바꿈·"" 이스케이프.
 * 성공 3줄(2·6·7행)과 실패 3줄(3·4·5행)을 섞는다. 실패 원인은 줄마다 다르다.
 */
export function googleSheetsCustomers(tag: string): { csv: Buffer; rows: SheetsCustomer[] } {
  const row = (
    fileRow: number,
    order: string,
    phone: string,
    email: string,
    memo: string,
  ): SheetsCustomer => ({
    fileRow,
    sourceId: `GS-${tag}-${order}`,
    name: `구글시트고객${order}${tag}`,
    phone,
    email,
    memo,
  });
  const rows = [
    row(2, "가", "010-3100-1001", `gs${tag}a@example.com`, '첫 줄, 쉼표 포함\n둘째 줄 "따옴표"'),
    row(3, "나", "010-3100-1002", "형식오류", '줄바꿈\n포함, "인용"'),
    row(4, "다", "전화없음", `gs${tag}c@example.com`, ""),
    row(5, "라", "연락불가", "형식오류", ""),
    row(6, "마", "010-3100-1005", `gs${tag}e@example.com`, "간단 메모"),
    row(7, "바", "010-3100-1006", "", ""),
  ];
  const cell = (value: string) =>
    /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  const lines = [
    SHEETS_HEADERS.join(","),
    ...rows.map((r) => [r.sourceId, r.name, r.phone, r.email, r.memo].map(cell).join(",")),
  ];
  return { csv: Buffer.from(`${lines.join("\n")}\n`, "utf-8"), rows };
}

export const XLSX_HEADERS = ["고객번호", "손님표기", "휴대폰", "이메일", "참고"] as const;
export const XLSX_DATA_SHEET = "고객목록";
/** 엑셀이 숫자로 저장해 앞자리 0이 사라진 010-3200-2003. */
export const XLSX_NUMERIC_PHONE = "1032002003";

export type XlsxCustomer = {
  fileRow: number;
  sourceId: string;
  name: string;
  /** 파일에 적힌 연락처. 마지막 줄은 앞자리 0이 사라진 숫자 칸이라 '1032002003'이다. */
  phone: string;
  email: string;
  note: string;
};

/**
 * 구글 시트·엑셀이 내보내는 xlsx: 공유 문자열, 안내 시트가 앞에 있는 두 시트 통합 문서.
 * 휴대폰 열의 마지막 줄은 앞자리 0이 사라진 숫자 칸(엑셀이 숫자로 저장한 010 번호)이다.
 * 참고 열의 첫 줄은 수식 칸이다. 식이 아니라 계산된 값이 저장되어야 한다.
 * '손님표기' 열은 서버가 알아보지 못하므로 직접 고객명에 연결해야 한다.
 */
export function googleSheetsXlsx(tag: string): { xlsx: Buffer; rows: XlsxCustomer[] } {
  const rows: XlsxCustomer[] = [
    {
      fileRow: 2,
      sourceId: `XL-${tag}-가`,
      name: `엑셀이전고객가${tag}`,
      phone: "010-3200-2001",
      email: `xl${tag}a@example.com`,
      note: "구글 시트 참고 가",
    },
    {
      fileRow: 3,
      sourceId: `XL-${tag}-나`,
      name: `엑셀이전고객나${tag}`,
      phone: "010-3200-2002",
      email: "",
      note: "구글 시트 참고 나",
    },
    {
      fileRow: 4,
      sourceId: `XL-${tag}-다`,
      name: `엑셀이전고객다${tag}`,
      phone: XLSX_NUMERIC_PHONE,
      email: `xl${tag}c@example.com`,
      note: "구글 시트 참고 다",
    },
  ];
  const phones: XlsxCell[] = rows.map((r) =>
    r.phone === XLSX_NUMERIC_PHONE ? Number(r.phone) : r.phone,
  );
  const data: XlsxCell[][] = [
    [...XLSX_HEADERS],
    ...rows.map((r, index) => [
      r.sourceId,
      r.name,
      phones[index] ?? null,
      r.email || null,
      index === 0 ? { formula: '"구글 시트 "&"참고 가"', value: r.note } : r.note,
    ]),
  ];
  const xlsx = buildXlsx([
    {
      name: "안내",
      rows: [["이 시트는 안내입니다."], ["고객 자료는 다음 시트에 있습니다."]],
    },
    { name: XLSX_DATA_SHEET, rows: data },
  ]);
  return { xlsx, rows };
}

/** 한글 엑셀의 'CSV(쉼표로 분리)' 저장 형식(CP949)으로 인코딩한 CSV. 글자는 미리 인코딩한 바이트다. */
export const CP949_CSV: { bytes: Buffer; names: [string, string] } = {
  // "고객번호,고객명,연락처\r\nCP-A,김한글,010-3000-4000\r\nCP-B,이엑셀,010-3000-4001\r\n"
  bytes: Buffer.from(
    "b0edb0b4b9f8c8a32cb0edb0b4b8ed2cbfacb6f4c3b30d0a43502d412cb1e8c7d1b1db2c3031302d333030302d343030300d0a43502d422cc0ccbfa2bcbf2c3031302d333030302d343030310d0a",
    "hex",
  ),
  names: ["김한글", "이엑셀"],
};

/** 행 수 한도(1만 행)를 맞추거나 넘기는 CSV. 줄마다 서로 다른 고객이다. */
export function bulkCsv(dataRows: number, tag: string): Buffer {
  const lines = ["고객번호,고객명"];
  for (let i = 1; i <= dataRows; i += 1) lines.push(`B-${tag}-${i},대량${tag}${i}`);
  return Buffer.from(`${lines.join("\r\n")}\r\n`, "utf-8");
}

/** 열 수 한도(100열)를 맞추거나 넘기는 CSV. */
export function wideCsv(columns: number): Buffer {
  const header = Array.from({ length: columns }, (_, i) => `열${i + 1}`).join(",");
  const body = Array.from({ length: columns }, (_, i) => `값${i + 1}`).join(",");
  return Buffer.from(`${header}\r\n${body}\r\n`, "utf-8");
}

/** 시트 수 한도(50개)를 넘기는 xlsx. */
export function manySheetsXlsx(sheets: number): Buffer {
  return buildXlsx(
    Array.from({ length: sheets }, (_, i) => ({
      name: `시트${i + 1}`,
      rows: [
        ["고객번호", "고객명"],
        [`S-${i + 1}`, `시트고객${i + 1}`],
      ],
    })),
  );
}
