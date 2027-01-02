export const EXPORT_COPY = {
  title: "내보내기",
  description: "사이로에 있는 데이터를 파일로 내려받습니다.",
  createTitle: "내보내기 만들기",
  scopeLabel: "내보낼 범위",
  scopeFull: "전체 자료와 첨부 (대표 전용, 본인 확인 필요)",
  scopeTables: "표 선택",
  tablesLabel: "내보낼 표",
  tablesRequired: "내보낼 표를 하나 이상 선택해 주세요.",
  noAllowedTables:
    "대표가 허용한 표가 없어 내려받을 수 있는 데이터가 없습니다. 대표에게 허용을 요청해 주세요.",
  submit: "내보내기 만들기",
  creating: "내보내기를 만들고 있습니다. 완료되면 이 화면에서 내려받을 수 있습니다.",
  completed: "내보내기가 완료되었습니다.",
  download: "파일 내려받기",
  downloadNote:
    "파일을 받을 때마다 현재 권한과 유효 기간을 확인합니다. 내려받은 ZIP 안에는 표별 CSV가 들어 있습니다.",
  failedFullHint:
    "사진과 계약 서류가 많으면 전체 자료를 한 파일로 만들지 못할 수 있습니다. 급한 자료는 '표 선택'으로 먼저 내보내 주세요.",
  failed: (reason: string | null | undefined) =>
    `내보내기를 만들지 못했습니다.${reason ? ` ${reason}` : ""} 다시 만들어 주세요.`,
  expired: "내보내기 파일이 만료되어 삭제되었습니다. 다시 만들어 주세요.",
  fileExpires: (at: string) => `파일은 ${at}에 삭제됩니다.`,
  historyTitle: "최근 내보내기",
  historyEmpty: "최근 24시간 안에 만든 내보내기가 없습니다.",
  historyNote: "파일은 24시간 뒤 삭제되므로 이력에는 삭제 전 파일만 보입니다.",
  openLink: "파일 상태 보기",
  policyTitle: "직원에게 허용할 표",
  policyIntro:
    "선택한 표만 직원이 내려받을 수 있습니다. 저장하면 선택한 목록이 허용 목록 전체를 대신합니다.",
  policySave: "허용 목록 저장",
  policySaved: (labels: string) => `허용 목록을 저장했습니다. 현재 허용: ${labels || "없음"}`,
  returnGuide: "소속이 해제된 뒤에는 자료 반환 안내에서 내려받을 수 있습니다.",
  scopeFullLabel: "전체",
  scopeTablesLabel: "표",
} as const;
