import { ApiContractError, ApiError, ApiNetworkError } from "@/shared/api/api-error";
import { describeApiError } from "@/shared/lib/error-copy";
import { topicParticle } from "@/shared/lib/korean";
import { FailedRowsDownloadError, ImportUploadAccessError } from "../api/migration.api";

// 후보 서버와 함께 검증한 빌드에서만 노출한다. 기존 서버는 retry 쿼리를 무시한다.
export function importRetryCsvEnabled() {
  return process.env.NEXT_PUBLIC_IMPORT_RETRY_CSV === "enabled";
}

const UPLOAD_ACCESS_MESSAGE = {
  unavailable:
    "파일을 보내기 전 사무소의 자료 가져오기 권한을 확인하지 못했습니다. 다시 시도해 주세요.",
  closed: "현재 자료 가져오기를 받지 않습니다. 가져오기 이력과 기존 자료는 확인할 수 있습니다.",
  office: "사무소 대표 권한을 다시 확인해 주세요. 파일은 전송되지 않았습니다.",
  staff: "직원 가져오기 권한을 다시 확인해 주세요. 파일은 전송되지 않았습니다.",
  consent: "필수 재위탁 동의를 확인해 주세요. 파일은 전송되지 않았습니다.",
} as const;

/**
 * 이번 달 남은 실행 횟수. 서버가 월 제한이 없다고 알릴 때만 null이며, 그 밖에는 횟수가 많아도 그대로 알린다.
 * 목록을 아직 받지 못했거나 다시 읽지 못했으면 제한이 있는지 모르므로 undefined다.
 */
export function remainingRuns(query: {
  isError: boolean;
  data?: { remainingThisMonth: number; monthlyLimitUnlimited?: boolean | null };
}): number | null | undefined {
  if (query.isError || !query.data) return undefined;
  return query.data.monthlyLimitUnlimited === true ? null : query.data.remainingThisMonth;
}

