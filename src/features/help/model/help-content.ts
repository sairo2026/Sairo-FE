import { RETURN_COPY } from "@/features/billing/model/legal-copy";
import { UPLOAD_MAX_LABEL } from "@/shared/lib/upload-limit";
import { EXPORT_COPY } from "@/features/migration/model/support-copy";
import { EXPORT_TABLES, IMPORT_ACCEPTED_EXTENSIONS } from "@/features/migration/model/labels";
import { IMPORT_COPY } from "@/features/migration/model/messages";

/**
 * 사용법 안내 문구. 서버를 부르지 않는 정적 내용이다.
 * 이전·내보내기·반환처럼 화면과 어긋나면 안 되는 문구는 해당 화면의 상수를 그대로 가져다 쓴다.
 * 실제로 없는 기능(종이 계약서 자동 입력, 긴급 방문, 안심번호, 외부 광고 자동 내리기, 영상 교육)은 쓰지 않는다.
 */

export type HelpLink = {
  label: string;
  href: string;
  /**
   * decide: 이 주소를 지금 열 수 있을 때만 링크로 보여 준다(접근 규칙 판정과 같은 기준).
   * open: 로그인 여부·역할과 관계없이 열리는 주소라 항상 보여 준다.
   */
  access: "decide" | "open";
};

export type HelpSection = {
  id: string;
  title: string;
  summary: string;
  steps: readonly string[];
  notes: readonly string[];
  links: readonly HelpLink[];
};

export const HELP_COPY = {
  title: "사용법",
  description:
    "사이로를 처음 쓰는 분을 위한 단계별 안내입니다. 화면을 열어 놓고 순서대로 따라 해 보세요.",
  tocLabel: "사용법 목차",
  tocTitle: "목차",
  linksTitle: "바로 가기",
  linkHidden: "역할이나 이용 상태에 따라 열 수 없는 화면은 바로 가기를 보여 주지 않습니다.",
  disclaimer:
    "이 안내는 사이로 화면을 쓰는 방법을 설명하는 것이며 법률·세무 판단을 대신하지 않습니다. 법정 기한이나 신고 의무는 직접 확인해 주세요.",
  textSizeTip: "글자가 작게 보이면 내 계정의 '글자 크기'에서 키울 수 있습니다.",
  textSizeLink: "글자 크기 바꾸기",
  backToAccount: "내 계정으로",
} as const;

const IMPORT_MAX_MB = UPLOAD_MAX_LABEL;
const IMPORT_EXTENSIONS = IMPORT_ACCEPTED_EXTENSIONS.map((extension) =>
  extension.slice(1).toUpperCase(),
).join(", ");
const EXPORT_TABLE_LABELS = EXPORT_TABLES.map((table) => table.label).join(", ");

