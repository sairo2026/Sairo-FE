import { DEMO_MARKER } from "./marker";

/** 시연 빌드의 모든 화면 왼쪽 아래에 붙는 작은 표시. 클릭을 가로채지 않고 대화상자(z-50)보다 아래에 둔다. */
export const DEMO_BADGE_LABEL = "시연 데이터 화면입니다. 실제 고객 정보가 아닙니다.";

export function DemoBadge() {
  return (
    <div
      role="note"
      aria-label={DEMO_BADGE_LABEL}
      data-demo-badge={DEMO_MARKER}
      className="pointer-events-none fixed bottom-3 left-3 z-[45] rounded-full border border-status-warning-text/40 bg-status-warning-bg px-3 py-1 text-caption font-medium text-status-warning-text shadow-sm select-none"
    >
      시연 데이터
    </div>
  );
}