export const IMPORT_COPY = {
  uploadTitle: "가져오기",
  intakeChecking: "자료 입력 가능 범위를 확인하는 중입니다.",
  uploadDescription: "고객과 매물 자료를 파일로 옮깁니다.",
  // 구·신 서버의 월 한도가 다르며 목록 응답에는 이 사무소의 잔여 횟수만 있다.
  quota: (remaining: number) => `이번 달 직접 실행 ${remaining.toLocaleString("ko-KR")}회 남음`,
  quotaExhausted: "이번 달 직접 실행 횟수를 모두 사용했습니다. 다음 달에 다시 실행할 수 있습니다.",
  fileRequired: "올릴 파일을 선택해 주세요.",
  targetRequired: "가져올 자료의 종류를 선택해 주세요.",
  targetNotAllowed:
    "이 종류의 자료는 자동으로 옮길 수 없습니다. 가져올 수 있는 자료는 고객과 매물입니다. 계약은 계약 등록 화면에서 직접 입력해 주세요(매물이 먼저 있어야 합니다).",
  extension: "엑셀(XLS, XLSX) 또는 CSV 파일만 올릴 수 있습니다.",
  emptyFile: "내용이 없는 파일입니다. 고객 또는 매물 자료가 들어 있는 파일을 올려 주세요.",
  steps: [
    "파일 올리기",
    "열 연결 확인",
    "미리보기로 점검",
    "가져오기 실행",
    "결과 확인과 실패한 줄 고치기",
  ],
  fileTips: [
    "가져올 수 있는 자료는 고객과 매물입니다. 계약은 가져오기 대상이 아니니 계약 시트는 올리지 마세요.",
    "집주인·세입자, 방문, 상담 기록을 따로 옮기는 기능은 없습니다. 고객 메모와 매물 메모 열은 그대로 옮길 수 있습니다.",
    "PDF, 사진, 수기 장부는 이 화면에서 읽지 못합니다. 엑셀이나 CSV 파일로 정리해서 올려 주세요.",
    "전화번호 열은 엑셀에서 텍스트 서식으로 저장하면 앞자리 0이 그대로 옮겨집니다. 숫자로 저장된 010 번호는 앞자리 0이 없어져 오류 행으로 표시될 수 있으며, 사라진 0은 자동으로 복원되지 않습니다. 미리보기와 실패한 줄을 고칠 때 앞자리 0을 확인해 주세요.",
    "여러 파일을 한 번에 고르거나 더 추가할 수 있습니다. 일반 올리기는 파일별 4MB(4,000,000바이트)까지 가능합니다. 파일마다 종류와 출처, 시트, 열 연결을 확인한 뒤 실행하세요. 여러 파일 묶음에서는 준비된 파일을 한 번에 실행할 수 있습니다.",
    "첫 줄은 열 이름이어야 하고 둘째 줄부터 자료로 읽습니다. 파일 한 개에 최대 50개 시트, 시트 하나에 자료 1만 줄, 100열, 한 칸에 32,767자까지 올릴 수 있습니다.",
    importRetryCsvEnabled()
      ? "실패한 줄을 파일로 고쳐서 올릴 때는 ‘재업로드용 내려받기’를 사용하세요. 원래 열만 담겨 있어 보조 열을 지울 필요가 없습니다. 실패 원인은 ‘실패한 줄 내려받기’에서 확인하세요."
      : "실패한 줄 파일에는 맨 앞 '원본 행 번호'와 맨 끝 '실패 원인'·'고치는 방법' 열 3개가 더 붙어 있습니다. 한 번에 올릴 수 있는 열은 100개까지라서, 원래 자료의 열이 98개 이상이면 이 3열을 지우고 올려 주세요.",
    "CSV는 UTF-8과 엑셀 기본 한글 형식(EUC-KR) 모두 읽습니다. 엑셀 파일은 수식이 아니라 저장된 값만 읽습니다.",
    "가져오기는 새로 만들거나 이미 가져온 자료와 연결하는 것만 하며 기존 자료를 덮어쓰지 않습니다. 가져오기를 실행한 뒤 같은 파일을 통째로 다시 올리면 이미 가져온 고객·매물이 중복될 수 있으니, 실패한 줄은 결과 화면에서 고쳐 다시 처리해 주세요.",
  ],
  /** 접지 않고 늘 보이는 파일 준비 주의사항. */
  guideWarnings: [
    "첫 줄은 열 이름으로 두고, 고객명 또는 매물명은 꼭 넣어 주세요.",
    "전화번호는 텍스트로 저장해 맨 앞 0을 지켜 주세요.",
    "원본 번호가 없는 자료는 같은 파일을 다시 가져오면 중복 등록될 수 있습니다.",
    "계약·사진·PDF는 표 파일로 가져올 수 없습니다.",
  ],
  guideColumnNote:
    "열 이름이 달라도 열을 연결하는 단계에서 직접 연결할 수 있습니다. 연결하지 않은 열은 보존으로 지정하면 원본 열 이름과 함께 메모에 남습니다. 제외한 열과 민감한 정보로 감지되어 보존할 수 없는 열은 옮기지 않습니다.",
  guidePickTarget: "가져올 자료를 선택하면 필요한 열과 샘플 파일을 보여 줍니다.",
  tooLarge:
    "이 화면은 4MB 이하 파일만 올릴 수 있습니다. 더 큰 파일은 줄을 나누어 여러 파일로 저장해 올리거나, 원본을 보관하고 이전 지원을 요청해 주세요.",
  /** 서버가 큰 파일을 나누어 받을 때만 위 안내 대신 쓴다. */
  largeInSession:
    "4MB가 넘는 파일은 여러 파일 묶음에서 올릴 수 있습니다. 아래에서 새 묶음을 만든 뒤 그 화면에서 선택해 주세요.",
  uploaded: "파일을 올렸습니다. 매핑을 확인해 주세요.",
  historyTitle: "가져오기 이력",
  historyEmpty: "아직 올린 파일이 없습니다.",
  managedBySupport:
    "유료 이전 지원 신청에 연결된 파일입니다. 신청이 거절되거나 취소될 때까지 직접 매핑, 실행, 취소는 할 수 없고 매핑 제안과 미리보기만 볼 수 있습니다.",
  sheetLabel: "가져올 시트",
  sourceSystemLabel: "원본 시스템 이름",
  sourceSystemRequired: "원본 시스템 이름을 입력해 주세요.",
  requiredFieldMissing: (labels: string) => `${labels} 항목을 한 열에 연결해 주세요.`,
  duplicateTarget: (label: string) =>
    `${label} 항목이 여러 열에 연결되어 있습니다. 한 열만 연결해 주세요.`,
  sourceSystemHint:
    "예시 · 기존 매물 장부, 사무소 고객 관리 프로그램. 같은 출처는 파일명과 날짜가 바뀌어도 처음 정한 이름을 그대로 쓰세요. 원본 번호가 없거나 연결하지 않으면 같은 자료인지 확인하기 어려워 중복 등록될 수 있습니다.",
  mappingRequiredHint:
    "(필수) 표시 항목은 꼭 연결해야 합니다. 원본 번호 열은 선택입니다. 연결하지 않거나 칸이 비어 있으면 사이로가 번호를 붙여 새로 등록합니다.",
  mappingLockedByRun:
    "이 파일이 든 묶음을 실행하고 있습니다. 실행할 파일이 도중에 바뀌면 그 파일부터 멈추므로, 묶음 실행이 끝나거나 멈춘 뒤 저장해 주세요.",
  mappingLockUnknown:
    "묶음이 실행 중인지 확인하지 못해 열 연결을 잠시 막았습니다. 다시 확인하면 이어서 진행할 수 있습니다.",
  previewWaiting:
    "미리보기 계산이 밀려 있어 차례를 기다리고 있습니다. 몇 분 걸릴 수 있습니다. 차례가 되면 이어서 보여 드리니 이 화면을 열어 두세요.",
  mappingSaved: "매핑을 저장했습니다. 미리보기를 확인해 주세요.",
  sensitiveNotPreserved: (names: string) =>
    `${names} 열은 주민등록번호·카드·계좌·비밀번호 같은 민감한 정보일 수 있어 어떤 항목에도 연결하거나 보존할 수 없습니다. '제외'를 선택해 주세요.`,
  sensitiveSaveRefused: (names: string, certain: boolean) =>
    certain
      ? `${names} 열은 주민등록번호·여권·카드·계좌·비밀번호 같은 저장할 수 없는 정보로 보여 보존하지 못했습니다. 해당 열을 '제외'로 바꾼 뒤 다시 저장해 주세요.`
      : `보존하려는 열(${names}) 중 저장할 수 없는 정보로 보이는 열이 있어 저장하지 못했습니다. 주민등록번호·여권·카드·계좌·비밀번호 같은 열은 '제외'로 바꾼 뒤 다시 저장해 주세요.`,
  excludeReasonLabel: (name: string) => `${name} 열 제외 사유`,
  scoreMeaning:
    "'자동 추천'은 열 이름이 사이로 항목과 규칙상 비슷하다는 뜻입니다. AI가 맞다고 보증하는 것도, 가져오기가 성공할 확률도 아니니 샘플 값을 보고 직접 확인해 주세요.",
  preserveDefaultHint:
    "연결하지 않은 열은 기본으로 '추가 정보로 보존'되어 원본 열 이름과 함께 고객·매물 메모에 남습니다. 남기지 않을 열만 '제외'를 고르고 사유를 선택해 주세요. 기존 메모는 덮어쓰지 않고, 길이가 넘치는 줄은 자르지 않고 오류 행으로 알려 드립니다.",
  /** 서버의 매물 항목에 거래유형·가격·담당자가 없을 때만 보인다. */
  propertyFieldsMissing: (names: string[], preserves: boolean) =>
    `${topicParticle(names.join(", "))} 따로 저장할 항목이 없어 매물의 거래 조건이나 담당자로 들어가지 않습니다. ${
      preserves
        ? "'추가 정보로 보존'으로 두면 메모에만 남고"
        : "필요하면 매물 메모에 연결해 주세요. 메모에 남긴 값은"
    } 가격·거래유형 검색에는 나오지 않습니다. 가져온 뒤 매물 수정에서 입력해 주세요.`,
  legacyUnmappedHint:
    "이 서버 버전에서는 연결하지 않은 열의 내용이 사이로에 저장되지 않습니다. 남겨야 할 정보는 메모 항목에 연결하거나 원본 파일에서 메모 열로 합쳐 다시 올려 주세요.",
  unmappedNotMigrated: "연결되지 않은 열은 가져오지 않습니다.",
  noTargetFields: "이 종류는 아직 연결할 수 있는 항목이 없습니다. 고객 또는 매물을 선택해 주세요.",
  previewIntro: "이 단계에서는 아무 데이터도 만들어지지 않습니다.",
  errorRowNotice:
    "오류가 있는 행은 실행할 때 가져오지 않고 실패 건수로 남습니다. 실행 전에는 원본 파일을 고쳐 새로 올릴 수 있고, 실행 후에는 결과 화면에서 실패한 줄만 고쳐 다시 처리합니다.",
  executeConfirm: (newCount: number, errors: number, skipped: number, hasMonthlyLimit: boolean) =>
    `${newCount}개 행을 새로 가져옵니다. 오류 행 ${errors}개${
      skipped > 0 ? `와 중복으로 제외되는 행 ${skipped}개` : ""
    }는 가져오지 않습니다.${hasMonthlyLimit ? " 직접 실행은 이번 달 횟수를 사용합니다." : ""}`,
  nothingToImport:
    "새로 가져올 행이 없어 실행할 수 없습니다. 모든 행이 오류이거나 이미 사이로에 있는 자료와 겹칩니다. 원본 파일을 확인해 주세요.",
  skippedHint: "중복으로 제외된 행은 새로 만들지 않고 건너뜁니다.",
  skippedReasonsTitle: "제외된 건수의 사유",
  executeStarted: "가져오기를 시작했습니다. 진행 상태가 자동으로 갱신됩니다.",
  progress: (done: number, total: number) => `${done} / ${total}건 처리`,
  cancelConfirm:
    "실행한 가져오기를 취소합니다. 외부 연결, 가져온 뒤 수정, 법정 보존 서류가 생긴 항목은 취소되지 않고 남습니다.",
  cancelWindow: (until: string) => `${until}까지 취소할 수 있습니다.`,
  cancelExpired: "취소할 수 있는 기간이 지났습니다.",
  resultHeadline: (total: number, succeeded: number, failed: number, skipped: number) =>
    `전체 ${total}건 중 성공 ${succeeded}건, 실패 ${failed}건, 제외 ${skipped}건입니다.`,
  failedGuide: (retryLabel: string) =>
    `실패한 줄은 아래에서 원인을 보고 값을 고쳐 저장한 뒤 '${retryLabel}'를 눌러 주세요. 이미 성공한 줄은 다시 만들지 않습니다. 파일 전체를 다시 올리면 이미 가져온 고객·매물이 중복될 수 있으니 올리지 마세요.`,
  readyToRetry: "고친 값을 저장했습니다. 아래의 처리 버튼을 누르면 이 줄을 가져옵니다.",
  /** 실행 전에는 제안만 보인다. 서버는 제안값을 스스로 저장하지 않는다. */
  suggestedLater: (value: string) =>
    `이 줄은 지금 가져오지 않습니다. 실행한 뒤 실패한 줄에서 ${value}로 고칠지 확인할 수 있습니다.`,
  suggestedNow:
    "맨 앞 0이 빠진 번호로 보입니다. 아래 두 값을 비교해 맞을 때만 고쳐 주세요. 이 줄만 고칩니다.",
  /** 서버가 다시 처리할 수 없다고 알렸을 때 버튼 대신 보인다. */
  retryClosed:
    "지금은 남은 줄을 이 화면에서 다시 처리할 수 없습니다. 위의 '실패' 목록에서 줄마다 원인을 확인해 주세요. 더 가져와야 하면 실패한 줄만 내려받아 고친 뒤 새 파일로 올려 주세요.",
  retryClosedUnprocessed:
    "처리하지 못한 줄이 남아 있지만 지금은 이어서 처리할 수 없습니다. 위의 '성공' 목록과 원본을 비교해 주세요. 더 가져와야 하면 빠진 줄만 담은 새 파일을 올려 주세요.",
  correctionNothing: "바꾼 값이 없습니다. 값을 고친 뒤 저장해 주세요.",
  hiddenValueField:
    "저장할 수 없는 정보로 보여 값을 가렸습니다. 새 값을 입력하거나 이 칸을 비워 주세요. 가려진 문구를 그대로 저장할 수는 없습니다.",
  hiddenValueClear: "이 칸 비우기",
  hiddenValueRefused:
    "가려진 문구는 값으로 저장할 수 없습니다. 새 값을 입력하거나 칸을 비운 뒤 저장해 주세요.",
  preservationFileDeleted:
    "원본 파일 보관 기간이 지나 보존 여부를 확인할 수 없습니다. 모든 값을 가져왔다고 확인된 것은 아닙니다.",
  correctionNotAllowed:
    "이 칸은 앱에서 고칠 수 없습니다. 화면을 새로 고친 뒤 다시 시도하거나, 원본 파일을 고쳐 다시 올려 주세요.",
  extraFieldHint: "원본 열을 메모에 보존한 값입니다.",
  memoCorrectionRefused:
    "이 칸은 여러 열을 합친 메모라 통째로 고칠 수 없습니다. 열별 칸을 고치거나 원본 파일을 고쳐 다시 올려 주세요.",
  incompleteValues:
    "일부 값이 비워져 보존되지 않았습니다. 해당 줄을 확인해 주세요. 전체 가져오기가 끝난 것이 아닙니다.",
  /** INCOMPLETE_LEGACY_UNVERIFIED. 실패 줄 고치기 안내가 아니라 확인할 수 없다는 사실만 알린다. */
  legacyUnverified:
    "원본과 대조하는 기능이 생기기 전에 가져온 자료라 원본의 값이 모두 옮겨졌는지 확인할 수 없습니다. 모두 가져왔다고 확인된 것은 아니니, 중요한 값은 원본 파일과 비교해 주세요.",
  /** COMPLETE_WITH_SKIPPED_DUPLICATES. 건너뛴 줄 수를 알면 함께 알린다. */
  skippedDuplicatesComplete: (skipped: number | null) =>
    skipped && skipped > 0
      ? `건너뛴 줄을 뺀 원본의 업무정보를 모두 가져왔습니다. 중복으로 확인된 ${skipped}줄은 새로 만들지 않고 건너뛰었습니다.`
      : "건너뛴 줄을 뺀 원본의 업무정보를 모두 가져왔습니다. 중복으로 확인된 줄은 새로 만들지 않고 건너뛰었습니다.",
  /** COMPLETE_WITH_EXCLUDED_COLUMNS인데 중복으로 건너뛴 줄도 있을 때. */
  excludedAndSkippedComplete: (skipped: number) =>
    `제외한 열과 중복으로 건너뛴 ${skipped}줄을 뺀 나머지 업무정보는 모두 가져왔습니다. 제외한 열의 내용은 가져오지 않았고, 건너뛴 줄은 새로 만들지 않았습니다.`,
  skippedDuplicatesBadge: (skipped: number | null) =>
    skipped && skipped > 0 ? `완료(중복 ${skipped}줄은 건너뜀)` : "완료(중복은 건너뜀)",
  /** 보존 현황 조회가 일시적으로 실패했을 때(원본 보관 기간 경과와 구분한다). */
  preservationCheckFailed:
    "가져오기 결과를 확인하지 못했습니다. 모든 값을 가져왔다고 확인된 것은 아닙니다. '다시 확인'을 눌러 주세요.",
  preservationCheckFailedBadge: "결과 확인 실패",
  preservationChecking: "결과 확인 중",
  preservationRechecking:
    "가져오기 결과를 다시 확인하고 있습니다. 확인되기 전에는 완료라고 할 수 없습니다.",
  preservationRecheck: "다시 확인",
  /** 실행에 실패한 이전은 배지가 '실패'로 남으므로 조회 상태를 보이는 안내로 따로 알린다. */
  preservationCheckingFailedBatch:
    "일부만 옮겨졌을 수 있어 가져오기 결과를 확인하고 있습니다. 잠시만 기다려 주세요.",
  preservationFileDeletedFailedBatch:
    "원본 파일 보관 기간이 지나 어디까지 옮겨졌는지 확인할 수 없습니다. 가져온 항목은 고객·매물 목록에서 직접 확인해 주세요.",
  fixInFile:
    "이 줄은 앱에서 고칠 수 없는 원인입니다. 실패한 줄을 내려받아 원인을 확인하고, 잠시 뒤 다시 처리해 보세요. 계속되면 문의해 주세요. 파일 전체를 다시 올리면 중복될 수 있습니다.",
  noRowsInTab: {
    SUCCEEDED: "성공한 줄이 없습니다.",
    FAILED: "실패한 줄이 없습니다.",
    SKIPPED: "제외한 줄이 없습니다.",
  },
  retryDone: (hasMonthlyLimit: boolean) =>
    `다시 처리하고 있습니다.${hasMonthlyLimit ? " 이번 달 실행 횟수는 더 사용하지 않습니다." : ""}`,
  /** 요청은 보냈지만 서버가 처리했는지 알 수 없을 때. 같은 요청을 서둘러 다시 보내지 않게 한다. */
  outcomeUnconfirmed: (action: string) =>
    `${action} 요청의 처리 결과를 확인하지 못했습니다. 서버에서 가져오기 상태를 다시 확인하고 있으며, 확인되기 전에는 같은 요청을 다시 보내지 말아 주세요.`,
  /** 결과를 모르는 요청을 막아 두는 동안의 안내. 시간이 지나면 다시 요청할 수 있게 푼다. */
  outcomeHeld: (action: string, seconds: number) =>
    `${action} 요청의 처리 결과가 확인될 때까지 같은 요청을 다시 보내지 않습니다. 상태가 바뀌면 바로 풀리고, 바뀌지 않으면 약 ${seconds}초 뒤에 다시 요청할 수 있습니다.`,
  /** 진행 중인 채 오래 변하지 않을 때. 원인을 단정하지 않는다. */
  stalled:
    "한동안 진행 상황이 바뀌지 않고 있습니다. 서버가 작업을 이어가지 못했을 수 있습니다. 잠시 뒤 상태를 다시 확인해 주세요. 계속되면 고객지원에 문의해 주세요.",
} as const;

