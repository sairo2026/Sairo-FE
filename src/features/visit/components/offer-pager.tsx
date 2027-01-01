import { Button } from "@/shared/components/ui/button";

/** 제안 목록의 앞뒤 이동. 전체 건수를 주지 않는 목록이라 쪽 번호를 만들지 않는다. */
export function OfferPager({
  page,
  hasNext,
  onChange,
}: {
  page: number;
  hasNext: boolean;
  onChange: (page: number) => void;
}) {
  if (page === 0 && !hasNext) return null;
  return (
    <div role="group" aria-label="제안 목록 이동" className="flex justify-center gap-2 pt-2">
      <Button variant="ghost" size="sm" disabled={page === 0} onClick={() => onChange(page - 1)}>
        최근 제안
      </Button>
      <Button variant="ghost" size="sm" disabled={!hasNext} onClick={() => onChange(page + 1)}>
        이전 제안
      </Button>
    </div>
  );
}
