/**
 * 운영 서버 GET /api/legal-notices/catalog 응답의 사본(2026-12-24, BE #798 배포본). 시험 전용이다.
 * notices.ts의 DOCS 확정본·시험용 모의 카탈로그와 글자까지 같은지, 내용 해시가 제목·본문·확인 문구에서 나오는지
 * 대조해 문구가 어긋나는 것을 잡는다. 서버 문구가 바뀌면(버전 상승) 이 사본과 notices.ts를 함께 갱신한다.
 */
export const PRODUCTION_CATALOG_SNAPSHOT = {
  items: [
    {
      routeCode: "SIGNUP",
      itemCode: "LN_SIGNUP_ROLE_SCOPE",
      version: "2026-12-24.v1",
      title: "서비스 이용 권한 안내",
      body: "사이로는 공인중개사무소의 업무와 정보 관리를 돕는 소프트웨어 서비스입니다. 이용자를 대신해 부동산 중개행위를 하거나 공인중개사 자격을 부여하지 않습니다. 사이로에서 정해지는 계정 역할(대표·직원)과 기능 이용 권한은 법에 따른 중개행위 권한과 별개입니다.",
      confirmText: "위 내용을 확인했습니다.",
      confirmationMethod: "CHECKBOX",
      contentHash: "070a3d6d220cf13629e2ecca439b38b3310488c5056f11b763bae51fdec2bb34",
    },
    {
      routeCode: "OFFICE_REGISTER",
      itemCode: "LN_OFFICE_OWNER_DUTY",
      version: "2026-12-24.v1",
      title: "사무소 대표 안내",
      body: "사무소 대표는 공인중개사법 등 관계 법령에 따른 의무를 지킬 책임이 있습니다. 직원의 고용 신고, 법으로 정한 인원 제한, 직원의 업무 범위 관리가 여기에 포함됩니다. 직원의 업무상 행위에 대한 책임은 사무소 대표에게 있을 수 있습니다. 사이로는 고용 신고를 대신하거나 직원의 자격·인원 제한을 확인하거나 보증하지 않습니다.",
      confirmText: "사무소 대표로서 위 내용을 확인했습니다.",
      confirmationMethod: "CHECKBOX",
      contentHash: "04995c3f3af827677b88a1bc2a142eb193393f272b99c66eaae0c77cfd1e45ff",
    },
    {
      routeCode: "STAFF_REQUEST",
      itemCode: "LN_STAFF_ACCOUNT_SCOPE",
      version: "2026-12-24.v1",
      title: "직원 계정 안내",
      body: "직원 계정은 사이로 서비스를 이용하는 권한입니다. 공인중개사 자격이나 중개행위 권한을 주지 않습니다. 실제 업무 범위는 관계 법령과 사무소 대표의 지시를 따릅니다.",
      confirmText: "위 내용을 확인했습니다.",
      confirmationMethod: "CHECKBOX",
      contentHash: "9954b40a8cbadd0dcf0f9a099d25eb87a1e7aba081372a9fef86ef377cb39db7",
    },
    {
      routeCode: "INVITE_ACCEPT",
      itemCode: "LN_STAFF_ACCOUNT_SCOPE",
      version: "2026-12-24.v1",
      title: "직원 계정 안내",
      body: "직원 계정은 사이로 서비스를 이용하는 권한입니다. 공인중개사 자격이나 중개행위 권한을 주지 않습니다. 실제 업무 범위는 관계 법령과 사무소 대표의 지시를 따릅니다.",
      confirmText: "위 내용을 확인했습니다.",
      confirmationMethod: "CHECKBOX",
      contentHash: "9954b40a8cbadd0dcf0f9a099d25eb87a1e7aba081372a9fef86ef377cb39db7",
    },
    {
      routeCode: "STAFF_APPROVE",
      itemCode: "LN_APPROVE_RESPONSIBILITY",
      version: "2026-12-24.v1",
      title: "직원 승인 안내",
      body: "승인하면 이 직원은 사무소의 고객·매물 정보를 이용할 수 있고 사무소 등록 정보도 볼 수 있습니다. 직원의 자격, 고용 신고, 업무 범위를 관리할 책임은 사무소에 있으며 사이로는 이를 확인하지 않습니다.",
      confirmText: "위 내용을 확인했습니다.",
      confirmationMethod: "CHECKBOX",
      contentHash: "6ad52511d19086edba6593788b9c7050052d9d02e4ce10c6cb2339351713fbe4",
    },
    {
      routeCode: "EXISTING_USER_NOTICE",
      itemCode: "LN_ROLE_CHANGE_NOTICE",
      version: "2026-12-24.v1",
      title: "계정 역할 변경 안내",
      body: "사이로의 계정 역할이 대표와 직원 두 가지로 단순해졌습니다. 기존에 입력된 자격·고용 관련 기록은 삭제되지 않으며 대표만 볼 수 있습니다. 사이로의 계정 역할은 소프트웨어 이용 권한이며 법적 자격이나 중개행위 권한과 별개입니다.",
      confirmText: "확인",
      confirmationMethod: "BUTTON",
      contentHash: "7016cb9c66a3c4f24daec4fa2d3ad2c01e49d4b745e1038e59c25263205d98e6",
    },
  ],
} as const;