export const MIGRATION_ERROR_BY_CODE: Record<string, string> = {
  ENCRYPTED_FILE_REJECTED: "암호가 걸린 파일은 올릴 수 없습니다. 암호를 풀고 다시 올려 주세요.",
  UNSUPPORTED_FILE_TYPE: "엑셀(XLS, XLSX) 또는 CSV 파일만 올릴 수 있습니다.",
  FILE_TOO_LARGE:
    "이 화면은 4MB 이하 파일만 올릴 수 있습니다. 더 큰 파일은 줄을 나누어 여러 파일로 저장해 올리거나, 원본을 보관하고 이전 지원을 요청해 주세요.",
  IMPORT_LIMIT_EXCEEDED:
    "파일의 행·열·시트 수나 내용 크기가 올릴 수 있는 범위를 넘었습니다. 파일당 50개 시트, 시트당 자료 1만 행과 100열, 칸당 32,767자까지 가능합니다. 원본을 보관하고 이전 지원을 요청해 주세요.",
  IMPORT_QUOTA_EXCEEDED:
    "이번 달 직접 실행 횟수를 모두 사용했습니다. 다음 달에 다시 실행할 수 있습니다.",
  IMPORT_MANAGED_BY_SUPPORT:
    "유료 이전 지원에 연결된 파일이라 이 화면에서 매핑, 실행, 취소를 할 수 없습니다. 진행 상황은 대표가 이전 지원 신청에서 확인할 수 있습니다.",
  IMPORT_NOT_CANCELLABLE: "취소할 수 있는 기간이 지났거나 취소할 수 있는 데이터가 없습니다.",
  IMPORT_BATCH_ALREADY_LINKED: "이미 다른 이전 지원 신청에 연결된 파일입니다.",
  INVALID_TRANSITION:
    "현재 상태에서는 이 작업을 할 수 없습니다. 화면을 새로 고쳐 상태를 확인해 주세요.",
  VERSION_CONFLICT: "다른 곳에서 먼저 바뀌었습니다. 화면을 새로 고친 뒤 다시 시도해 주세요.",
  RESOURCE_NOT_FOUND: "대상을 찾을 수 없습니다. 가져오기 이력에서 다시 선택해 주세요.",
  STEP_UP_REQUIRED: "본인 확인이 필요합니다. 확인 후 이어서 진행해 주세요.",
  EXPORT_EXPIRED: "내보내기 파일이 만료됐습니다. 다시 내보내기를 요청해 주세요.",
  CHANGE_REQUEST_LIMIT_EXCEEDED: "표준 범위의 수정 요청은 1회까지입니다.",
  PAYMENT_FAILED:
    "카드사에서 결제를 승인하지 않았습니다. 다시 결제하기 전에 결제 내역을 확인해 주세요.",
  PAYMENT_VERIFYING:
    "직전 결제 결과를 확인하고 있습니다. 확인이 끝날 때까지 다시 결제할 수 없습니다.",
};

