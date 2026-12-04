import { cn } from "@/shared/lib/cn";
import { COORDINATION_STATUS_COLORS } from "../model/coordination-status-style";
import { COORDINATION_STATUS_GROUP, isCoordinationStatus, statusLabel } from "../model/labels";

/** 조율 배지는 현황 타일 팔레트를 사용하고 상세 상태 이름을 유지한다. */
export function CoordinationStatusBadge({
  status,
  label,
  className,
}: {
  status: string;
  label?: string;
  className?: string;
}) {
  const known = isCoordinationStatus(status);
  return (
    <span
      data-status-group={known ? COORDINATION_STATUS_GROUP[status] : undefined}
      className={cn(
        "inline-flex max-w-full items-center rounded-control px-2.5 py-1 text-caption font-semibold tracking-[-0.02em] break-keep",
        known
          ? COORDINATION_STATUS_COLORS[status]
          : "bg-status-neutral-bg text-status-neutral-text",
        className,
      )}
    >
      {label ?? statusLabel(status)}
    </span>
  );
}
