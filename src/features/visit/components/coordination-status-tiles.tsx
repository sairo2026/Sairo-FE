import Link from "next/link";
import { cn } from "@/shared/lib/cn";
import { COORDINATION_STATUS_COLORS } from "../model/coordination-status-style";
import { statusLabel } from "../model/labels";
import type { CoordinationStatus } from "../model/labels";
import { coordinationListPath } from "../model/visit-routes";

const GROUPS = [
  {
    label: "조율 중",
    statuses: [
      "TIME_COLLECTING",
      "COORDINATABLE",
      "FINAL_CONFIRMATION_REQUIRED",
      "APPLYING",
      "RESCHEDULE_REQUIRED",
    ],
  },
  { label: "조율 끝", statuses: ["CONFIRMED", "VISIT_COMPLETED", "VISIT_INCOMPLETE", "CANCELLED"] },
] as const satisfies ReadonlyArray<{ label: string; statuses: readonly CoordinationStatus[] }>;

type Props = {
  countFor: (status: CoordinationStatus) => number;
  heading?: "h2" | "h3";
  selected?: string;
  onSelect?: (status: CoordinationStatus) => void;
  layout?: "compact" | "dashboard";
};

export function CoordinationStatusTiles({
  countFor,
  heading: Heading = "h2",
  selected,
  onSelect,
  layout = "compact",
}: Props) {
  return (
    <div role="group" aria-label="상태별 건수" className="@container flex flex-col gap-10">
      {GROUPS.map((group) => (
        <div key={group.label} className="flex flex-col gap-4">
          <Heading className="text-body font-semibold text-ink">{group.label}</Heading>
          <ul
            aria-label={group.label}
            className={cn(
              "gap-2",
              layout === "dashboard"
                ? "grid grid-cols-2 @min-[360px]:grid-cols-3 @min-[720px]:grid-cols-5"
                : "flex flex-wrap items-center",
            )}
          >
            {group.statuses.map((status, index) => {
              const label = status === "CONFIRMED" ? "방문 예정" : statusLabel(status);
              const content = (
                <>
                  <span className="text-caption">{label}</span>
                  <span className="text-h4">{countFor(status)}건</span>
                </>
              );
              const classes = cn(
                "flex min-h-[88px] flex-col items-center justify-center gap-2 rounded-control px-3 py-4 text-center font-semibold tracking-[-0.02em] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary active:brightness-90 @max-[280px]:px-2",
                layout === "dashboard"
                  ? "w-full min-w-0 self-stretch break-keep"
                  : "w-[calc((100cqw_-_8px)_/_2)] max-w-[140px]",
                COORDINATION_STATUS_COLORS[status],
                selected === status && "ring-2 ring-inset ring-primary",
              );
              return (
                <li key={status} className="flex min-w-0 items-center gap-2">
                  {layout === "compact" && group.label === "조율 중" && index > 0 ? (
                    status === "RESCHEDULE_REQUIRED" ? (
                      <span
                        aria-hidden="true"
                        className="hidden h-22 w-6 items-center justify-center @min-[833px]:flex"
                      >
                        <span className="h-14 border-l border-line" />
                      </span>
                    ) : (
                      <span
                        aria-hidden="true"
                        className="hidden w-[15px] text-ink-3 @min-[833px]:inline"
                      >
                        →
                      </span>
                    )
                  ) : null}
                  {onSelect ? (
                    <button
                      type="button"
                      aria-pressed={selected === status}
                      onClick={() => onSelect(status)}
                      className={classes}
                    >
                      {content}
                    </button>
                  ) : (
                    <Link href={coordinationListPath(status)} className={classes}>
                      {content}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
