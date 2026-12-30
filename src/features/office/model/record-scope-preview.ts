export type StaffScope = "ALL" | "ASSIGNED_AND_SHARED";

export const STAFF_SCOPE_LABEL: Record<StaffScope, string> = {
  ALL: "사무소 전체",
  ASSIGNED_AND_SHARED: "담당하거나 공유받은 기록만",
};

export type ScopeRow = { key: string; title: string } & Record<StaffScope, string>;

/** 범위마다 달라지는 점. 서버가 정한 규칙을 그대로 옮긴 것이라 규칙이 바뀌면 함께 고친다. */
export const SCOPE_ROWS: readonly ScopeRow[] = [
  {
    key: "view",
    title: "보기",
    ALL: "사무소의 고객·매물·계약·방문·업무를 모두 봅니다.",
    ASSIGNED_AND_SHARED:
      "담당하거나 공유받은 고객·매물·업무와, 담당하는 계약·방문만 봅니다. 나머지는 목록·검색·건수에 나오지 않습니다.",
  },
  {
    key: "edit",
    title: "수정",
    ALL: "지금처럼 모든 기록을 수정합니다.",
    ASSIGNED_AND_SHARED:
      "담당하는 기록은 수정·보관·공유할 수 있습니다. 공유받은 기록은 보기만 하고, 공유할 때 '수정 허용'을 켠 사람만 내용을 고칩니다.",
  },
  {
    key: "export",
    title: "내보내기·가져오기",
    ALL: "대표가 허용한 표를 내보냅니다. 가져오기는 권한을 받은 직원만 합니다.",
    ASSIGNED_AND_SHARED: "지금은 직원이 내보내기와 가져오기를 쓸 수 없습니다.",
  },
  {
    key: "totals",
    title: "월말결산",
    ALL: "직원도 월말결산을 봅니다.",
    ASSIGNED_AND_SHARED: "직원은 월말결산을 볼 수 없습니다.",
  },
  {
    key: "links",
    title: "연결된 고객·매물 이름",
    ALL: "이름이 그대로 보입니다.",
    ASSIGNED_AND_SHARED:
      "볼 수 없는 기록은 '권한 없는 고객', '권한 없는 매물'로 보입니다. 담당하는 계약의 당사자 이름은 그대로 보이지만, 볼 수 없는 고객의 상세는 열 수 없습니다.",
  },
  {
    key: "duplicates",
    title: "중복 확인",
    ALL: "겹치는 고객과 매물을 보여 줍니다.",
    ASSIGNED_AND_SHARED:
      "볼 수 없는 기록과 겹치면 누구의 어떤 기록인지 알리지 않고 대표에게 확인하라고만 안내합니다.",
  },
];

/** 범위를 골라도 달라지지 않는 점과, 바꾸기 전에 알아야 할 점. */
export const SCOPE_NOTES: readonly string[] = [
  "대표는 어느 쪽을 골라도 모든 기록을 보고 수정합니다.",
  "중개보조원의 기존 제한은 그대로이며, 범위를 좁히면 지금은 내보내기·가져오기·월말결산도 막힙니다.",
  "계약과 방문 조율은 공유할 수 없어 담당자만 봅니다.",
  "담당자를 바꾸거나 공유를 해제하면 그 직원은 바로 볼 수 없게 됩니다.",
];
