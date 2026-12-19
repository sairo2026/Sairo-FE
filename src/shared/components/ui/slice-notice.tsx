"use client";

/** 목록이 바뀌어 처음 쪽으로 돌아왔다는 안내. 사용자가 닫을 수 있다. */
export function SliceNotice({ message, onDismiss }: { message?: string; onDismiss: () => void }) {
  if (!message) return null;
  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 rounded-control border border-line bg-surface px-4 py-3 text-caption text-ink-2"
    >
      <span>{message}</span>
      <button type="button" className="font-semibold text-primary" onClick={onDismiss}>
        닫기
      </button>
    </div>
  );
}
