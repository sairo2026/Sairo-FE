/**
 * 시연 전용 '시험 자료' 목록. DOCS의 합성 시험 파일 세트(자료이전_시험파일_2026-12-24)와 같은 파일·같은 기대 결과다.
 * 모든 값은 합성이다. 기대 결과는 문서 규칙 기준이며 실제 서버에서 확인한 값이 아니다.
 */
export type DemoTestFile = {
  file: string;
  title: string;
  /** 올릴 때 고르는 자료 종류. */
  target: "고객" | "매물" | "계약";
  rows: number;
  expected: string;
  how: string;
  /** 시험 순서상 먼저 이전해야 하는 파일. */
  after?: string;
  /** 시연 엔진이 확인한 기대 건수(자동 시험용). 확인 대기·막힘이면 null. */
  check: { succeeded: number; failed: number; skipped: number } | null;
};

export type DemoTestGroup = { title: string; note?: string; files: DemoTestFile[] };

const SOURCE_NOTE = "원본 시스템 이름은 모든 시험에서 같은 이름(예: 시험원본)을 씁니다.";

export const DEMO_TEST_GROUPS: DemoTestGroup[] = [
  {
    title: "1. 정상 자료 — 모든 줄이 성공합니다",
    note: SOURCE_NOTE,
    files: [
      {
        file: "T01_고객_정상_30건.xlsx",
        title: "고객 정상 30건 (엑셀)",
        target: "고객",
        rows: 30,
        expected: "성공 30 · 실패 0",
        how: "같은 이름의 열을 연결합니다(고객번호→원본 고객 ID 등). 10번째마다 법인입니다.",
        check: { succeeded: 30, failed: 0, skipped: 0 },
      },
      {
        file: "T01_고객_정상_30건.csv",
        title: "고객 정상 30건 (CSV)",
        target: "고객",
        rows: 30,
        expected: "성공 30 · 실패 0",
        how: "엑셀본과 같은 내용입니다.",
        check: { succeeded: 30, failed: 0, skipped: 0 },
      },
      {
        file: "T02_매물_정상_30건.xlsx",
        title: "매물 정상 30건 (엑셀)",
        target: "매물",
        rows: 30,
        expected: "성공 30 · 실패 0 (임시저장으로 생성)",
        how: "같은 이름의 열을 연결합니다. 5번째마다 입주 협의 '예'이며 입주 가능일은 비어 있습니다.",
        check: { succeeded: 30, failed: 0, skipped: 0 },
      },
      {
        file: "T02_매물_정상_30건.csv",
        title: "매물 정상 30건 (CSV)",
        target: "매물",
        rows: 30,
        expected: "성공 30 · 실패 0",
        how: "엑셀본과 같은 내용입니다.",
        check: { succeeded: 30, failed: 0, skipped: 0 },
      },
    ],
  },
  {
    title: "2. 사무소 고유 열 보존 — 급매·비고·주차 같은 정보가 사라지지 않습니다",
    files: [
      {
        file: "T06a_고객_사무소고유열_20건.xlsx",
        title: "고객 + 사무소 고유 열 20건",
        target: "고객",
        rows: 20,
        expected: "성공 20 · 연결하지 않은 열은 '추가 정보로 보존'",
        how: "표준 열만 연결하고 고객 등급·유입 경로·선호 지역·비고는 연결하지 않습니다. 이전 뒤 고객 상세 메모에서 '[이전 자료 원본 열]'을 확인합니다. 빈 열(예비)은 제외로 표시됩니다.",
        check: { succeeded: 20, failed: 0, skipped: 0 },
      },
      {
        file: "T06b_매물_사무소고유열_20건.xlsx",
        title: "매물 + 급매·비고·주차·수리상태 20건",
        target: "매물",
        rows: 20,
        expected: "성공 20 · 급매 등은 매물 메모에 보존",
        how: "표준 열만 연결합니다. '비고'가 매물 메모로 추천되면 그대로 두어도 되고, 연결하지 않으면 추가 정보로 보존됩니다.",
        check: { succeeded: 20, failed: 0, skipped: 0 },
      },
    ],
  },
  {
    title: "3. 일부 실패 → 원인 확인 → 실패 줄 CSV → 고쳐서 다시 처리",
    files: [
      {
        file: "T10a_고객_일부실패_30건.xlsx",
        title: "고객 일부 실패 30건",
        target: "고객",
        rows: 30,
        expected:
          "성공 25 · 실패 5 (6줄 이름 없음, 12줄 연락처 앞 0 손실, 18줄 이메일 형식, 24줄 고객명 101자, 30줄 메모의 13자리 숫자)",
        how: "이전 후 결과 화면에서 줄별 원인을 보고 '실패한 줄 내려받기'로 CSV를 받습니다. 화면에서 해당 칸을 고치고 '실패한 줄 다시 처리'를 누르면 실패 5건이 성공으로 바뀝니다.",
        check: { succeeded: 25, failed: 5, skipped: 0 },
      },
      {
        file: "T10b_고객_실패줄_수정본_5건.xlsx",
        title: "고객 실패 줄 수정본 5건",
        target: "고객",
        rows: 5,
        expected: "성공 5 (T10a를 이전한 뒤 새 가져오기로 올릴 때)",
        how: "화면에서 고치지 않고 수정본 파일로 다시 올리는 방법입니다. 전체 파일을 다시 올리지 않습니다.",
        after: "T10a",
        check: { succeeded: 5, failed: 0, skipped: 0 },
      },
    ],
  },
  {
    title: "4. 중복 — 같은 자료를 다시 올려도 두 번 만들어지지 않습니다",
    files: [
      {
        file: "T11a_고객_중복_파일안.xlsx",
        title: "고객 파일 안 중복 12건",
        target: "고객",
        rows: 12,
        expected: "성공 8 · 중복 제외 4",
        how: "같은 번호, 같은 이름+연락처가 겹친 줄이 제외됩니다. 동명이인(연락처 다름)은 둘 다 이전됩니다.",
        check: { succeeded: 8, failed: 0, skipped: 4 },
      },
      {
        file: "T11b_고객_이미이전된자료_재업로드.xlsx",
        title: "고객 이미 이전한 자료 재업로드 16건",
        target: "고객",
        rows: 16,
        expected: "성공 5 · 중복 제외 11",
        how: "T01을 같은 원본 시스템 이름으로 먼저 이전한 뒤 올립니다.",
        after: "T01",
        check: { succeeded: 5, failed: 0, skipped: 11 },
      },
      {
        file: "T11c_매물_중복_파일안.xlsx",
        title: "매물 파일 안 중복 6건",
        target: "매물",
        rows: 6,
        expected: "성공 4 · 중복 제외 1 · 번호 없는 같은 매물 1줄은 서버 규칙 확인 대기",
        how: "같은 번호 줄이 제외됩니다. 같은 주소·다른 번호는 중복으로 가리지 않습니다.",
        check: null,
      },
      {
        file: "T11d_매물_이미이전된자료_재업로드.xlsx",
        title: "매물 이미 이전한 자료 재업로드 8건",
        target: "매물",
        rows: 8,
        expected: "성공 3(번호 없는 2줄은 새로 만들어짐) · 중복 제외 5",
        how: "T02를 같은 원본 시스템 이름으로 먼저 이전한 뒤 올립니다.",
        after: "T02",
        check: { succeeded: 3, failed: 0, skipped: 5 },
      },
    ],
  },
  {
    title: "5. 입력 형식 시험",
    files: [
      {
        file: "T08a1_고객_형식변형_정상.xlsx",
        title: "고객 형식 변형(통과) 25건",
        target: "고객",
        rows: 25,
        expected: "성공 25",
        how: "전화번호·법인 여부·날짜가 여러 방식으로 적혀 있어도 서버 규칙대로 정리됩니다.",
        check: { succeeded: 25, failed: 0, skipped: 0 },
      },
      {
        file: "T08a2_매물_형식변형_정상.xlsx",
        title: "매물 형식 변형(통과) 12건",
        target: "매물",
        rows: 12,
        expected: "성공 12 (평→㎡, 만원→원 변환 경고 포함)",
        how: "미리보기에서 단위 변환을 확인합니다.",
        check: { succeeded: 12, failed: 0, skipped: 0 },
      },
      {
        file: "T08b_고객_형식오류.xlsx",
        title: "고객 형식 오류 12건",
        target: "고객",
        rows: 12,
        expected: "성공 1 · 실패 11",
        how: "줄마다 오류 하나씩이 들어 있어 원인 코드가 줄마다 다르게 나옵니다.",
        check: { succeeded: 1, failed: 11, skipped: 0 },
      },
      {
        file: "T08c_매물_형식오류.xlsx",
        title: "매물 형식 오류 13건",
        target: "매물",
        rows: 13,
        expected: "성공 0 · 실패 13",
        how: "면적·날짜·관리비·입주 협의 오류 등이 줄마다 다르게 나옵니다.",
        check: { succeeded: 0, failed: 13, skipped: 0 },
      },
    ],
  },
  {
    title: "6. 구글 시트 내려받기본·여러 시트",
    files: [
      {
        file: "T05_구글시트_고객시트.csv",
        title: "구글 시트(고객) CSV 20건",
        target: "고객",
        rows: 20,
        expected: "성공 20",
        how: "구글 시트에서 CSV로 내려받은 모양입니다.",
        check: { succeeded: 20, failed: 0, skipped: 0 },
      },
      {
        file: "T05_구글시트_매물시트.csv",
        title: "구글 시트(매물) CSV 20건",
        target: "매물",
        rows: 20,
        expected: "성공 20",
        how: "구글 시트에서 CSV로 내려받은 모양입니다.",
        check: { succeeded: 20, failed: 0, skipped: 0 },
      },
      {
        file: "T05_구글시트_고객시트_앞자리0손실.csv",
        title: "구글 시트 — 연락처 앞 0 손실 20건",
        target: "고객",
        rows: 20,
        expected: "성공 16 · 실패 4 (앞 0 손실 연락처)",
        how: "연락처 앞의 0이 사라진 줄이 실패로 나옵니다. 화면에서 올바른 번호로 고쳐 다시 처리합니다.",
        check: { succeeded: 16, failed: 4, skipped: 0 },
      },
      {
        file: "T04_여러시트_통합_고객_매물_메모.xlsx",
        title: "여러 시트(고객·매물·메모) 통합 파일",
        target: "고객",
        rows: 20,
        expected: "시트 선택 화면에서 시트별 줄 수 확인(서버의 시트 선택 규칙은 확인 대기)",
        how: "시트 선택에서 고객 시트를 고르면 고객 20건을 이전할 수 있습니다. 시연에서는 선택한 시트만 읽습니다.",
        check: null,
      },
      {
        file: "T04a_고객_분리_업로드용_20건.xlsx",
        title: "고객 분리본 20건",
        target: "고객",
        rows: 20,
        expected: "성공 20",
        how: "통합 파일에서 시트를 나눈 정리본입니다.",
        check: { succeeded: 20, failed: 0, skipped: 0 },
      },
      {
        file: "T04b_매물_분리_업로드용_20건.xlsx",
        title: "매물 분리본 20건",
        target: "매물",
        rows: 20,
        expected: "성공 20",
        how: "통합 파일에서 시트를 나눈 정리본입니다.",
        check: { succeeded: 20, failed: 0, skipped: 0 },
      },
    ],
  },
  {
    title: "7. 자동 이전 대상이 아닌 자료",
    files: [
      {
        file: "T03_계약_수동입력_대상_견본_10건.xlsx",
        title: "계약 견본 10건",
        target: "계약",
        rows: 10,
        expected: "올리는 단계에서 거절됩니다(계약은 자동 이전 대상이 아닙니다)",
        how: "서버처럼 업로드 단계에서 거절해 이전 이력이 만들어지지 않습니다. 계약은 계약 등록 화면에서 직접 입력합니다. 시연에서도 성공으로 처리하지 않습니다.",
        check: null,
      },
    ],
  },
];

export const DEMO_TEST_FILES: DemoTestFile[] = DEMO_TEST_GROUPS.flatMap((group) => group.files);
