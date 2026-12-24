import { IMPORT_MONTHLY_LIMIT } from "@/features/migration/model/labels";

/**
 * 시연 전용 월 실행 한도. 시험 자료를 여러 번 이전해 볼 수 있도록 넉넉히 둔다.
 * 실제 서비스의 한도(IMPORT_MONTHLY_LIMIT)는 바꾸지 않으며 시연 화면 안에서만 이 값으로 시작한다.
 */
export const DEMO_IMPORT_MONTHLY_LIMIT = 30;

/** 시험 자료 패널과 한도 표시 주변에 보이는 안내. 화면의 '월 5회'는 실제 서비스 기준이다. */
export const DEMO_IMPORT_LIMIT_NOTICE = `시연 전용: 이번 달 직접 실행 ${DEMO_IMPORT_MONTHLY_LIMIT}회 / 실제 서비스는 월 ${IMPORT_MONTHLY_LIMIT}회입니다. 아래 파일 선택 칸의 '월 ${IMPORT_MONTHLY_LIMIT}회'는 실제 서비스 기준이며, 시연에서는 ${DEMO_IMPORT_MONTHLY_LIMIT}회까지 실행해 볼 수 있습니다.`;