/** 한도를 넘은 까닭. 서버가 무엇이 넘었는지 알려 주지 않으면 위의 전체 안내를 쓴다. */
const LIMIT_BY_FIELD: Record<string, string> = {
  sessionId: "한 묶음에는 파일을 200개까지 넣을 수 있습니다. 새 묶음을 만들어 주세요.",
  rows: "시트 하나에 자료를 1만 줄까지 올릴 수 있습니다. 원본을 보관하고 이전 지원을 요청해 주세요.",
  columns: "열은 100개까지 올릴 수 있습니다. 필요 없는 열을 지운 뒤 다시 선택해 주세요.",
  sheets: "시트는 50개까지 올릴 수 있습니다. 원본을 보관하고 이전 지원을 요청해 주세요.",
  cell: "한 칸에는 32,767자까지 넣을 수 있습니다. 내용이 너무 긴 칸을 줄인 뒤 다시 선택해 주세요.",
  content: "파일 안의 내용이 너무 큽니다. 원본을 보관하고 이전 지원을 요청해 주세요.",
};

/** 한도를 넘은 오류이면 넘은 항목을, 서버가 알려 주지 않았으면 빈 문자열을 돌려준다. */
export function exceededLimit(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.code !== "IMPORT_LIMIT_EXCEEDED") return undefined;
  return error.fieldErrors?.[0]?.field ?? "";
}

