export const CUSTOMER_COLLECTION_COPY = {
  sourceHint: "이 고객 정보를 어떤 경로로 받았는지 적어 주세요. 예 방문상담, 전화문의.",
  basisHint:
    "이 고객 정보를 처리하는 근거를 골라 주세요. 선택지는 동의, 계약 이행, 법령상 의무, 정당한 이익, 그 밖의 법령 근거입니다.",
  basisMissing: "처리 근거를 선택해 주세요.",
  retentionHint:
    "이 고객 정보를 얼마 동안 보관할지 선택해 주세요. 보관 기한이 지나면 파기 대상으로 표시됩니다. 계약서처럼 법령에서 보존 기간이 정해진 서류는 별도 기간이 적용됩니다.",
  retentionMissing:
    "보관 기한을 선택해 주세요. 기한을 정하지 않으면 고객 정보를 저장할 수 없습니다.",
  memoGuide:
    "업무 메모에 건강, 종교, 정치 성향 같은 민감한 정보와 전체 계좌번호를 입력하지 말아 주세요.",
  /** 고객 등록 화면 하단 안내. 수집 사실·이용 목적·보관 기간을 정보주체에게 알릴 책임은 사무소에 있다. */
  subjectNoticeResponsibility:
    "고객 정보를 등록하면 그 고객에게 수집 사실, 이용 목적, 보관 기간을 알릴 책임은 사무소에 있습니다.",
  /** 시스템이 자동으로 삭제한다고 단정하지 않는다. 삭제나 기한 연장은 사무소가 직접 한다. */
  retentionDueNotice: (date: string) =>
    `보관 기한이 ${date}입니다. 기한이 지나면 사무소에서 삭제하거나 기한을 연장해 주세요.`,
  retentionExpiredNotice: (date: string) =>
    `보관 기한(${date})이 지났습니다. 사무소에서 삭제하거나 기한을 연장해 주세요.`,
} as const;

/** 보관 기한이 이 일수 이내로 다가오거나 이미 지났으면 고객 상세에 보관 기한 안내를 보인다. 표시용 임시 기준이며 서버 알림·자동 삭제가 아니다. */
export const DESTROY_NOTICE_LEAD_DAYS = 30;

/** retentionUntil은 서울 기준 날짜(YYYY-MM-DD)다. 그 날 0시(서울)와 지금의 차가 안내 기준 이내이면 참이다. */
export function isDestroyNoticeDue(retentionUntil: string, nowMs: number): boolean {
  const end = Date.parse(`${retentionUntil}T00:00:00+09:00`);
  if (Number.isNaN(end)) return false;
  return end - nowMs <= DESTROY_NOTICE_LEAD_DAYS * 86_400_000;
}

/** 보관 기한 날짜가 서울 기준으로 이미 지났으면 참이다(기한 당일은 아직 지난 것이 아니다). */
export function isRetentionExpired(retentionUntil: string, nowMs: number): boolean {
  const end = Date.parse(`${retentionUntil}T00:00:00+09:00`);
  if (Number.isNaN(end)) return false;
  return nowMs >= end + 86_400_000;
}
