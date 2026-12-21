import Link from "next/link";
import { cn } from "@/shared/lib/cn";

export type LinkTabItem = { key: string; label: string; href: string };

export type LinkTabsProps = {
  label: string;
  items: readonly LinkTabItem[];
  activeKey: string | null;
};

/**
 * 가로 스크롤은 두되 세로 스크롤바는 만들지 않는 탭 줄. 아래 선은 border 대신 안쪽 그림자로 그려 탭의 밑줄이 선과
 * 겹치게 한다. 탭을 -mb-px로 끌어내려 겹치면 1px가 넘쳐 세로 스크롤바(▲▼)가 생긴다.
 */
export const TAB_ROW_CLASS =
  "flex gap-6 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_0_var(--color-line)]";

/** 탭마다 주소가 있는 탭 줄. Tabs와 같은 모양이며 선택된 탭은 밑줄과 기본 색에 aria-current로 알린다. */
export function LinkTabs({ label, items, activeKey }: LinkTabsProps) {
  return (
    <nav aria-label={label} className={TAB_ROW_CLASS}>
      {items.map((item) => {
        const isActive = item.key === activeKey;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "shrink-0 border-b-2 pb-3 text-body font-semibold whitespace-nowrap transition-colors active:bg-primary-line",
              isActive
                ? "border-primary text-primary"
                : "border-transparent text-ink hover:border-primary-line hover:bg-primary-soft hover:text-primary",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