/** 요청이 서버에 닿았는지·처리됐는지 알 수 없는 오류인지. 서버가 거절한 4xx는 해당하지 않는다. */
export function isOutcomeUncertain(error: unknown): boolean {
  if (error instanceof ApiNetworkError) return error.kind !== "aborted";
  if (error instanceof ApiContractError) return true;
  return error instanceof ApiError && (error.status === 408 || error.status >= 500);
}

export function describeMigrationError(error: unknown, fallback: string): string {
  if (error instanceof ImportUploadAccessError) return UPLOAD_ACCESS_MESSAGE[error.reason];
  // 서버가 자료 종류(targetType)를 허용하지 않아 400으로 거절한 경우(예: 계약)는 원인 모를 실패 대신 안내한다.
  if (
    error instanceof ApiError &&
    error.status === 400 &&
    error.code === "INVALID_REQUEST" &&
    error.fieldErrors?.some((item) => item.field === "targetType" && item.code === "NOT_ALLOWED")
  ) {
    return IMPORT_COPY.targetNotAllowed;
  }
  const limit = LIMIT_BY_FIELD[exceededLimit(error) ?? ""];
  if (limit) return limit;
  return describeApiError(error, fallback, MIGRATION_ERROR_BY_CODE);
}

/** 실행과 재처리는 사무소의 실행 자리를 공유한다. 미리보기 등 다른 429에는 이 설명을 쓰지 않는다. */
export function describeExecutionError(error: unknown, fallback: string) {
  if (error instanceof ApiError && error.status === 429 && error.code === "RATE_LIMITED") {
    return "잠시 실행할 수 없습니다. 가져오기 이력에서 진행 중인 작업을 확인하고, 작업이 끝나거나 잠시 지난 뒤 다시 시도해 주세요.";
  }
  return describeMigrationError(error, fallback);
}

