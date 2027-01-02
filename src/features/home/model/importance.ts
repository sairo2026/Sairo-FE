import type { BadgeTone } from "@/shared/components/ui/badge";

export type TaskImportance = "HIGH" | "NORMAL" | "LOW";

export const TASK_IMPORTANCE_OPTIONS: Array<{ value: TaskImportance; label: string }> = [
  { value: "HIGH", label: "높음" },
  { value: "NORMAL", label: "보통" },
  { value: "LOW", label: "낮음" },
];

/** 아는 값이 아니면 null이다. 값이 없는 이전 서버와 나중에 늘어날 값을 보통으로 짐작하지 않는다. */
export function readImportance(value: string | null | undefined): TaskImportance | null {
  return TASK_IMPORTANCE_OPTIONS.find((item) => item.value === value)?.value ?? null;
}

/** 목록에서 눈에 띄게 할 중요도. 보통은 표시하지 않는다. */
export function importanceBadge(
  value: string | null | undefined,
): { label: string; tone: BadgeTone } | null {
  if (value === "HIGH") return { label: "중요도 높음", tone: "orange" };
  if (value === "LOW") return { label: "중요도 낮음", tone: "gray" };
  return null;
}
