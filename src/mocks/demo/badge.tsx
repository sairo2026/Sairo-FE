"use client";

import { usePathname } from "next/navigation";
import { DEMO_MARKER } from "./marker";

/** 시연 빌드의 모든 화면 왼쪽 아래에 붙는 작은 표시. 대화상자(z-50)보다 아래에 둔다. */
export const DEMO_BADGE_LABEL = "시연 데이터 화면입니다. 실제 고객 정보가 아닙니다.";

const ROLE_STORAGE_KEY = "sairo-mock-office-role";

const ROLES = [
  { value: "OWNER", label: "대표" },
  { value: "AGENT", label: "공인중개사" },
  { value: "DEPUTY", label: "중개보조원" },
] as const;

/** 가입 단계를 처음부터 보여 주는 입장. 저장소 값은 모의 서버의 접근 상태 이름과 같다. */
const JOURNEYS = [
  { value: "NEW", label: "신규 가입자 (사무소 등록 전)" },
  { value: "OWNER_REVIEW", label: "심사 중 대표" },
  { value: "OWNER_UNPAID", label: "결제 전 대표 (승인 완료)" },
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

/** 로그인 전 공개 화면. 시연에서는 카카오 인증이 동작하지 않으므로 역할로 바로 입장하는 안내를 함께 보여 준다. */
function isPublicEntryPath(pathname: string | null): boolean {
  if (pathname === null) return false;
  return pathname === "/" || pathname.startsWith("/login") || pathname.startsWith("/signup");
}

function DemoEntryPanel({ active }: { active: string }) {
  return (
    <section
      aria-label="시연 입장"
      className="fixed right-4 bottom-14 left-4 z-[46] mx-auto flex max-w-md flex-col gap-3 rounded-card-flat border border-status-warning-text/40 bg-white p-4 shadow-lg"
    >
      <p className="text-body font-bold text-ink">시연 환경입니다</p>
      <p className="text-caption text-ink-2">
        카카오 본인 인증은 시연에서 동작하지 않습니다. 아래 역할을 누르면 로그인 없이 시연 데이터
        화면으로 입장합니다. 로그인·회원가입 화면은 둘러보기용입니다.
      </p>
      <div role="group" aria-label="시연 역할로 입장" className="flex flex-wrap gap-2">
        {ROLES.map((role) => (
          <button
            key={role.value}
            type="button"
            data-demo-entry={role.value}
            aria-pressed={active === role.value}
            onClick={() => switchRole(role.value)}
            className="min-h-11 flex-1 rounded-control bg-primary px-3 text-body font-semibold text-white hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {role.label} 입장
          </button>
        ))}
      </div>
      <p className="text-caption font-semibold text-ink">가입부터 보여 주기</p>
      <div role="group" aria-label="시연 가입 단계로 입장" className="flex flex-col gap-2">
        {JOURNEYS.map((journey) => (
          <button
            key={journey.value}
            type="button"
            data-demo-entry={journey.value}
            onClick={() => switchRole(journey.value)}
            className="min-h-11 rounded-control border border-primary bg-primary-soft px-3 text-left text-body font-semibold text-primary hover:bg-primary-line focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {journey.label}
          </button>
        ))}
      </div>
    </section>
  );
}

export function DemoBadge() {
  const active = typeof window === "undefined" ? "OWNER" : currentRole();
  const pathname = usePathname();
  return (
    <>
      {isPublicEntryPath(pathname) ? <DemoEntryPanel active={active} /> : null}
      <DemoBadgePill active={active} pathname={pathname} />
    </>
  );
}

/** 구독·결제와 사무소 등록 화면에서 시연 중 결제가 실제로 일어나는 것처럼 보이지 않게 하는 한 줄. */
function isPaymentPath(pathname: string | null): boolean {
  if (pathname === null) return false;
  return pathname.startsWith("/billing") || pathname.startsWith("/office");
}

function DemoBadgePill({ active, pathname }: { active: string; pathname: string | null }) {
  return (
    <>
      {isPaymentPath(pathname) ? (
        <p
          role="status"
          className="pointer-events-none fixed bottom-[calc(3.5rem+var(--bottom-bar))] left-3 z-[45] max-w-[min(22rem,calc(100vw-1.5rem))] rounded-control border border-status-warning-text/40 bg-status-warning-bg px-3 py-1 text-caption font-medium text-status-warning-text shadow-sm"
        >
          시연 화면입니다. 실제 결제는 일어나지 않습니다.
        </p>
      ) : null}
      <DemoBadgeBar active={active} />
    </>
  );
}

function DemoBadgeBar({ active }: { active: string }) {
  return (
    <div
      role="note"
      aria-label={DEMO_BADGE_LABEL}
      data-demo-badge={DEMO_MARKER}
      className="pointer-events-none fixed bottom-[calc(0.75rem+var(--bottom-bar))] left-3 z-[45] flex items-center gap-1 rounded-full border border-status-warning-text/40 bg-status-warning-bg px-3 py-1 text-caption font-medium text-status-warning-text shadow-sm"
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