/** 실패한 줄 파일 내려받기 실패 안내. 서버 문장은 읽지 않는다. */
export function describeFailedRowsDownloadError(error: unknown): string {
  if (error instanceof FailedRowsDownloadError) {
    if (error.reason === "timeout") {
      return "파일을 받는 시간이 길어져 중단했습니다. 저장된 파일은 없습니다. 잠시 후 다시 내려받아 주세요.";
    }
    if (error.reason === "retry-unavailable") {
      return "지금은 재업로드용 파일을 받을 수 없습니다. 이 화면에서 실패한 줄을 고쳐 다시 처리해 주세요.";
    }
    if (error.reason === "network") {
      return "인터넷 연결을 확인한 뒤 다시 눌러 주세요.";
    }
    if (error.reason === "not-csv") {
      return "받은 내용이 CSV 파일이 아니어서 저장하지 않았습니다. 잠시 후 다시 눌러 주세요.";
    }
    if (error.status === 401 || error.status === 403) {
      return "내려받을 권한이 없거나 로그인이 끝났습니다. 다시 로그인한 뒤 눌러 주세요.";
    }
    if (error.status === 404) {
      return "이 가져오기 작업의 실패한 줄 파일을 찾을 수 없습니다. 화면을 새로 고친 뒤 다시 눌러 주세요.";
    }
  }
  return "실패한 줄 파일을 내려받지 못했습니다. 잠시 후 다시 눌러 주세요.";
}

