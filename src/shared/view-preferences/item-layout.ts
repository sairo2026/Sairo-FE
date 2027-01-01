/** 열이나 메뉴의 보이기와 순서. 항목의 정해진 이름(key)만 담고 화면에 나온 내용은 담지 않는다. */
export type ItemLayout = { hidden: string[]; order: string[] };

export const DEFAULT_ITEM_LAYOUT: ItemLayout = { hidden: [], order: [] };

export type DraftItem = { key: string; isVisible: boolean };

/** 사용자가 이번에 바꾼 것만 담는다. 다른 기기가 먼저 저장했을 때 최신 값 위에 다시 얹는다. */
export type LayoutChange = { visibility: Record<string, boolean>; order: string[] | null };

function toKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string"))];
}

/** 저장된 값의 모양이 다르면 그 부분만 기본값으로 읽는다. */
export function parseItemLayout(value: Record<string, unknown> | null): ItemLayout {
  return { hidden: toKeys(value?.hidden), order: toKeys(value?.order) };
}

export function isDefaultLayout(layout: ItemLayout): boolean {
  return layout.hidden.length === 0 && layout.order.length === 0;
}

/**
 * 저장된 순서대로 놓는다. 저장한 뒤 새로 생긴 항목은 원래 앞에 있던 항목 바로 뒤에 넣고,
 * 지금 없는 항목은 건너뛴다. 고정 항목은 원래 자리를 지키고 나머지가 그 사이를 채운다.
 */
export function orderItems<Item extends { key: string }>(
  items: readonly Item[],
  layout: ItemLayout,
  fixedKeys: readonly string[],
): Item[] {
  const movable = items.filter((item) => !fixedKeys.includes(item.key));
  const ordered = layout.order.flatMap((key) => movable.filter((item) => item.key === key));
  movable.forEach((item, index) => {
    if (layout.order.includes(item.key)) return;
    const previousKey = movable[index - 1]?.key;
    ordered.splice(ordered.findIndex((other) => other.key === previousKey) + 1, 0, item);
  });
  let next = 0;
  return items.map((item) => (fixedKeys.includes(item.key) ? item : (ordered[next++] ?? item)));
}

export function isItemVisible(
  key: string,
  layout: ItemLayout,
  fixedKeys: readonly string[],
): boolean {
  return fixedKeys.includes(key) || !layout.hidden.includes(key);
}

export function visibleItems<Item extends { key: string }>(
  items: readonly Item[],
  layout: ItemLayout,
  fixedKeys: readonly string[],
): Item[] {
  return orderItems(items, layout, fixedKeys).filter((item) =>
    isItemVisible(item.key, layout, fixedKeys),
  );
}

export function diffLayout(before: readonly DraftItem[], after: readonly DraftItem[]) {
  const wasVisible = new Map(before.map((item) => [item.key, item.isVisible]));
  const visibility = Object.fromEntries(
    after
      .filter((item) => wasVisible.get(item.key) !== item.isVisible)
      .map((item) => [item.key, item.isVisible]),
  );
  const isMoved = after.some((item, index) => before[index]?.key !== item.key);
  const change: LayoutChange = {
    visibility,
    order: isMoved ? after.map((item) => item.key) : null,
  };
  return { change, isChanged: isMoved || Object.keys(visibility).length > 0 };
}

export function applyLayoutChange(latest: ItemLayout, change: LayoutChange): ItemLayout {
  const kept = latest.hidden.filter((key) => change.visibility[key] !== true);
  const added = Object.keys(change.visibility).filter(
    (key) => change.visibility[key] === false && !kept.includes(key),
  );
  const { order } = change;
  return {
    hidden: [...kept, ...added],
    // 지금 화면에 없는 항목의 순서도 잃지 않도록 뒤에 남긴다.
    order: order ? [...order, ...latest.order.filter((key) => !order.includes(key))] : latest.order,
  };
}
