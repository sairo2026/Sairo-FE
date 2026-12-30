"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useFocusTrapDialog } from "@/shared/hooks/use-focus-trap-dialog";
import { useKeyboardOpen } from "@/shared/hooks/use-keyboard-open";
import { cn } from "@/shared/lib/cn";

type NavItem = { key: string; label: string; href: string };

export type MobileTabBarProps = {
  tabs: readonly NavItem[];
  work: readonly NavItem[];
  manage: readonly NavItem[];
  activeKey: string | null;
  /** 결제 등 관리 화면부터 확인해야 하는 상태면 관리 메뉴를 펼쳐 둔다. */
  opensManage?: boolean;
  /** 넓은 화면에서 대신 쓰는 메뉴의 id. 더보기를 연 채 화면이 넓어지면 초점을 이곳으로 옮긴다. */
  wideMenuId?: string;
};

/** 왼쪽 메뉴로 바뀌는 너비. Tailwind의 lg와 같다. */
const WIDE_QUERY = "(min-width: 64rem)";

const ICON_PATHS: Record<string, string> = {
  home: "M3 11l9-8 9 8M5 9.5V21h14V9.5M10 21v-6h4v6",
  tasks: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
  properties: "M4 21V5l8-2v18M12 8h8v13M2 21h20M7 8h2M7 12h2M7 16h2M15 12h2M15 16h2",
  customers: "M12 12a4 4 0 100-8 4 4 0 000 8M4 21c0-4 3.5-6 8-6s8 2 8 6",
  coordinations: "M4 6h16v15H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4",
  more: "M4 7h16M4 12h16M4 17h16",
};

function TabIcon({ name }: { name: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICON_PATHS[name] ?? ICON_PATHS.more} />
    </svg>
  );
}

function tabClass(isActive: boolean): string {
  return cn(
    "flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 whitespace-nowrap text-caption font-semibold transition-colors active:bg-primary-line",
    isActive ? "text-primary" : "text-ink-2",
  );
}

/** 좁은 화면의 하단 탭과 더보기. 넓은 화면에서는 왼쪽 메뉴를 쓰므로 보이지 않는다. */
export function MobileTabBar({
  tabs,
  work,
  manage,
  activeKey,
  opensManage = false,
  wideMenuId,
}: MobileTabBarProps) {
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const isKeyboardOpen = useKeyboardOpen();
  const closeMore = useCallback(() => setIsMoreOpen(false), []);
  const closedByWidening = useRef(false);

  // 넓은 화면에서는 CSS로 숨기기만 하면 보이지 않는 더보기가 키보드 초점을 계속 가둔다.
  useEffect(() => {
    if (!isMoreOpen || typeof window.matchMedia !== "function") return;
    const wide = window.matchMedia(WIDE_QUERY);
    const closeWhenWide = () => {
      if (!wide.matches) return;
      closedByWidening.current = true;
      setIsMoreOpen(false);
    };
    wide.addEventListener("change", closeWhenWide);
    return () => wide.removeEventListener("change", closeWhenWide);
  }, [isMoreOpen]);

  // 초점을 돌려받을 더보기 단추도 숨었으므로, 같은 역할을 하는 왼쪽 메뉴의 현재 항목으로 옮긴다.
  useEffect(() => {
    if (isMoreOpen || !closedByWidening.current) return;
    closedByWidening.current = false;
    const menu = wideMenuId ? document.getElementById(wideMenuId) : null;
    const target =
      menu?.querySelector<HTMLElement>('[aria-current="page"]') ??
      menu?.querySelector<HTMLElement>("a[href]");
    target?.focus();
  }, [isMoreOpen, wideMenuId]);

  const isInMore = activeKey !== null && !tabs.some((tab) => tab.key === activeKey);

  return (
    <>
      <nav
        aria-label="하단 메뉴"
        hidden={isKeyboardOpen}
        data-mobile-tab-bar={isKeyboardOpen ? "hidden" : "shown"}
        className={cn(
          "fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white pr-[env(safe-area-inset-right,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] lg:hidden print:hidden",
          isKeyboardOpen && "hidden",
        )}
      >
        <div className="mx-auto grid max-w-xl auto-cols-fr grid-flow-col">
          {tabs.map((tab) => (
            <Link
              key={tab.key}
              href={tab.href}
              aria-current={tab.key === activeKey ? "page" : undefined}
              className={tabClass(tab.key === activeKey)}
            >
              <TabIcon name={tab.key} />
              {tab.label}
            </Link>
          ))}
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={isMoreOpen}
            onClick={() => setIsMoreOpen(true)}
            className={tabClass(isInMore)}
          >
            <TabIcon name="more" />
            더보기
            {isInMore ? <span className="sr-only">(현재 화면 포함)</span> : null}
          </button>
        </div>
      </nav>
      {isMoreOpen ? (
        <MoreSheet
          work={work}
          manage={manage}
          activeKey={activeKey}
          opensManage={opensManage || manage.some((item) => item.key === activeKey)}
          onClose={closeMore}
        />
      ) : null}
    </>
  );
}

function MoreSheet({
  work,
  manage,
  activeKey,
  opensManage,
  onClose,
}: {
  work: readonly NavItem[];
  manage: readonly NavItem[];
  activeKey: string | null;
  opensManage: boolean;
  onClose: () => void;
}) {
  const titleId = useId();
  const dialogRef = useFocusTrapDialog(true, onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-end lg:hidden print:hidden">
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0 bg-ink/60" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative max-h-[85dvh] w-full overflow-y-auto overscroll-contain rounded-t-card bg-white px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] shadow-modal outline-none"
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-h3 font-bold text-ink">
            더보기
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-11 items-center rounded-control px-3 text-body font-medium text-ink-2 clickable-control"
          >
            닫기
          </button>
        </div>
        <SheetLinks label="업무 메뉴" items={work} activeKey={activeKey} onNavigate={onClose} />
        {manage.length > 0 ? (
          <details open={opensManage} className="mt-3 border-t border-line pt-3">
            <summary className="flex min-h-11 items-center justify-between gap-3 text-body font-semibold text-ink">
              <span>관리 메뉴</span>
              <span aria-hidden="true">▾</span>
            </summary>
            <p className="mb-2 text-caption text-muted">
              넓은 화면이 편한 메뉴입니다. PC에서도 같은 메뉴를 열 수 있습니다.
            </p>
            <SheetLinks
              label="관리 메뉴"
              items={manage}
              activeKey={activeKey}
              onNavigate={onClose}
            />
          </details>
        ) : null}
      </div>
    </div>
  );
}

function SheetLinks({
  label,
  items,
  activeKey,
  onNavigate,
}: {
  label: string;
  items: readonly NavItem[];
  activeKey: string | null;
  onNavigate: () => void;
}) {
  return (
    <nav aria-label={label}>
      <ul className="flex flex-col">
        {items.map((item) => (
          <li key={item.key}>
            <Link
              href={item.href}
              aria-current={item.key === activeKey ? "page" : undefined}
              onClick={onNavigate}
              className={cn(
                "flex min-h-12 items-center rounded-control px-3 text-body font-medium active:bg-primary-line",
                item.key === activeKey ? "bg-primary-soft text-primary" : "text-ink",
              )}
            >
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