/** 서버가 값 검사로 가린 칸에 채워 보내는 문구. 이 문구를 값으로 다시 저장하지 않는다. */
export const HIDDEN_VALUE_TEXT = "[저장할 수 없는 정보라 표시하지 않음]";

/** 원본 열을 메모에 보존한 값을 열 단위로 고칠 때 쓰는 필드 키 접두어. */
export const EXTRA_FIELD_PREFIX = "extra:";

export function isExtraField(field: string): boolean {
  return field.startsWith(EXTRA_FIELD_PREFIX);
}

/** 보존 열 필드는 원본 열 이름 뒤에 '(추가 정보)'를 붙여 보여 준다. */
export function correctionFieldLabel(field: string, label: string): string {
  return isExtraField(field) ? `${label}(추가 정보)` : label;
}

/** 서버 문장 대신 앱이 직접 쓰는, 보존 열 오류의 고치는 방법. 어느 열인지는 서버가 준 사유(열 이름 포함)가 알려 준다. */
export const EXTRA_ISSUE_FIX: Record<string, string> = {
  EXTRA_INFO_TOO_LONG:
    "메모로 합친 글이 너무 깁니다. 값이 긴 열의 내용을 줄이거나, 남길 필요가 없는 열은 가져오기 설정에서 '제외'로 바꿔 주세요. 글자는 자르지 않습니다.",
  EXTRA_INFO_SENSITIVE:
    "주민등록번호·카드·계좌번호처럼 저장할 수 없는 정보로 보입니다. 아래 칸에서 값을 지우거나 바꿔 저장하세요. 가려진 문구는 그대로 저장되지 않습니다.",
  EXTRA_INFO_HTML: "'<', '>' 같은 태그 문자를 지우고 일반 글자만 입력해 주세요.",
};

/** 서버는 다시 처리할 때 실패한 줄과 함께 아직 처리하지 않은 줄도 모두 가져온다. 버튼과 안내가 그 범위를 그대로 말하게 한다. */
export function retryRowsLabel(
  counts: { failed: number; unprocessed: number } | null | undefined,
): string {
  if (!counts || counts.unprocessed === 0) return "실패한 줄만 다시 처리";
  return counts.failed === 0 ? "남은 줄 이어서 처리" : "실패한 줄과 남은 줄 처리";
}

export function retryRowsNotice({
  failed,
  unprocessed,
}: {
  failed: number;
  unprocessed: number;
}): string | undefined {
  return failed > 0 && unprocessed > 0
    ? `실패한 ${failed}줄과 함께 아직 처리하지 않은 ${unprocessed}줄도 가져옵니다. 실패한 줄만 골라 처리할 수는 없습니다.`
    : undefined;
}
