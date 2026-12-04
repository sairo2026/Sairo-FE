import type { CoordinationStatus } from "./labels";

export const COORDINATION_STATUS_COLORS: Record<CoordinationStatus, string> = {
  TIME_COLLECTING: "bg-primary-soft text-primary",
  COORDINATABLE: "bg-primary-line text-primary",
  FINAL_CONFIRMATION_REQUIRED: "bg-[#c6c7f7] text-primary-hover",
  APPLYING: "bg-[#a8a9f2] text-primary-pressed",
  RESCHEDULE_REQUIRED: "bg-status-warning-bg text-status-warning-text",
  CONFIRMED: "bg-status-success-bg text-status-success-text",
  VISIT_COMPLETED: "bg-[#cdefd8] text-[#166534]",
  VISIT_INCOMPLETE: "bg-status-neutral-bg text-status-neutral-text",
  CANCELLED: "bg-line text-ink-2",
};
