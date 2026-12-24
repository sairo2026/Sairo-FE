/**
 * 대표·직원 두 역할 체계의 법적 고지 화면 문구(확정안 v1).
 *
 * - 문구와 버전은 이 모듈 한 곳에서만 정한다. 약관·처리방침 본문(`src/shared/legal/documents/**`)은 해시가
 *   고정되어 있어 여기서 건드리거나 가져오지 않는다. 문구를 한 글자라도 바꾸면 LEGAL_NOTICE_VERSION을 올린다.
 * - 경로 코드(LEGAL_NOTICE_PATH)와 항목 코드(itemCode)는 서버 확인 기록의 키와 같은 값이다.
 * - 서로 다른 버전의 확인을 섞지 않는다. 확인은 (경로, 버전)별로만 유효하다.
 */

/**
 * DOCS 확정본의 문구 버전. 서버 카탈로그의 버전과 같으면 문구도 같아야 하고(catalog.ts가 대조한다), 서버 버전이 더 새로우면
 * 화면은 서버 카탈로그 문구를 쓴다.
 */
export const LEGAL_NOTICE_VERSION = "2026-12-24.v1";

export const LEGAL_NOTICE_PATH = {
  SIGNUP: "SIGNUP",
  OFFICE_REGISTER: "OFFICE_REGISTER",
  STAFF_REQUEST: "STAFF_REQUEST",
  INVITE_ACCEPT: "INVITE_ACCEPT",
  STAFF_APPROVE: "STAFF_APPROVE",
  EXISTING_USER_NOTICE: "EXISTING_USER_NOTICE",
} as const;

export type LegalNoticePath = (typeof LEGAL_NOTICE_PATH)[keyof typeof LEGAL_NOTICE_PATH];

export type LegalNotice = {
  path: LegalNoticePath;
  itemCode: string;
  version: string;
  title: string;
  body: string;
  /** 확인 체크박스 라벨. 확인 버튼으로 받는 고지(⑥)에는 없다. */
  checkLabel?: string;
};

/** ① 회원가입 */
export const SIGNUP_NOTICE: LegalNotice = {
  path: LEGAL_NOTICE_PATH.SIGNUP,
  itemCode: "LN_SIGNUP_ROLE_SCOPE",
  version: LEGAL_NOTICE_VERSION,
  title: "서비스 이용 권한 안내",
  body: "사이로는 공인중개사무소의 업무와 정보 관리를 돕는 소프트웨어 서비스입니다. 이용자를 대신해 부동산 중개행위를 하거나 공인중개사 자격을 부여하지 않습니다. 사이로에서 정해지는 계정 역할(대표·직원)과 기능 이용 권한은 법에 따른 중개행위 권한과 별개입니다.",
  checkLabel: "위 내용을 확인했습니다.",
};

/** ② 사무소 등록(대표) */
export const OFFICE_REGISTER_NOTICE: LegalNotice = {
  path: LEGAL_NOTICE_PATH.OFFICE_REGISTER,
  itemCode: "LN_OFFICE_OWNER_DUTY",
  version: LEGAL_NOTICE_VERSION,
  title: "사무소 대표 안내",
  body: "사무소 대표는 공인중개사법 등 관계 법령에 따른 의무를 지킬 책임이 있습니다. 직원의 고용 신고, 법으로 정한 인원 제한, 직원의 업무 범위 관리가 여기에 포함됩니다. 직원의 업무상 행위에 대한 책임은 사무소 대표에게 있을 수 있습니다. 사이로는 고용 신고를 대신하거나 직원의 자격·인원 제한을 확인하거나 보증하지 않습니다.",
  checkLabel: "사무소 대표로서 위 내용을 확인했습니다.",
};

const STAFF_ACCOUNT_TITLE = "직원 계정 안내";
const STAFF_ACCOUNT_BODY =
  "직원 계정은 사이로 서비스를 이용하는 권한입니다. 공인중개사 자격이나 중개행위 권한을 주지 않습니다. 실제 업무 범위는 관계 법령과 사무소 대표의 지시를 따릅니다.";
const STAFF_ACCOUNT_ITEM_CODE = "LN_STAFF_ACCOUNT_SCOPE";

/** ③ 직원의 참여 요청 */
export const STAFF_REQUEST_NOTICE: LegalNotice = {
  path: LEGAL_NOTICE_PATH.STAFF_REQUEST,
  itemCode: STAFF_ACCOUNT_ITEM_CODE,
  version: LEGAL_NOTICE_VERSION,
  title: STAFF_ACCOUNT_TITLE,
  body: STAFF_ACCOUNT_BODY,
  checkLabel: "위 내용을 확인했습니다.",
};

/** ④ 초대 수락. ③과 같은 문구이며 경로 코드만 다르다. */
export const INVITE_ACCEPT_NOTICE: LegalNotice = {
  path: LEGAL_NOTICE_PATH.INVITE_ACCEPT,
  itemCode: STAFF_ACCOUNT_ITEM_CODE,
  version: LEGAL_NOTICE_VERSION,
  title: STAFF_ACCOUNT_TITLE,
  body: STAFF_ACCOUNT_BODY,
  checkLabel: "위 내용을 확인했습니다.",
};

/** ⑤ 대표의 직원 승인 */
export const STAFF_APPROVE_NOTICE: LegalNotice = {
  path: LEGAL_NOTICE_PATH.STAFF_APPROVE,
  itemCode: "LN_APPROVE_RESPONSIBILITY",
  version: LEGAL_NOTICE_VERSION,
  title: "직원 승인 안내",
  body: "승인하면 이 직원은 사무소의 고객·매물 정보를 이용할 수 있고 사무소 등록 정보도 볼 수 있습니다. 직원의 자격, 고용 신고, 업무 범위를 관리할 책임은 사무소에 있으며 사이로는 이를 확인하지 않습니다.",
  checkLabel: "위 내용을 확인했습니다.",
};

/** ⑥ 기존 이용자 변경 고지. 체크박스 없이 확인 버튼으로 받는다. */
export const ROLE_CHANGE_NOTICE: LegalNotice = {
  path: LEGAL_NOTICE_PATH.EXISTING_USER_NOTICE,
  itemCode: "LN_ROLE_CHANGE_NOTICE",
  version: LEGAL_NOTICE_VERSION,
  title: "계정 역할 변경 안내",
  body: "사이로의 계정 역할이 대표와 직원 두 가지로 단순해졌습니다. 기존에 입력된 자격·고용 관련 기록은 삭제되지 않으며 대표만 볼 수 있습니다. 사이로의 계정 역할은 소프트웨어 이용 권한이며 법적 자격이나 중개행위 권한과 별개입니다.",
};
