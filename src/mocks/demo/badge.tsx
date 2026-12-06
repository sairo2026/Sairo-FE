"use client";

import { DEMO_MARKER } from "./marker";

/** 시연 빌드의 모든 화면 왼쪽 아래에 붙는 작은 표시. 대화상자(z-50)보다 아래에 둔다. */
export const DEMO_BADGE_LABEL = "시연 데이터 화면입니다. 실제 고객 정보가 아닙니다.";

const ROLE_STORAGE_KEY = "sairo-mock-office-role";

const ROLES = [
  { value: "OWNER", label: "대표" },
  { value: "AGENT", label: "공인중개사" },
  { value: "DEPUTY", label: "중개보조원" },
] as const;

function currentRole(): string {
  try {
    const stored = window.localStorage.getItem(ROLE_STORAGE_KEY);
    return ROLES.some((role) => role.value === stored) ? (stored as string) : "OWNER";
  } catch {
    return "OWNER";
  }
}

/** 화면 데이터와 메뉴가 역할로 정해지므로 저장 뒤 홈을 다시 불러 시연 데이터를 새로 채운다. */
function switchRole(value: string) {
  try {
    window.localStorage.setItem(ROLE_STORAGE_KEY, value);
  } catch {
    return;
  }
  window.location.assign(new URL("/home", window.location.origin).href);
}

export function DemoBadge() {
  const active = typeof window === "undefined" ? "OWNER" : currentRole();
  return (
    <div
      role="note"
      aria-label={DEMO_BADGE_LABEL}
      data-demo-badge={DEMO_MARKER}
      className="pointer-events-none fixed bottom-3 left-3 z-[45] flex items-center gap-1 rounded-full border border-status-warning-text/40 bg-status-warning-bg px-3 py-1 text-caption font-medium text-status-warning-text shadow-sm"
    >
      <span className="select-none">시연 데이터</span>
      <span aria-hidden="true" className="px-1">
        ·
      </span>
      <div role="group" aria-label="시연 역할 전환" className="pointer-events-auto flex gap-1">
        {ROLES.map((role) => (
          <button
            key={role.value}
            type="button"
            aria-pressed={active === role.value}
            onClick={() => switchRole(role.value)}
            className="min-h-7 rounded-full px-2 text-caption hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary aria-pressed:bg-white aria-pressed:font-bold"
          >
            {role.label}
          </button>
        ))}
      </div>
    </div>
  );
}
