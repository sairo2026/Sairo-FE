import type { DeletionEffect } from "./deletion-effect";

type Link = NonNullable<DeletionEffect["links"]>[number];

function LinkList({ label, links }: { label: string; links: Link[] }) {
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
