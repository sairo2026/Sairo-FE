"use client";

/** 목록이 바뀌어 처음 쪽으로 돌아왔다는 안내. 사용자가 닫을 수 있다. */
export function SliceNotice({
  message,
  onDismiss,
  approximate = false,
}: {
  message?: string;
  onDismiss: () => void;
  /** 1만 건 이후 위치(cursor·끝)를 보고 있어 쪽 번호가 대략의 값일 때 */
  approximate?: boolean;
}) {
  return (
    <>
      {message ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 rounded-control border border-line bg-surface px-4 py-3 text-caption text-ink-2"
        >
          <span>{message}</span>
          <button type="button" className="font-semibold text-primary" onClick={onDismiss}>
            닫기
          </button>
        </div>
      ) : null}
      {approximate ? <p className="text-caption text-ink-3">{APPROXIMATE_PAGE_NOTICE}</p> : null}
    </>
  );
}

/** cursor로 이동한 쪽의 번호는 센 시점이나 이동 경로에서 어림한 값이다. */
export const APPROXIMATE_PAGE_NOTICE =
  "1만 건 이후의 쪽 번호는 대략의 위치입니다. 목록이 바뀌면 달라질 수 있습니다.";
