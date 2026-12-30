export const EXPORT_SCHEDULE_COPY = {
  title: "정기 내보내기",
  rules: [
    "대표만 예약할 수 있습니다. 예약을 저장할 때와 정기 파일을 받을 때 본인 확인이 필요합니다.",
    "파일은 만들기 시작한 때부터 24시간만 보관합니다. 준비되면 앱 안 알림으로 알리며 메일은 보내지 않습니다.",
    "24시간 안에 받지 못했으면 같은 표로 다시 만들 수 있습니다.",
    "고른 표의 모든 기록을 담습니다. 첨부 파일은 들어가지 않고 기간은 정할 수 없습니다.",
  ],
  loading: "정기 내보내기 예약을 불러오는 중입니다.",
  loadFailed: "정기 내보내기 예약을 불러오지 못했습니다.",
  state: "예약 상태",
  notSaved: "예약하지 않음",
  nextRun: "다음 실행",
  noNextRun: "예정 없음",
  tables: "내보낼 표",
  scheduledBy: "예약한 사람",
  unknownMember: "이름을 확인할 수 없는 구성원",
  create: "정기 내보내기 예약",
  change: "예약 바꾸기",
  restart: "다시 예약",
  stop: "예약 멈추기",
  restricted:
    "지금은 사무소 이용이 제한되어 예약을 만들거나 바꿀 수 없습니다. 멈추기는 할 수 있습니다.",
  frequency: "주기",
  monthly: "매달 1일",
  quarterly: "분기 첫날 (1월, 4월, 7월, 10월 1일)",
  timeNote: "시각은 새벽 1시에서 6시 사이로 자동으로 정해집니다.",
  tablesRequired: "내보낼 표를 하나 이상 선택해 주세요.",
  save: "예약 저장",
  close: "취소",
  saved: "정기 내보내기를 예약했습니다.",
  stopped: "정기 내보내기를 멈췄습니다.",
  stopTitle: "정기 내보내기를 멈출까요?",
  stopMessage:
    "다음 실행부터 파일을 만들지 않습니다. 이미 만들어진 파일은 보관 기간 안에 받을 수 있습니다. 다시 예약하려면 본인 확인이 필요합니다.",
  conflict:
    "다른 곳에서 예약이 바뀌어 저장하지 않았습니다. 위의 최신 예약을 확인한 뒤 필요하면 다시 바꿔 주세요.",
  unverified:
    "지금 예약 상태를 읽지 못했습니다. 위의 내용은 마지막으로 확인한 것이라 실제와 다를 수 있습니다.",
  verify: "예약 상태 다시 확인",
  saveUnknown: "예약이 저장됐는지 확인하지 못했습니다. 위의 예약 상태를 확인해 주세요.",
  identityNotDone: "본인 확인을 마치지 않아 예약을 저장하지 않았습니다.",
  lastRun: "지난 실행",
  noLastRun: "아직 실행한 적이 없습니다.",
  scheduledFor: "실행 예정이던 때",
  completedAt: "파일을 만든 때",
  expiresAt: "받을 수 있는 기한",
  receive: "파일 받기",
  openStatus: "상태 보기",
  missed: "보관 기간이 지나 파일이 삭제되었습니다. 필요하면 같은 표로 다시 만들어 주세요.",
  recreate: "같은 표로 다시 만들기",
  recreateNote: "다시 만든 파일은 직접 만든 내보내기로 처리합니다.",
  scheduledMark: "정기",
  fileIdentity: "정기 내보내기 파일은 본인 확인을 한 뒤 받을 수 있습니다.",
  fileIdentityAction: "본인 확인하고 받기",
  fileIdentityNotDone: "본인 확인을 마치지 않아 파일을 받지 않았습니다.",
} as const;

export const EXPORT_FREQUENCIES = [
  { value: "MONTHLY", label: EXPORT_SCHEDULE_COPY.monthly },
  { value: "QUARTERLY", label: EXPORT_SCHEDULE_COPY.quarterly },
] as const;

const STOPPED_REASON: Record<string, string> = {
  OWNER_STOPPED: "대표가 멈췄습니다.",
  OWNER_CHANGED: "예약한 대표의 권한이 바뀌어 멈췄습니다. 계속 받으려면 다시 예약해 주세요.",
  OFFICE_RESTRICTED: "사무소 이용이 제한되어 멈췄습니다. 제한이 풀린 뒤 다시 예약해 주세요.",
  OFFICE_CLOSED: "구독이나 사무소가 종료되어 멈췄습니다.",
};

export function exportFrequencyLabel(frequency: string | null): string {
  return EXPORT_FREQUENCIES.find((item) => item.value === frequency)?.label ?? "정해진 주기";
}

export function exportScheduleStateText(schedule: {
  saved: boolean;
  enabled: boolean;
  frequency: string | null;
  stoppedReason: string | null;
}): string {
  if (!schedule.saved) return EXPORT_SCHEDULE_COPY.notSaved;
  if (schedule.enabled) return `켜짐 · ${exportFrequencyLabel(schedule.frequency)}`;
  return STOPPED_REASON[schedule.stoppedReason ?? ""] ?? "멈춰 있습니다.";
}
