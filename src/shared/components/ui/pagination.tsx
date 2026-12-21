"use client";

import { cn } from "@/shared/lib/cn";

export type PaginationProps = {
  label: string;
  page: number;
  pageCount?: number;
  hasNext?: boolean;
  /** 이전 쪽이 있는지. 없으면 쪽 번호로 판단한다. cursor 이동처럼 번호를 알 수 없을 때 쓴다. */
  hasPrevious?: boolean;
  /** 현재 위치 표시를 번호 대신 이 글자로 바꾼다(예: 끝으로 이동한 뒤 "끝"). */
  currentLabel?: string;
  /** 처음·끝으로 바로 가는 버튼. 쪽 번호로 갈 수 없는 깊은 위치를 위해 둔다. */
  onFirst?: () => void;
  onLast?: () => void;
  /** 번호 버튼으로 이동할 수 있는 쪽만 보여준다. 이동할 수 없는 번호는 감춘다. */
  reachable?: (page: number) => boolean;
  onPageChange: (page: number) => void;
};

const EDGE_PAGES = 1;
const SIBLING_PAGES = 1;

/** 현재 쪽 주변과 처음·끝 쪽만 보이고 나머지는 줄임표(null)로 접는다. */
export function pageItems(page: number, pageCount: number): Array<number | null> {
  const keep = new Set<number>();
  for (let n = 1; n <= Math.min(EDGE_PAGES, pageCount); n += 1) keep.add(n);
  for (let n = Math.max(1, pageCount - EDGE_PAGES + 1); n <= pageCount; n += 1) keep.add(n);
  for (let n = page - SIBLING_PAGES; n <= page + SIBLING_PAGES; n += 1) {
    if (n >= 1 && n <= pageCount) keep.add(n);
  }
  const sorted = [...keep].sort((a, b) => a - b);
  const items: Array<number | null> = [];
  let previous = 0;
  for (const n of sorted) {
    if (previous > 0 && n - previous > 1) items.push(null);
    items.push(n);
    previous = n;
  }
  return items;
}

/** 이동할 수 없는 번호를 감추고, 감춘 자리에 줄임표가 겹치지 않게 정리한다. */
function visibleItems(
  items: Array<number | null>,
  current: number,
  reachable?: (page: number) => boolean,
): Array<number | null> {
  if (!reachable) return items;
  const shown = items.filter((item) => item === null || item === current || reachable(item));
  const result: Array<number | null> = [];
  for (const item of shown) {
    if (item === null && (result.length === 0 || result[result.length - 1] === null)) continue;
    result.push(item);
  }
  if (result[result.length - 1] === null) result.pop();
  return result;
}

const stepClass =
  "inline-flex h-9 min-w-[64px] items-center justify-center rounded-control border border-line bg-white px-3 text-caption font-medium text-ink-2 clickable-control disabled:cursor-not-allowed disabled:border-line disabled:bg-surface disabled:text-ink-3 disabled:hover:bg-surface disabled:hover:text-ink-3";

/** 이전·다음과 쪽 번호. 현재 쪽은 채움색과 aria-current로 구분한다. */
export function Pagination({
  label,
  page,
  pageCount,
  hasNext,
  hasPrevious,
  currentLabel,
  onFirst,
  onLast,
  reachable,
  onPageChange,
}: PaginationProps) {
  const items = visibleItems(
    pageCount === undefined ? [page] : pageItems(page, pageCount),
    page,
    reachable,
  );
  const nextDisabled =
    hasNext === undefined ? pageCount === undefined || page >= pageCount : !hasNext;
  const previousDisabled = hasPrevious === undefined ? page <= 1 : !hasPrevious;
  return (
    <nav aria-label={label} className="flex flex-wrap items-center gap-1.5">
      {onFirst ? (
        <button type="button" className={stepClass} onClick={onFirst}>
          처음
        </button>
      ) : null}
      <button
        type="button"
        className={stepClass}
        disabled={previousDisabled}
        onClick={() => onPageChange(page - 1)}
      >
        이전
      </button>
      <ol className="flex items-center gap-1.5">
        {items.map((item, index) =>
          item === null ? (
            <li key={`gap-${index}`} aria-hidden="true" className="px-1 text-ink-3">
              …
            </li>
          ) : (
            <li key={item}>
              <button
                type="button"
                aria-label={
                  item === page && currentLabel !== undefined
                    ? `${currentLabel} (현재 쪽)`
                    : `${item}쪽`
                }
                aria-current={item === page ? "page" : undefined}
                onClick={() => {
                  if (item !== page) onPageChange(item);
                }}
                className={cn(
                  "inline-flex h-9 min-w-9 items-center justify-center rounded-control px-2 text-caption tabular-nums",
                  item === page
                    ? "bg-primary font-semibold text-white"
                    : "border border-line bg-white font-medium text-ink-2 clickable-control",
                )}
              >
                {item === page && currentLabel !== undefined ? currentLabel : item}
              </button>
            </li>
          ),
        )}
      </ol>
      <button
        type="button"
        className={stepClass}
        disabled={nextDisabled}
        onClick={() => onPageChange(page + 1)}
      >
        다음
      </button>
      {onLast ? (
        <button type="button" className={stepClass} disabled={nextDisabled} onClick={onLast}>
          끝으로
        </button>
      ) : null}
    </nav>
  );
}
