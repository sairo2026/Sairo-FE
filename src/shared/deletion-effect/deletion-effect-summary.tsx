import { Button } from "@/shared/components/ui/button";
import type { DeletionEffect } from "./deletion-effect";

type Link = NonNullable<DeletionEffect["links"]>[number];

function LinkList({ label, links: all }: { label: string; links: Link[] }) {
  // 볼 수 없는 기록만 연결돼 있으면 건수가 0으로 올 수 있다. 이유는 서버 문구가 알린다.
  const links = all.filter((link) => link.count > 0);
  if (links.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="font-semibold text-ink">{label}</p>
      <ul aria-label={label} className="flex list-disc flex-col gap-1 pl-5">
        {links.map((link) => (
          <li key={link.type}>
            {link.label} {link.more ? `${link.count}건 이상` : `${link.count}건`}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 서버가 알려 준 결과와 연결된 기록을 그대로 보여 준다. 되살릴 수 있다는 말은 서버 문구에 있을 때만 나온다. */
export function DeletionEffectSummary({ effect }: { effect: DeletionEffect }) {
  return (
    <div className="flex flex-col gap-3">
      <p>{effect.message}</p>
      <LinkList label="먼저 정리할 기록" links={effect.blockedBy ?? []} />
      <LinkList label="그대로 남는 기록" links={effect.links ?? []} />
    </div>
  );
}

/** 결과를 아직 모르거나 기록이 없을 때의 안내. 이 동안에는 삭제 단추를 끈다. */
export function DeletionEffectPending({
  status,
  onRecheck,
}: {
  status: "checking" | "failed" | "missing";
  onRecheck: () => void;
}) {
  if (status === "failed") {
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="status">삭제되는지 보관되는지 확인하지 못해 아직 처리할 수 없습니다.</p>
        <Button variant="neutral" size="sm" onClick={onRecheck}>
          다시 확인
        </Button>
      </div>
    );
  }
  return (
    <p role="status">
      {status === "missing"
        ? "이미 삭제됐거나 볼 수 없는 기록입니다. 목록을 새로 고쳐 확인해 주세요."
        : "삭제되는지 보관되는지 확인하는 중입니다."}
    </p>
  );
}
