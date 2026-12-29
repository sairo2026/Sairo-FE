/** 한 번에 보이는 매물 수. 나머지는 건수로 줄여 긴 목록이 창을 채우지 않게 한다. */
const VISIBLE_ITEMS = 50;

/** 일괄 처리의 안내 문장과 해당 매물 이름·이유 목록. 해당하는 매물이 없으면 그리지 않는다. */
export function ResultList({
  label,
  guide,
  items,
}: {
  label: string;
  guide: (count: string) => string;
  items: ReadonlyArray<{ target: { propertyId: number; name: string }; reason?: string }>;
}) {
  if (items.length === 0) return null;
  const hidden = items.length - VISIBLE_ITEMS;
  return (
    <div className="flex flex-col gap-3">
      <p>{guide(items.length.toLocaleString("ko-KR"))}</p>
      <ul className="flex list-disc flex-col gap-2 pl-5" aria-label={label}>
        {items.slice(0, VISIBLE_ITEMS).map((item) => (
          <li key={item.target.propertyId} className="break-words">
            <span className="font-semibold text-ink">{item.target.name}</span>
            {item.reason ? <span className="block text-caption">{item.reason}</span> : null}
          </li>
        ))}
      </ul>
      {hidden > 0 ? <p className="text-caption">외 {hidden.toLocaleString("ko-KR")}건</p> : null}
    </div>
  );
}