export const HELP_SECTIONS: readonly HelpSection[] = [
  {
    id: "start",
    title: "처음 시작하기",
    summary:
      "사이로는 사무소 단위로 씁니다. 대표가 사무소를 만들어 인증을 받으면 구성원이 함께 쓸 수 있습니다.",
    steps: [
      "사이로에 가입하고 로그인합니다.",
      "대표는 '새 사무소 생성'을 골라 사무소 인증을 신청합니다. 이미 있는 사무소에 들어가려면 '기존 사무소 참여'로 신청합니다.",
      "신청하면 심사가 진행됩니다. 심사 중에는 업무 화면을 열 수 없고, 심사 상태 화면에서 진행 상황을 볼 수 있습니다.",
      "인증이 끝나면 구성원 화면의 '참여 요청·초대'에서 직원을 초대하거나 참여 요청을 처리합니다. 구성원은 대표와 직원 두 가지로 표시합니다.",
    ],
    notes: [
      "구성원은 대표와 직원에 따라 보이는 메뉴가 다릅니다. 구독·결제와 사무소 정보는 대표만 봅니다. 직원은 권한에 따라 보이는 메뉴가 다를 수 있습니다.",
    ],
    links: [
      { label: "새 사무소 만들기·참여하기", href: "/office/start", access: "decide" },
      { label: "심사 상태 확인", href: "/office/review", access: "decide" },
      { label: "구성원 보기", href: "/members", access: "decide" },
    ],
  },
  {
    id: "register",
    title: "고객·매물·계약 등록",
    summary: "처음에는 고객과 매물부터 등록하고, 계약이 생기면 계약을 등록합니다.",
    steps: [
      "고객 관리에서 '고객 등록'을 눌러 이름과 연락처를 입력합니다. 같은 사람이 두 번 등록됐다면 중복 고객 병합을 쓸 수 있습니다.",
      "매물 관리에서 '매물 등록'을 누르고 매물 유형에 맞는 항목을 입력합니다.",
      "임시저장된 매물은 매물 목록에서 여러 건을 골라 '활성 등록'할 수 있습니다. 담당자가 없는 매물은 이때 함께 지정합니다. 주소가 없는 매물은 등록되지 않으니 먼저 매물 수정에서 주소를 입력해 주세요.",
      "계약 관리에서 계약을 등록합니다. 초안으로 먼저 저장하거나 체결 계약으로 등록할 수 있고, 서류와 대금·중개보수 수납도 같은 계약에서 기록합니다.",
    ],
    notes: [
      "고객·매물·계약 등록은 대표와 권한이 있는 직원이 합니다.",
      "계약 서류 파일은 첨부해 보관할 수 있지만 파일 내용을 읽어 자동으로 입력해 주지는 않습니다. 내용은 직접 입력해 주세요.",
    ],
    links: [
      { label: "고객 등록", href: "/customers/new", access: "decide" },
      { label: "매물 등록", href: "/properties/new", access: "decide" },
      { label: "계약 등록", href: "/contracts/new", access: "decide" },
    ],
  },
  {
    id: "import",
    title: "쓰던 엑셀 자료 옮기기",
    summary:
      "쓰던 엑셀·CSV 파일에 있는 고객과 매물 자료를 사이로로 옮깁니다. 사무소 대표와, 데이터 관리에 가져오기 메뉴가 보이는 직원이 할 수 있습니다.",
    steps: [
      `데이터 관리의 '가져오기'에서 가져올 자료(고객 또는 매물)를 고르고 파일을 올립니다. 파일은 ${IMPORT_EXTENSIONS} 형식이며 파일당 최대 ${IMPORT_MAX_MB}입니다.`,
      "여러 파일을 고르면 각각 순서대로 접수합니다. 파일마다 종류와 출처, 시트를 확인한 뒤 열을 사이로 항목에 연결합니다. 같은 장부는 같은 출처 이름을 쓰고 원본 번호를 연결하세요. 번호가 없으면 중복 등록될 수 있습니다. (필수) 표시 항목은 꼭 연결해야 합니다.",
      `미리보기에서 어떤 줄이 새로 만들어지고 어떤 줄이 오류인지 먼저 확인합니다. ${IMPORT_COPY.previewIntro}`,
      "각 파일을 한 번에 하나씩 실행합니다. 월 실행 횟수에 제한이 있으면 이번 달 남은 횟수가 파일 올리기 화면에 표시됩니다.",
      "결과에서 성공·실패·제외 건수를 확인합니다. 실패한 줄은 결과 화면에서 값을 고쳐 다시 처리합니다. 파일 전체를 다시 올리면 이미 가져온 고객·매물이 중복될 수 있습니다.",
    ],
    notes: [
      "옮길 수 있는 자료는 고객과 매물뿐입니다. 계약 자료와 종이 계약서의 사진·스캔·PDF는 옮길 수 없습니다.",
      IMPORT_COPY.fileTips[0],
      IMPORT_COPY.fileTips[2],
      `실행한 가져오기는 취소할 수 있는 기간 안에서만 취소할 수 있습니다. 기간은 가져오기 결과 화면에 날짜로 표시됩니다. ${IMPORT_COPY.cancelConfirm}`,
      "가져오기 화면에서 샘플 CSV 파일을 내려받을 수 있습니다. 가져오기와 내보내기 권한은 따로 관리합니다. 직원의 가져오기는 대표가 가져오기 화면의 '직원 가져오기 권한'에서 허용하거나 회수합니다. 중개보조원은 대표가 허용한 사람만 고객과 매물 자료를 가져올 수 있습니다.",
    ],
    links: [{ label: "가져오기 열기", href: "/import", access: "decide" }],
  },
  {
    id: "visit",
    title: "방문 조율 실습",
    summary:
      "고객 한 명과 후보 매물 여러 곳의 방문을 한 건으로 묶어 조율합니다. 고객은 나중에 연결할 수 있습니다. 승인자(집주인·거주자 등)와 고객은 앱을 설치하거나 가입하지 않아도 사무소가 전달한 링크로 참여합니다.",
    steps: [
      "방문 조율에서 새 조율을 만들고 고객과 후보 매물을 고릅니다. 활성 등록된 매물만 고를 수 있습니다.",
      "고객이 아직 정해지지 않았으면 비워 두고 만든 뒤 승인자의 가능 시간을 먼저 받을 수 있습니다. 고객이 정해지면 조율 상세의 '고객 연결'에서 연결합니다. 한 번 연결한 고객은 바꿀 수 없습니다.",
      "고객을 연결한 조율 상세에서 '고객 링크 발급'을 눌러 링크를 복사한 뒤 고객에게 직접 전달합니다. 고객은 링크에서 가능한 시간을 입력합니다.",
      "매물의 출입승인 화면에서 승인자 링크를 발급해 승인자에게 직접 전달합니다. 승인자는 링크에서 방문 가능한 조건과 시간을 입력합니다.",
      "고객이 가능한 시간과 승인자의 조건이 함께 맞는 시간으로 방문을 신청합니다. 승인자가 신청을 비교해 고르면, 사이로가 확정하기 전에 일정이 겹치지 않는지 다시 확인합니다.",
      "확정되면 조율 화면의 안내문을 복사해 고객과 승인자에게 직접 전달하고 전달 기록을 남깁니다.",
    ],
    notes: [
      "링크는 사이로가 대신 보내 주지 않습니다. 발급한 직후에만 복사할 수 있으니 바로 전달해 주세요. 다시 전달해야 하면 링크를 다시 발급합니다.",
      "일정이 겹치면 사유와 함께 다른 시간이나 재조율을 안내합니다.",
      "고객의 이름과 연락처는 승인자에게 보이지 않습니다.",
    ],
    links: [
      { label: "방문 조율 열기", href: "/coordinations", access: "decide" },
      { label: "매물 관리 열기", href: "/properties", access: "decide" },
    ],
  },
  {
    id: "maturity",
    title: "임대 만기 확인",
    summary: "임대 만기가 가까운 계약은 홈과 계약 목록에서 모아 볼 수 있습니다.",
    steps: [
      "홈의 '계약 만기 D-90' 카드에서 임대 만기가 90일 안에 오는 계약 건수를 확인합니다. 카드를 누르면 계약 목록으로 이동합니다.",
      "계약 관리의 '임대 만기 90일 이내' 탭에서 해당 계약을 한꺼번에 봅니다.",
      "전세·월세 계약은 임대 만기 90일 안에 들어오면 후속 업무가 자동으로 만들어집니다. 계약의 후속업무 화면과 홈의 업무 목록에서 확인하고 처리합니다.",
      "재계약은 체결된 전세·월세 계약 상세에서 '재계약'을 눌러 등록합니다. 재계약은 체결된 전세·월세 계약에서만 할 수 있습니다.",
    ],
    notes: [
      "만기 알림은 따로 정하지 않으면 만기 90일·30일·7일 전에 갑니다. 대표는 사무소 관리 화면의 '임대 만기 알림'에서 알림 시점을 1~6개(1~365일 전)로 바꿀 수 있습니다.",
      "만기 카드와 계약 목록은 대표와 권한이 있는 직원이 봅니다.",
    ],
    links: [
      { label: "임대 만기 90일 이내 계약", href: "/contracts?tab=maturity", access: "decide" },
      { label: "업무 전체 보기", href: "/tasks", access: "decide" },
    ],
  },
  {
    id: "settlement",
    title: "월말결산",
    summary: "한 달 동안의 매물·고객·방문·계약·중개보수 지표를 모아 봅니다.",
    steps: [
      "사무소 관리의 '월말결산'에서 보려는 달을 고릅니다.",
      "지표를 누르면 그 숫자의 원본 목록으로 들어가 내용을 확인할 수 있습니다.",
      "한 달 메모를 남길 수 있고, 'CSV 내려받기'나 '엑셀 내려받기'로 파일을 받을 수 있습니다.",
    ],
    notes: [
      "월말결산에서 내려받는 파일 형식은 CSV와 엑셀(xlsx) 두 가지입니다.",
      "월말결산은 대표와 권한이 있는 직원이 봅니다.",
    ],
    links: [{ label: "월말결산 열기", href: "/settlements", access: "decide" }],
  },
  {
    id: "export",
    title: "자료 내보내기와 구독 종료 후 반환",
    summary:
      "사무소 자료를 파일로 내려받을 수 있고, 구독이 끝난 뒤에는 반환 기간 안에 내려받을 수 있습니다.",
    steps: [
      `데이터 관리의 '내보내기'에서 내보낼 표를 고르고 내보내기를 만듭니다. 고를 수 있는 표는 ${EXPORT_TABLE_LABELS}입니다.`,
      `완료되면 같은 화면에서 '${EXPORT_COPY.download}'를 누릅니다. ${EXPORT_COPY.downloadNote} ${EXPORT_COPY.historyNote}`,
      "대표는 권한이 있는 직원이 내려받을 수 있는 표를 정합니다. 전체 자료와 첨부를 내보내는 것은 대표만 할 수 있고 본인 확인이 필요합니다.",
    ],
    notes: [RETURN_COPY.body, EXPORT_COPY.returnGuide],
    links: [
      { label: "내보내기 열기", href: "/exports", access: "decide" },
      { label: "자료 반환 안내", href: "/billing/return-guide", access: "decide" },
    ],
  },
  {
    id: "install",
    title: "휴대폰 홈 화면에 설치",
    summary:
      "사이로는 앱스토어에서 내려받는 앱이 아니라 웹사이트입니다. 브라우저에서 홈 화면에 추가하면 아이콘으로 바로 열 수 있습니다.",
    steps: [
      "휴대폰 브라우저에서 사이로를 열고 로그인합니다.",
      "브라우저 메뉴에서 '홈 화면에 추가'(브라우저에 따라 '앱 설치' 등 이름이 다를 수 있습니다)를 누릅니다.",
      "홈 화면에 생긴 사이로 아이콘을 누르면 바로 열립니다.",
    ],
    notes: [
      "PC에서는 설치 화면의 'PC에 설치하기'로 설치할 수 있습니다.",
      "설치해도 사이로를 쓰려면 인터넷 연결이 필요합니다.",
    ],
    links: [{ label: "설치 화면 열기", href: "/install", access: "open" }],
  },
  {
    id: "support",
    title: "문의",
    summary: "쓰다가 막히면 사이로에 문의를 남겨 주세요.",
    steps: [
      "화면 위쪽 '내 계정' 메뉴의 '지원'이나 아래 바로 가기에서 문의를 남깁니다.",
      "접수한 문의는 영업일 기준으로 순서대로 답변하며, 문의 내역과 답변은 같은 화면에서 확인합니다.",
    ],
    notes: [],
    links: [
      { label: "문의 남기기", href: "/support/new", access: "open" },
      { label: "문의 내역 보기", href: "/support", access: "open" },
    ],
  },
];
