const VISIBLE_NAMES = 5;

/** 고른 대상의 이름 몇 개와 나머지 건수. 다른 쪽에서 고른 대상도 무엇인지 확인하고 진행하게 한다. */
export function BulkTargetNames({ names, unit }: { names: readonly string[]; unit: "명" | "건" }) {
  const hidden = names.length - VISIBLE_NAMES;
  return (
    <p className="break-words text-caption">
      {names.slice(0, VISIBLE_NAMES).join(", ")}
      {hidden > 0 ? ` 외 ${hidden.toLocaleString("ko-KR")}${unit}` : ""}
    </p>
  );
}
