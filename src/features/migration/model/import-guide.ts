export type GuideColumn = {
  header: string;
  required: boolean;
  description: string;
  example: string;
};

export type GuideTarget = "CUSTOMER" | "PROPERTY" | "CONTRACT";

export const IMPORT_GUIDE_COLUMNS: Record<GuideTarget, readonly GuideColumn[]> = {
  CUSTOMER: [
    {
      header: "고객번호",
      required: false,
      description:
        "고객마다 다른 번호입니다. 같은 번호가 다시 오면 중복으로 보고 새로 만들지 않습니다. 번호 열이 없거나 칸이 비어 있으면 사이로가 알아서 번호를 붙여 새로 등록합니다.",
      example: "C-001",
    },
    {
      header: "고객명",
      required: true,
      description: "고객 이름 또는 법인명입니다.",
      example: "김가나",
    },
    {
      header: "연락처",
      required: false,
      description: "숫자만 써도 되고 하이픈이 있어도 됩니다. 휴대전화와 일반 전화를 받습니다.",
      example: "010-1234-5678",
    },
    {
      header: "이메일",
      required: false,
      description: "name@example.com 형식입니다.",
      example: "kim@example.com",
    },
    {
      header: "메모",
      required: false,
      description:
        "참고 내용입니다. 주민등록번호·카드번호 같은 민감 번호는 쓰지 말아 주세요. 감지되면 그 줄은 가져오지 않습니다.",
      example: "전세 문의",
    },
  ],
  PROPERTY: [
    {
      header: "매물번호",
      required: false,
      description:
        "매물마다 다른 번호입니다. 같은 번호가 다시 오면 중복으로 보고 새로 만들지 않습니다. 번호 열이 없거나 칸이 비어 있으면 사이로가 알아서 번호를 붙여 새로 등록합니다.",
      example: "P-001",
    },
    {
      header: "매물명",
      required: true,
      description: "건물 또는 매물 이름입니다.",
      example: "해든빌",
    },
    {
      header: "주소",
      required: false,
      description: "도로명 또는 지번 주소입니다.",
      example: "서울 강남구 테헤란로 1",
    },
    { header: "상세주소", required: false, description: "동·호수입니다.", example: "101호" },
    {
      header: "전용면적(㎡)",
      required: false,
      description:
        "확인한 면적만 소수 둘째 자리까지 적고, 모르면 빈칸으로 둡니다. 평으로 쓰려면 열 이름에 평을 넣거나 값 뒤에 평을 붙여 주세요.",
      example: "84.5",
    },
    {
      header: "공용면적(㎡)",
      required: false,
      description: "확인된 공용면적만 소수 둘째 자리까지 적습니다. 모르면 빈칸으로 둡니다.",
      example: "16.25",
    },
    {
      header: "공급면적(㎡)",
      required: false,
      description: "확인된 공급면적만 소수 둘째 자리까지 적습니다. 모르면 빈칸으로 둡니다.",
      example: "103.45",
    },
    {
      header: "대지면적(㎡)",
      required: false,
      description: "확인된 대지면적만 소수 둘째 자리까지 적습니다. 모르면 빈칸으로 둡니다.",
      example: "216.8",
    },
    {
      header: "연면적(㎡)",
      required: false,
      description: "확인된 연면적만 소수 둘째 자리까지 적습니다. 모르면 빈칸으로 둡니다.",
      example: "556.55",
    },
    {
      header: "입주 가능일",
      required: false,
      description: "2026-03-05 형식입니다. 2026.3.5나 20260305도 읽습니다.",
      example: "2026-03-05",
    },
    {
      header: "관리비(원)",
      required: false,
      description: "숫자만 씁니다. 만원 단위로 쓰려면 열 이름에 만원을 넣어 주세요.",
      example: "50000",
    },
    {
      header: "점유상태",
      required: false,
      description: "공실, 자가, 임차인, 미상 중 하나입니다. 그 밖의 값은 미상으로 처리합니다.",
      example: "공실",
    },
  ],
  CONTRACT: [
    {
      header: "원본 계약 번호",
      required: false,
      description: "계약마다 다른 번호입니다. 없으면 비워 둡니다.",
      example: "K-001",
    },
    {
      header: "원본 매물 번호",
      required: false,
      description:
        "매물 파일에 적은 번호와 같아야 합니다. 번호가 없으면 매물 주소와 상세주소로 찾습니다.",
      example: "P-001",
    },
    {
      header: "매물 주소",
      required: false,
      description: "가져온 매물의 주소와 똑같이 적습니다.",
      example: "서울 강남구 테헤란로 1",
    },
    {
      header: "매물 상세주소",
      required: false,
      description: "주소가 같은 매물이 둘 이상이면 꼭 적어 주세요.",
      example: "101호",
    },
    {
      header: "거래유형",
      required: true,
      description: "매매, 전세, 월세 중 하나입니다. 반전세는 월세로 저장합니다.",
      example: "월세",
    },
    {
      header: "체결일",
      required: true,
      description: "2026-03-05 형식입니다.",
      example: "2026-03-05",
    },
    { header: "잔금일", required: false, description: "잔금 날짜입니다.", example: "2026-04-01" },
    {
      header: "임대 시작일",
      required: false,
      description: "전세와 월세의 시작일입니다.",
      example: "2026-04-01",
    },
    {
      header: "임대 만기일",
      required: false,
      description: "만기가 지났으면 종료 여부도 적어 주세요.",
      example: "2028-03-31",
    },
    {
      header: "매매가",
      required: false,
      description: "매매 계약의 금액입니다. 만원 단위면 열 이름에 만원을 넣어 주세요.",
      example: "",
    },
    {
      header: "보증금",
      required: false,
      description: "전세금이나 월세 보증금입니다. 숫자만 쓰면 원 단위로 읽습니다.",
      example: "10000000",
    },
    { header: "월세", required: false, description: "월세 계약의 월세입니다.", example: "700000" },
    {
      header: "종료 여부",
      required: false,
      description:
        "예 또는 아니오입니다. 만기일이나 잔금일이 지났는데 비어 있으면 저장하지 않습니다.",
      example: "아니오",
    },
    {
      header: "실제 종료일",
      required: false,
      description: "끝난 계약이면 꼭 적어 주세요. 계속되는 계약이면 비워 둡니다.",
      example: "",
    },
    {
      header: "매도인·임대인 이름",
      required: true,
      description: "파는 사람이나 빌려주는 사람입니다.",
      example: "김가나",
    },
    {
      header: "매도인·임대인 연락처",
      required: false,
      description: "맨 앞 0이 빠지지 않게 텍스트로 저장해 주세요.",
      example: "010-1234-5678",
    },
    {
      header: "매도인·임대인 원본 고객 번호",
      required: false,
      description: "고객 파일에 적은 번호와 같으면 그 고객과 잇습니다.",
      example: "C-001",
    },
    {
      header: "매수인·임차인 이름",
      required: true,
      description: "사는 사람이나 빌리는 사람입니다.",
      example: "이다라",
    },
    {
      header: "매수인·임차인 연락처",
      required: false,
      description: "맨 앞 0이 빠지지 않게 텍스트로 저장해 주세요.",
      example: "010-9876-5432",
    },
    {
      header: "매수인·임차인 원본 고객 번호",
      required: false,
      description: "고객 파일에 적은 번호와 같으면 그 고객과 잇습니다.",
      example: "C-002",
    },
    {
      header: "계약 메모",
      required: false,
      description: "2,000자까지 적을 수 있습니다. 주민등록번호 같은 민감 번호는 쓰지 말아 주세요.",
      example: "연장 협의 예정",
    },
  ],
};

const SAMPLE_ROWS: Record<GuideTarget, readonly (readonly string[])[]> = {
  CUSTOMER: [
    ["C-001", "김가나", "010-1234-5678", "kim@example.com", "전세 문의"],
    ["C-002", "이다라", "010-9876-5432", "", "매매 상담"],
    ["", "박마루", "010-5555-0000", "", "번호가 없는 줄"],
  ],
  PROPERTY: [
    [
      "P-001",
      "해든빌",
      "서울 강남구 테헤란로 1",
      "101호",
      "84.5",
      "16.25",
      "103.45",
      "",
      "",
      "2026-03-05",
      "50000",
      "공실",
    ],
    [
      "P-002",
      "서울타워",
      "서울 중구 세종대로 2",
      "502호",
      "59.9",
      "",
      "",
      "",
      "",
      "2026-04-01",
      "120000",
      "임차인",
    ],
    [
      "",
      "한강뷰",
      "서울 용산구 한강대로 3",
      "301호",
      "",
      "",
      "",
      "216.8",
      "556.55",
      "2026-05-01",
      "80000",
      "공실",
    ],
  ],
  CONTRACT: [
    [
      "K-001",
      "P-001",
      "서울 강남구 테헤란로 1",
      "101호",
      "월세",
      "2026-03-05",
      "2026-04-01",
      "2026-04-01",
      "2028-03-31",
      "",
      "10000000",
      "700000",
      "아니오",
      "",
      "김가나",
      "010-1234-5678",
      "C-001",
      "이다라",
      "010-9876-5432",
      "C-002",
      "연장 협의 예정",
    ],
  ],
};

const SAMPLE_FILE_NAME: Record<GuideTarget, string> = {
  CUSTOMER: "사이로_고객_이전_샘플.csv",
  PROPERTY: "사이로_매물_이전_샘플.csv",
  CONTRACT: "사이로_계약_이전_샘플.csv",
};

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** 엑셀에서 한글이 깨지지 않도록 앞에 BOM을 붙인 UTF-8 샘플 CSV 내용. */
export function sampleCsv(target: GuideTarget): string {
  const header = IMPORT_GUIDE_COLUMNS[target].map((column) => column.header);
  const lines = [header, ...SAMPLE_ROWS[target]].map((row) => row.map(csvCell).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}

export function sampleCsvHref(target: GuideTarget): string {
  return `data:text/csv;charset=utf-8,${encodeURIComponent(sampleCsv(target))}`;
}

export function sampleFileName(target: GuideTarget): string {
  return SAMPLE_FILE_NAME[target];
}
